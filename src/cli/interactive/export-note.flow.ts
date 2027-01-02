import { formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { creditNoteOverTotalHint, isCreditNoteOverTotal } from '../../modules/billing/billing.associated-lookup';
import {
  EXPORT_CREDIT_NOTE_KIND,
  EXPORT_DEBIT_NOTE_KIND,
  EXPORT_VOUCHER_KIND,
  type ExportVoucherKind,
  getExportVoucherKindByArcaType,
} from '../../modules/catalog/export-kinds';
import { BILLS_EXPORT_TYPE } from '../../modules/catalog/export-values';
import { formatMoneyLabel } from '../../modules/catalog/labels';
import { formatVoucherLabel, formatVoucherWithArticle } from '../../modules/catalog/voucher-names';
import type { ExportPreview } from '../../modules/export/export.emission';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { completeWithSavedTexts } from '../../modules/export/export.saved-texts';
import type { ExportIssuedVoucher } from '../../modules/export/export.types';
import { copyExportItems } from '../../modules/interactive/export-copy';
import { summaryExportItem } from '../../modules/interactive/export-items';
import {
  buildExportNoteInput,
  exportNoteCurrencyCode,
  exportNoteFinalize,
  exportNoteRuleScope,
  type ExportNoteState,
} from '../../modules/interactive/export-note-input';
import { canChooseNoteCurrency, noteCurrencyChoices } from '../../modules/interactive/note-currency';
import { exportAsksExchangeRate } from '../../modules/interactive/steps/currency';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { validateExportAssociatedVoucher } from '../../modules/interactive/validators';
import { exportAssociatedProblem } from '../../modules/interactive/voucher-actions';
import { BACK, requireStepValue, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { createExportVoucherGateway } from '../export-voucher-gateway';

import { editable, optionalsEdit } from './editable-data';
import { askPermitsStep, emitExportVoucher } from './export.flow';
import { exportItemsEdit, noteExchangeRateEdit, permitsEdit } from './export-editable-data';
import { type ExportOptionalsGroup, exportOptionalsGroup, exportOptionalsStep } from './export-options';
import { withFinalizeNotice } from './finalize-notice';
import { pickExportVoucher, type VoucherPlace } from './invoice-picker';
import { type ChosenExportPointOfSale, withExportPointOfSale } from './point-of-sale';
import { chooseStep } from './prompts';
import { assistantItems } from './saved-items';
import { type EmissionFollowUp, emissionStep, type InteractiveSession } from './session';
import { expectedTotalStep } from './steps/expected-total';
import { exportExchangeRateStep } from './steps/export';
import { exportItemsStep } from './steps/export-items';

/** Como se nombra el asociado en las preguntas: "la factura E", "la nota de débito E". */
const ASSOCIATED_NAMES: Record<ExportVoucherKind['shortcut'], string> = {
  fe: 'la factura E',
  nce: 'la nota de crédito E',
  nde: 'la nota de débito E',
};

function associatedName(kind: ExportVoucherKind | undefined): string {
  return ASSOCIATED_NAMES[(kind ?? EXPORT_VOUCHER_KIND).shortcut];
}

/** "Factura de exportación E 00004-00000001 del 30/10/2026 a ACME LLC, por 1.500 USD". */
function describeInvoice(invoice: ExportIssuedVoucher): string {
  const kind = getExportVoucherKindByArcaType(invoice.arcaType) ?? EXPORT_VOUCHER_KIND;

  return `${kind.displayName} ${formatVoucherNumber(invoice.pointOfSale, invoice.number)} del ${formatArcaDateAsArgentineDate(invoice.date)} a ${invoice.clientName}, por ${formatMoneyLabel(invoice.total, invoice.currencyCode)}.`;
}

/** Como en "Repetir" E: por que los items arrancan con un renglon por el total. */
function showItemsLimitation(invoice: ExportIssuedVoucher): void {
  const { limitation } = copyExportItems(invoice);

  if (limitation) {
    writeTerminalOutput(noticePanel(limitation, 'warning'));
  }
}

/** Lo que las reglas de la nota E toman de la sesion, con hoy leido cada vez que se pide (ARQ-19). */
const noteRuleEnv = (kind: 'credito' | 'debito') => () => ({ kind, today: formatDateAsArcaDate(new Date()) });

/**
 * Pasos de la nota E sobre `associatedKind` (la factura E u otra nota E, elegido en el selector de comprobantes): el
 * comprobante que ajusta (se busca en ARCA y de ahi salen cliente y destino), la moneda si la suya no es pesos (esa
 * o pesos), los items (arrancan con los del asociado, salvo en pesos), en bienes los permisos de embarque, y los opcionales. Cada uno se puede deshacer con "Volver".
 * El asociado se elige con el selector de las notas A, B y C, en `pointOfSale` (el de la nota).
 *
 * @internal Exportado para los tests.
 */
export function exportNoteSteps(
  kind: 'credito' | 'debito',
  session: InteractiveSession,
  gateway: Pick<ExportGateway, 'getLanguages' | 'getLastVoucherNumber' | 'getUnits' | 'getVoucher'>,
  pointOfSale: number,
  chosenVoucher?: VoucherPlace,
): Array<WizardStep<ExportNoteState>> {
  const voucherKind = kind === 'credito' ? EXPORT_CREDIT_NOTE_KIND : EXPORT_DEBIT_NOTE_KIND;
  const ruleEnv = noteRuleEnv(kind);
  // Lo que se edita desde "¿Emitimos?" (TUI-29): el asociado y la moneda de la nota no (como en las notas de A, B y C).
  const optionals = noteOptionals(gateway, ruleEnv);

  return withFinalizeNotice([
    {
      // El selector de las notas A, B y C: las ultimas del punto de venta de la nota, "Cargar mas" o a mano (otro
      // punto de venta, de la lista de WSFEX). Siempre de ARCA, como con flags: lo traido se guarda (LIBRO-1 PR 3b).
      name: 'factura',
      run: async (state, { previous }) => {
        // Con el asociado ya elegido no hay lista a la que volver: se vuelve a donde se eligio.
        if (chosenVoucher && previous) {
          return BACK;
        }

        const associatedKind = state.associatedKind ?? EXPORT_VOUCHER_KIND;
        const chosen = previous?.invoice;
        // Si la nota no puede ajustar el elegido, el selector lo dice y vuelve a la lista con lo cargado, hasta que
        // sirva o hasta "Volver".
        const picked = await pickExportVoucher(session, gateway, {
          accept: ({ invoice }) => {
            writeTerminalOutput(noticePanel(describeInvoice(invoice), 'info'));

            return exportAssociatedProblem(voucherKind, invoice, formatDateAsArcaDate(new Date()));
          },
          arcaOnly: true,
          chosen: chosenVoucher,
          // ARCA cambia letras en sus textos: los de la nota salen de los guardados, si estan.
          complete: completeWithSavedTexts,
          message: `¿Sobre qué ${formatVoucherLabel(associatedKind)}?`,
          pointOfSale,
          previous: chosen && { number: chosen.number, pointOfSale: chosen.pointOfSale },
          validate: validateExportAssociatedVoucher,
          voucherKind: associatedKind,
        });

        if (picked === BACK) {
          return BACK;
        }

        const { invoice } = picked;

        // Si se puede elegir la moneda, recien ahi se sabe si se copian. Corrigiendo no se elige, y por la diferencia no
        // se copian.
        if (
          state.correction !== 'diferencia' &&
          (state.correction === 'total' || !canChooseNoteCurrency({ currency: invoice.currencyCode }))
        ) {
          showItemsLimitation(invoice);
        }

        return { currency: undefined, invoice };
      },
    },
    {
      // Las opciones son la moneda del asociado y pesos, como en las notas A, B y C.
      dependsOn: ['factura'],
      name: 'moneda',
      run: async (state, { previous }) => {
        const invoice = requireStepValue(state.invoice, 'invoice');
        const currency = await chooseStep(
          '¿En qué moneda va la nota?',
          noteCurrencyChoices(
            { currency: invoice.currencyCode },
            {
              asksExchangeRate: exportAsksExchangeRate({
                currencyCode: invoice.currencyCode,
                exportType: invoice.exportType,
              }),
            },
          ),
          previous?.currency ?? state.currency,
          undefined,
          { filter: true },
        );

        if (currency === BACK) {
          return BACK;
        }

        // En pesos no se copian: se cargan.
        if (currency === 'asociado') {
          showItemsLimitation(invoice);
        }

        return { currency };
      },
      skip: (state) => Boolean(state.correction) || !canChooseNoteCurrency({ currency: state.invoice?.currencyCode }),
    },
    // Despues del asociado y de la moneda: en la suya, sin tocarla va la suya, como el CLI sin `--cm` (NAV-9).
    editable(
      exportExchangeRateStep<ExportNoteState>({
        dependsOn: ['factura', 'moneda'],
        exchangeRate: fieldLens('exchangeRate'),
        rules: (state) => exportNoteRuleScope(state, ruleEnv),
        suggestion: async (state) => {
          const invoice = requireStepValue(state.invoice, 'invoice');

          return invoice.exchangeRate > 0
            ? { associated: associatedName(state.associatedKind), rate: invoice.exchangeRate, source: 'associated' }
            : undefined;
        },
        voucher: (state) => {
          const invoice = requireStepValue(state.invoice, 'invoice');

          return { currencyCode: exportNoteCurrencyCode(state), exportType: invoice.exportType };
        },
      }),
      noteExchangeRateEdit((state) => associatedName(state.associatedKind)),
    ),
    // Corrigiendo "de más" o "de menos": un renglón por la diferencia (la E no lleva IVA).
    expectedTotalStep<ExportNoteState>({
      dependsOn: ['factura'],
      invoiced: (state) => {
        const invoice = requireStepValue(state.invoice, 'invoice');

        return { currency: invoice.currencyCode, total: invoice.total };
      },
      note: () => kind,
      skip: (state) => state.correction !== 'diferencia',
      write: (difference) => ({ items: [summaryExportItem(difference)] }),
    }),
    // Arranca en el editor con los items del asociado; el total de la nota es su suma (NAV-10), y en la NC con el
    // total del asociado como tope. Con otro asociado, arranca con los de ese. En pesos sobre un comprobante en otra
    // moneda los importes no son los suyos: se cargan, y no hay tope.
    anullingItems(
      exportItemsStep<ExportNoteState>({
        saved: assistantItems(session.runtime.config),
        // Como en "Repetir" E, la moneda por su ISO (REV-74, #12).
        currency: exportNoteCurrencyCode,
        dependsOn: ['factura', 'moneda'],
        initial: (state) =>
          state.currency === 'pesos' ? [] : copyExportItems(requireStepValue(state.invoice, 'invoice')).items,
        items: fieldLens('items'),
        units: () => gateway.getUnits(),
        validateTotal: (state) => (total) => {
          const invoice = requireStepValue(state.invoice, 'invoice');

          // Como el CLI: el tope solo vale si la NC no ajusta otra NC.
          if (
            kind !== 'credito' ||
            state.currency === 'pesos' ||
            invoice.arcaType === EXPORT_CREDIT_NOTE_KIND.arcaType ||
            !isCreditNoteOverTotal(total, invoice.total)
          ) {
            return true;
          }

          return creditNoteOverTotalHint(
            `${associatedName(state.associatedKind)} ${formatVoucherNumber(invoice.pointOfSale, invoice.number)}`,
            invoice.total,
            invoice.currencyCode,
          );
        },
        voucher: formatVoucherWithArticle(voucherKind),
      }),
      exportItemsEdit(exportNoteCurrencyCode),
    ),
    {
      // Solo en bienes: los permisos son opcionales en la nota y van sin `--permiso-existente` (tabla de la 1720).
      edit: permitsEdit(),
      name: 'permisos',
      run: askPermitsStep,
      skip: (state) => state.invoice?.exportType !== BILLS_EXPORT_TYPE,
    },
    editable(exportOptionalsStep(optionals), optionalsEdit(optionals)),
  ]);
}

/**
 * El paso de los ítems: corrigiendo algo que anula la factura van los suyos sin preguntar, y por la diferencia los puso
 * el paso anterior.
 */
function anullingItems(
  step: WizardStep<ExportNoteState>,
  edit: Parameters<typeof editable<ExportNoteState>>[1],
): WizardStep<ExportNoteState> {
  return {
    ...editable(step, edit),
    auto: (state) =>
      state.correction === 'total' && state.invoice ? { items: copyExportItems(state.invoice).items } : undefined,
    skip: (state) => state.correction === 'diferencia',
  };
}

/** El grupo de opcionales de la nota E: el paso y su fila de "¿Qué datos cambiamos?". */
function noteOptionals(
  gateway: Pick<ExportGateway, 'getLanguages'>,
  ruleEnv: Parameters<typeof exportNoteRuleScope>[1],
): ExportOptionalsGroup<ExportNoteState> {
  return exportOptionalsGroup<ExportNoteState>({
    context: (state) => {
      const invoice = requireStepValue(state.invoice, 'invoice');
      const name = associatedName(state.associatedKind);

      return {
        // El incoterm es el del asociado: con otro, su descripcion arranca como la primera vez. El idioma elegido no
        // depende del asociado.
        associated: `${invoice.arcaType}:${invoice.pointOfSale}:${invoice.number}`,
        defaultLanguage: `el de ${name}`,
        exportType: invoice.exportType,
        incoterm: invoice.incoterm ? { code: invoice.incoterm, description: invoice.incotermDescription } : undefined,
        languages: () => gateway.getLanguages(),
        // Las mismas reglas que con flags: por ejemplo, la fecha no antes de la del asociado.
        rules: exportNoteRuleScope(state, ruleEnv),
      };
    },
    name: 'opcionales',
    read: (state) => state.options ?? {},
    write: (options) => ({ options }),
  });
}

/** Corregir una factura: cómo sale la nota y qué avisarle a quien la abrió. */
interface ExportNoteOptions {
  readonly correction?: ExportNoteState['correction'];
  readonly followUp?: EmissionFollowUp<ExportNoteState>;
}

/**
 * Nota de credito o debito E paso a paso sobre `associatedKind`. Usa ExportService igual que `arcli nce` y `arcli nde`.
 * Sin punto de venta en la config, antes lo pide de la lista de WSFEX, arrancando en `chosen` (TUI-38): volver desde la
 * primera pregunta vuelve a esa lista. Devuelve BACK si se vuelve desde ahi (o desde la primera pregunta, con el de la
 * config), para volver al selector de comprobantes.
 */
export function runExportNoteFlow(
  baseSession: InteractiveSession,
  kind: 'credito' | 'debito',
  associatedKind: ExportVoucherKind = EXPORT_VOUCHER_KIND,
  chosen?: ChosenExportPointOfSale,
  // El asociado ya elegido afuera (Mis comprobantes).
  chosenVoucher?: VoucherPlace,
  options: ExportNoteOptions = {},
): Promise<typeof BACK | void> {
  return withExportPointOfSale(
    baseSession,
    ({ pointOfSale, session }) =>
      runExportNoteWizard(session, pointOfSale, kind, associatedKind, chosenVoucher, options),
    chosen,
  );
}

async function runExportNoteWizard(
  session: InteractiveSession,
  pointOfSale: number,
  kind: 'credito' | 'debito',
  associatedKind: ExportVoucherKind,
  chosenVoucher: VoucherPlace | undefined,
  options: ExportNoteOptions,
): Promise<typeof BACK | void> {
  const gateway = createExportVoucherGateway(session.runtime);
  // Esc en "¿Emitimos?" vuelve a la ultima pregunta (TUI-15).
  // "No, editar datos" no cambia el asociado: la linea de ayuda lo dice (TUI-29).
  const emission = emissionStep<ExportNoteState, ExportPreview>(
    (answered, context) =>
      emitExportVoucher(session, gateway, buildExportNoteInput(answered, { kind }), context, {
        associated: answered.invoice,
      }),
    { fixed: 'asociado', followUp: options.followUp },
  );
  const state = await runWizard(
    exportNoteSteps(kind, session, gateway.asking, pointOfSale, chosenVoucher),
    { associatedKind, ...(options.correction ? { correction: options.correction } : {}) },
    undefined,
    {
      confirm: emission.confirm,
      // Las reglas sobre la nota final: si una falla, vuelve a la pregunta que escribe el campo.
      finalize: exportNoteFinalize(noteRuleEnv(kind)),
    },
  );

  // El punto de venta elegido no se ofrece guardar: `puntoVenta` es uno solo, y uno de WSFEX haria que A, B y C salgan
  // por ese sin preguntar (TUI-38).
  return state ? undefined : BACK;
}
