import type { ExportCountry } from '../../modules/catalog/export-country';
import { EXPORT_VOUCHER_KIND } from '../../modules/catalog/export-kinds';
import {
  BILLS_EXPORT_TYPE,
  DEFAULT_EXPORT_CURRENCY_CODE,
  DEFAULT_EXPORT_TYPE,
} from '../../modules/catalog/export-values';
import { formatVoucherWithArticle } from '../../modules/catalog/voucher-names';
import { resolveExportClientCountryCuit } from '../../modules/export/export.country-cuit';
import type { ExportPreview } from '../../modules/export/export.emission';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { completeWithSavedTexts } from '../../modules/export/export.saved-texts';
import type { ExportCountryCuit } from '../../modules/export/export.types';
import {
  copiedTextsWarnings,
  copyExportInvoice,
  copyExportItems,
  type ExportInvoiceCopy,
} from '../../modules/interactive/export-copy';
import { type ExportOptions, isCountryCuitMissing } from '../../modules/interactive/export-optionals';
import {
  buildExportRepeatInput,
  exportRepeatFinalize,
  exportRepeatRuleScope,
  type ExportRepeatState,
} from '../../modules/interactive/export-repeat-input';
import { repeatActivityToSave } from '../../modules/interactive/steps/config-offer';
import { fieldLens, nestedLens } from '../../modules/interactive/steps/lens';
import { BACK, requireStepValue, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { createExportVoucherGateway } from '../export-voucher-gateway';

import { editable, optionalsEdit } from './editable-data';
import { askPermitsStep, emitExportVoucher } from './export.flow';
import { activityEdit, exportItemsEdit, exportPaymentEdit, paymentDateEdit, permitsEdit } from './export-editable-data';
import { askCountryCuit, type ExportOptionalsGroup, exportOptionalsGroup, exportOptionalsStep } from './export-options';
import { withFinalizeNotice } from './finalize-notice';
import { pickExportVoucher, type VoucherPlace } from './invoice-picker';
import { exportExchangeRateLoader } from './official-exchange-rate';
import { offerConfig } from './save-to-config';
import { assistantItems } from './saved-items';
import { type EmissionFollowUp, emissionStep, type InteractiveSession } from './session';
import {
  activitiesLoader,
  activityStep,
  exportExchangeRateStep,
  exportPaymentDateStep,
  exportPaymentStep,
  exportRuleEnv,
  type ExportTables,
  loadExportTables,
} from './steps/export';
import { exportItemsStep } from './steps/export-items';

/**
 * Las tablas de WSFEX para el destino de la factura, su CUIT y la actividad, como en "Emitir factura".
 *
 * @internal Exportado para los tests.
 */
export type ExportRepeatTables = ExportTables;

/** El CUIT que ARCA publica para el destino, o `undefined` si no tiene. */
function defaultCountryCuit(country: ExportCountry, countryCuits: readonly ExportCountryCuit[]): number | undefined {
  return resolveExportClientCountryCuit({ country, countries: countryCuits });
}

/** Lo que se copia en `options` (los opcionales de la E), para que la seleccion de opcionales lo muestre. */
function optionsOf(copy: ExportInvoiceCopy['input']): ExportOptions {
  return {
    clientCountryCuit: copy.clientCountryCuit,
    incotermDescription: copy.incotermDescription,
    language: copy.language,
  };
}

/**
 * Pasos para repetir una factura E: se elige una de las ultimas y se copian cliente, destino, moneda, incoterm e
 * items (el editor arranca con ellos y el total es su suma). Las fechas son nuevas, la cotizacion es la de hoy, y se
 * preguntan como te pagan (arranca en lo de la factura), los permisos de embarque y la fecha de pago, que son de cada operacion.
 *
 * @internal Exportado para los tests.
 */
export function exportRepeatSteps(
  session: InteractiveSession,
  gateway: Pick<
    ExportGateway,
    'getActivities' | 'getLanguages' | 'getLastVoucherNumber' | 'getQuotations' | 'getUnits' | 'getVoucher'
  >,
  tables: ExportRepeatTables,
  pointOfSale: number,
  chosen?: VoucherPlace,
): Array<WizardStep<ExportRepeatState>> {
  const configuredActivity = session.runtime.config.exportacion?.actividad;
  const ruleEnv = exportRuleEnv(configuredActivity);
  const activities = activitiesLoader(gateway);
  const exchangeRate = exportExchangeRateLoader(gateway);
  const exchangeRateCase = (state: ExportRepeatState) => {
    const copy = requireStepValue(state.copy, 'copy');

    return {
      currencyCode: copy.currencyCode ?? DEFAULT_EXPORT_CURRENCY_CODE,
      exportType: copy.exportType ?? DEFAULT_EXPORT_TYPE,
      sameCurrency: copy.sameCurrency,
    };
  };

  // Lo que se edita desde "¿Emitimos?" (TUI-29): la factura que se repite y lo copiado de ella (el receptor, con el CUIT
  // del pais que le falta) no.
  const payment = exportPaymentEdit<ExportRepeatState>((state) => ({
    ...exchangeRateCase(state),
    exchangeRate: state.exchangeRate,
  }));
  const optionals = repeatOptionals(gateway, tables, ruleEnv);

  return withFinalizeNotice([
    {
      name: 'factura',
      run: async (_state, { previous }) => {
        // Con la factura ya elegida no hay lista a la que volver: se vuelve a donde se eligio.
        if (chosen && previous) {
          return BACK;
        }

        const countryOf = (invoice: { readonly destinationCountry: number }) =>
          tables.countries.find((entry) => entry.code === invoice.destinationCountry);
        const picked = await pickExportVoucher(session, gateway, {
          // Un destino que ya no esta en la tabla de ARCA no se puede copiar: el selector lo dice y se elige otra.
          accept: ({ invoice }) =>
            countryOf(invoice)
              ? undefined
              : `El destino de la factura (${invoice.destinationCountry}) ya no está en la tabla de países de ARCA. Usá \`arcli fe\` con otro destino.`,
          // Como en las notas: los textos guardados ganan a los de ARCA, que cambia letras.
          complete: completeWithSavedTexts,
          chosen,
          message: '¿Cuál repetimos?',
          pointOfSale,
          previous: previous?.original,
          voucherKind: EXPORT_VOUCHER_KIND,
        });

        if (picked === BACK) {
          return BACK;
        }

        const original = picked.invoice;
        const country = requireStepValue(countryOf(original), 'el destino de la factura');

        const { input, limitation } = copyExportInvoice(original, defaultCountryCuit(country, tables.countryCuits));

        writeTerminalOutput(
          noticePanel(
            `Se copian el cliente ${original.clientName}, ${country.name}, la moneda, el incoterm y los ítems. Las fechas son nuevas y la cotización, la de la fecha del comprobante.`,
            'info',
          ),
        );

        for (const warning of [...(limitation ? [limitation] : []), ...copiedTextsWarnings(original)]) {
          writeTerminalOutput(noticePanel(warning, 'warning'));
        }

        return { copy: input, country, options: optionsOf(input), original };
      },
    },
    // Arranca en el editor con los items de la factura; el total es su suma (NAV-10). Con otra factura, los de esa.
    editable(
      exportItemsStep<ExportRepeatState>({
        saved: assistantItems(session.runtime.config),
        currency: originalCurrency,
        dependsOn: ['factura'],
        initial: (state) => copyExportItems(requireStepValue(state.original, 'original')).items,
        items: fieldLens('items'),
        units: () => gateway.getUnits(),
        voucher: formatVoucherWithArticle(EXPORT_VOUCHER_KIND),
      }),
      exportItemsEdit(originalCurrency),
    ),
    // Arranca en lo que informo la factura (`CanMisMonExt`); si FEXGetCMP no lo trae, en pesos. Con la cotizacion, un
    // solo dato.
    editable(
      exportPaymentStep<ExportRepeatState>({
        choosesCurrency: false,
        dependsOn: ['factura'],
        sameCurrency: nestedLens('copy', 'sameCurrency', (state) => requireStepValue(state.copy, 'copy')),
        unpublished: (state, voucher) =>
          exchangeRate.unpublished({ ...voucher, voucherDate: state.options?.voucherDate }),
        voucher: exchangeRateCase,
      }),
      payment,
    ),
    // La de la factura no sirve (es de otro dia): arranca con la de aduana de ARCA, como en "Emitir factura" (NAV-9).
    editable(
      exportExchangeRateStep<ExportRepeatState>({
        dependsOn: ['factura', 'pago'],
        exchangeRate: fieldLens('exchangeRate'),
        rules: (state) => exportRepeatRuleScope(state, ruleEnv),
        suggestion: (state) => exchangeRate({ ...exchangeRateCase(state), voucherDate: state.options?.voucherDate }),
        unpublished: (state) =>
          exchangeRate.unpublished({ ...exchangeRateCase(state), voucherDate: state.options?.voucherDate }),
        voucher: exchangeRateCase,
      }),
      payment,
    ),
    {
      // La factura no trae CUIT del pais y ARCA no publica uno para el destino: sin esto ARCA la rechaza.
      name: 'cuit-pais',
      run: async (state, { previous }) => {
        const country = requireStepValue(state.country, 'country');
        // Al volver arranca escrito, si es del destino (REV-74, #10).
        const cuit = await askCountryCuit(
          { country, countryCuits: tables.countryCuits },
          `ARCA no tiene un CUIT publicado para ${country.name}. Elegí el CUIT del país o escribilo`,
          {
            previous: previous?.options?.clientCountryCuit,
            // Un dato fiscal sin default razonable: Enter vacio no elige el primero de la tabla.
            requireChoice: 'Elegí un CUIT de la lista o escribí el número.',
          },
        );

        return cuit === BACK ? BACK : { options: { ...state.options, clientCountryCuit: cuit } };
      },
      // Con el ID impositivo de la factura alcanza: ARCA pide uno de los dos (error 1580).
      skip: (state) =>
        !state.country ||
        state.options?.clientCountryCuit !== undefined ||
        Boolean(state.copy?.clientTaxId?.trim()) ||
        !isCountryCuitMissing({ country: state.country, countryCuits: tables.countryCuits }),
    },
    {
      // Los permisos son de cada embarque: no se copian.
      edit: permitsEdit(),
      name: 'permisos',
      run: askPermitsStep,
      skip: (state) => state.copy?.exportType !== BILLS_EXPORT_TYPE,
    },
    // La factura no trae actividad y tampoco esta en la config. Con la misma tabla que "Emitir factura" (REV-74, #11).
    editable(
      activityStep<ExportRepeatState>({
        activities,
        activity: nestedLens('copy', 'activity', (state) => requireStepValue(state.copy, 'copy')),
        skip: (state) => state.copy?.activity !== undefined || configuredActivity !== undefined,
      }),
      activityEdit((state) => state.copy?.activity),
    ),
    // Antes de los opcionales, como en "Emitir factura" E (TUI-22).
    editable(
      exportPaymentDateStep<ExportRepeatState>((state) => state.copy?.exportType),
      paymentDateEdit(),
    ),
    editable(exportOptionalsStep(optionals), optionalsEdit(optionals)),
  ]);
}

/** La moneda de los items: la de la factura que se repite. */
const originalCurrency = (state: ExportRepeatState): string =>
  requireStepValue(state.original, 'original').currencyCode;

/** El grupo de opcionales de "Repetir" E: el paso y su fila de "¿Qué datos cambiamos?". */
function repeatOptionals(
  gateway: Pick<ExportGateway, 'getLanguages'>,
  tables: ExportRepeatTables,
  ruleEnv: ReturnType<typeof exportRuleEnv>,
): ExportOptionalsGroup<ExportRepeatState> {
  return exportOptionalsGroup<ExportRepeatState>({
    context: (state) => {
      const copy = requireStepValue(state.copy, 'copy');
      const original = requireStepValue(state.original, 'original');

      return {
        // Idioma, CUIT del pais y descripcion del incoterm vienen de la factura elegida: con otra, arrancan con lo
        // copiado de esa.
        copiedFrom: `${original.pointOfSale}:${original.number}`,
        countryCuit: { country: requireStepValue(state.country, 'country'), countryCuits: tables.countryCuits },
        defaultLanguage: 'Español',
        exportType: copy.exportType ?? DEFAULT_EXPORT_TYPE,
        // Sin descripcion por defecto: la copiada ya esta en las opciones y Enter la mantiene.
        incoterm: copy.incoterm ? { code: copy.incoterm } : undefined,
        languages: () => gateway.getLanguages(),
        rules: exportRepeatRuleScope(state, ruleEnv),
      };
    },
    name: 'opcionales',
    read: (state) => state.options ?? {},
    write: (options) => ({ options }),
  });
}

/**
 * Repetir una factura E. Usa ExportService igual que `arcli fe`, asi que valida y emite exactamente lo mismo.
 * Devuelve BACK si se vuelve desde el primer paso, para volver al selector de comprobantes.
 */
export async function runExportRepeatFlow(
  session: InteractiveSession,
  pointOfSale: number,
  // La factura ya elegida afuera (Mis comprobantes).
  chosen?: VoucherPlace,
  followUp?: EmissionFollowUp<ExportRepeatState>,
): Promise<typeof BACK | void> {
  const gateway = createExportVoucherGateway(session.runtime);
  const tables = await loadExportTables(gateway);
  const configured = session.runtime.config.exportacion?.actividad;
  // Esc en "¿Emitimos?" vuelve a la ultima pregunta (TUI-15).
  // "No, editar datos" no cambia la factura que se repite: la linea de ayuda lo dice (TUI-29).
  const emission = emissionStep<ExportRepeatState, ExportPreview>(
    (answered, context) => {
      const input = buildExportRepeatInput(answered, { configuredActivity: configured });

      return emitExportVoucher(session, gateway, input, context, {
        activity: input.activity,
        repeated: answered.original,
      });
    },
    { fixed: 'repetido', followUp },
  );
  const state = await runWizard<ExportRepeatState>(
    exportRepeatSteps(session, gateway.asking, tables, pointOfSale, chosen),
    {},
    undefined,
    {
      confirm: emission.confirm,
      // Las reglas sobre la factura final: si una falla, vuelve a la pregunta que escribe el campo.
      finalize: exportRepeatFinalize(exportRuleEnv(configured)),
    },
  );

  if (!state) {
    return BACK;
  }

  // El punto de venta elegido no se ofrece guardar: `puntoVenta` es uno solo, y uno de WSFEX haria que A, B y C salgan
  // por ese sin preguntar (TUI-38).
  // Como en "Emitir factura": la actividad escrita a mano se ofrece guardar si ARCA la autorizo (REV-74, #11).
  await offerConfig(repeatActivityToSave(state, configured, emission.authorized()));
}
