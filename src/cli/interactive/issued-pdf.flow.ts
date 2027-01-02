import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND } from '../../modules/catalog/export-kinds';
import { resolveSaleCondition } from '../../modules/catalog/sale-condition';
import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { sumExportItems } from '../../modules/export/export.items';
import { withPrintedNames } from '../../modules/export/export.printed-names';
import { noteKindChoices } from '../../modules/interactive/choices';
import { correctionProblems } from '../../modules/interactive/correction';
import { issuedVoucherActions, type VoucherActions } from '../../modules/interactive/voucher-actions';
import { BACK, type Back, requireStepValue } from '../../modules/interactive/wizard';
import { describeLocalLookup, describeUnreadSavedData } from '../../modules/local-data/local-save.presenter';
import {
  type ExportPdfInput,
  type IssuedExportDetail,
  type IssuedExportPdf,
  issuedExportPdf,
  lacksPrintedNames,
} from '../../modules/pdf/issued-export-pdf';
import { type IssuedPdf, issuedPdf, issuedPdfObstacle } from '../../modules/pdf/issued-pdf';
import {
  describeIssuedExportPdf,
  describeIssuedPdf,
  DOUBTFUL_TEXTS_REASON,
  formatPdfOutcomeAsText,
} from '../../modules/pdf/pdf.presenter';
import type { SavedPdf } from '../../modules/pdf/pdf.types';
import {
  type BillingPdfInput,
  billingPdfVoucher,
  generatePdfs,
  type PdfVoucher,
} from '../../modules/pdf/pdf-generation';
import { pdfNotices } from '../../modules/pdf/pdf-notices';
import type { IssuedVoucher } from '../../modules/vouchers/voucher-history';
import { isArcaOnly, lookupVoucher, savedRecordOf } from '../../modules/vouchers/voucher-lookup';
import type { VoucherDetail } from '../../modules/vouchers/voucher-query';
import { attentionNoticesPanel, noticePanel, withIcon, writeTerminalOutput } from '../../ui';
import { createPdfExporter, defaultPdfStepDependencies } from '../commands/billing.command.pdf';
import { issuedEmailable } from '../commands/issued-pdf.shared';
import { LOCAL_RECORDS_BUSY_TEXT, openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';
import { waitingSpinner } from '../voucher-query';

import { actionChoice } from './action-choice';
import { deliverWaiting, waitForArca } from './arca-wait';
import { type CorrectionFlows, type CorrectionFollowUp, runCorrectionFlow } from './correct.flow';
import { chooseEmailWay, deliverByEmail, deliverByWhatsapp, type EmailWay, WHATSAPP_CHOICE } from './delivery-offer';
import type { EmissionResult } from './emission-closing';
import { runEmissionFromMenu } from './emission-from-menu';
import { runExportNoteFlow } from './export-note.flow';
import { runExportRepeatFlow } from './export-repeat.flow';
import { orShowQueryError } from './invoice-picker';
import { completeIssuer } from './issuer';
import { markIfNew } from './new-mark';
import { runNoteFlow } from './note.flow';
import { askPdfDescription, askReceiverAddress, askReceiverName, askSaleCondition } from './pdf.flow';
import { configuredPointOfSale, withQueriedPointOfSale } from './point-of-sale';
import { askText, type Choice, chooseOne, confirm } from './prompts';
import { runRepeatFlow } from './repeat.flow';
import { askRecipients, type EmailRecipientRef } from './send-email';
import type { InteractiveSession } from './session';

/**
 * Lo que falta, con las preguntas del PDF al emitir: lo que ya se sabe no se vuelve a preguntar. Devuelve solo lo que se
 * contestó: lo guardado no es algo escrito ahora, que en `issuedPdf` cambia la descripción del ítem. Esc, BACK.
 */
async function askMissingData(issued: IssuedPdf): Promise<Back | BillingPdfInput> {
  const { config, input, missing } = issued;
  const pdfDescription = missing.includes('descripcion') ? await askPdfDescription() : undefined;
  const receiverName = missing.includes('receptorNombre') ? await askReceiverName() : undefined;
  const receiverAddress = missing.includes('receptorDomicilio') ? await askReceiverAddress() : undefined;
  const saleCondition = missing.includes('condicionVenta')
    ? await askSaleCondition(resolveSaleCondition(input, config))
    : undefined;

  if (saleCondition === BACK) {
    return BACK;
  }

  return { pdfDescription, receiverAddress, receiverName, saleCondition };
}

/** Lo que quedó sin contestar o puede venir mal de ARCA. */
function warnPdfNotices(notices: readonly string[]): void {
  if (notices.length > 0) {
    writeTerminalOutput(attentionNoticesPanel('Avisos', notices));
  }
}

type PdfAction = 'email' | 'pdf' | 'whatsapp';
type EmitAction = 'corregir' | 'nota-credito' | 'nota-debito' | 'repetir';
type IssuedAction = 'no' | EmitAction | PdfAction;

/** La consulta desde la que se está viendo el comprobante. */
export interface QueriedFrom {
  /** El punto de venta que se está consultando: puede no ser el del comprobante, si se ingresó a mano. */
  readonly pointOfSale: number;
  /** La sesión sin el punto de venta elegido para consultar: sin uno en la config, al emitir se valida. */
  readonly session: InteractiveSession;
}

const isEmitAction = (action: IssuedAction): action is EmitAction =>
  action === 'corregir' || action === 'nota-credito' || action === 'nota-debito' || action === 'repetir';

const today = (): string => formatDateAsArcaDate(new Date());

/** Mandar, PDF, corregir, notas y repetir: cada una solo si corresponde al comprobante. */
function actionChoices(
  actions: VoucherActions,
  withPdf: boolean,
  corrections: readonly unknown[],
): Array<Choice<IssuedAction>> {
  const emit = (action: EmitAction, text: string) =>
    markIfNew(actionChoice<IssuedAction>('arrow', text, action), 'acciones-del-comprobante');

  return [
    ...(withPdf
      ? [
          actionChoice<IssuedAction>('arrow', 'Mandar por email', 'email'),
          WHATSAPP_CHOICE,
          actionChoice<IssuedAction>('download', 'Generar el PDF', 'pdf'),
        ]
      : []),
    ...(corrections.length > 0 ? [emit('corregir', 'Corregirla')] : []),
    ...(actions.creditNote ? [emit('nota-credito', 'Hacer una nota de crédito')] : []),
    ...(actions.debitNote ? [emit('nota-debito', 'Hacer una nota de débito')] : []),
    ...(actions.repeat ? [emit('repetir', 'Repetirlo')] : []),
  ];
}

/**
 * Qué hacer con el comprobante que se está viendo. Arranca en "Volver", para que Enter siga volviendo a la lista. Una
 * nota o repetir corren acá: volver desde su primera pregunta vuelve a esta, y terminarlos es `'terminado'`. Sin nada
 * que ofrecer, no pregunta.
 */
async function askIssuedAction(
  choices: Array<Choice<IssuedAction>>,
  emit: (action: EmitAction) => Promise<Back | void>,
): Promise<'no' | 'terminado' | PdfAction> {
  if (choices.length === 0) {
    return 'no';
  }

  for (;;) {
    const action = await chooseOne<IssuedAction>('¿Qué hacemos con este comprobante?', choices, 'no', {
      back: { label: withIcon('back', 'Volver'), value: 'no' },
      escapeValue: 'no',
    });

    if (!isEmitAction(action)) {
      return action;
    }

    // Ctrl+C en una nota o un repetir: Consultas no emite, así que el aviso de que no se emitió nada va acá.
    if ((await runEmissionFromMenu(() => emit(action))) !== BACK) {
      return 'terminado';
    }
  }
}

/** La nota, el repetir o la corrección de un A, B, C, FCE o recibo, con el comprobante que se está viendo. */
function emitFromVoucher(
  detail: Extract<VoucherDetail, { service: 'wsfe' }>,
  query: QueriedFrom,
  actions: VoucherActions,
): (action: EmitAction) => Promise<Back | void> {
  const { pointOfSale, voucher, voucherKind } = detail;
  const chosen = { number: voucher.number, pointOfSale, voucherKind };
  const withSession = (run: (session: InteractiveSession) => Promise<Back | void>) =>
    withQueriedPointOfSale(query.session, 'wsfe', query.pointOfSale, run);
  const followUp = <S extends { readonly invoice?: IssuedVoucher; readonly totalAmount?: number }>(
    correction: CorrectionFollowUp,
  ) => ({
    nothingEmitted: correction.nothingEmitted,
    // Programada saldría otro día, y acá hay que saber si salió.
    withoutSchedule: true,
    onResult: (result: EmissionResult, state: S) =>
      correction.onResult(result, { invoice: state.invoice?.total, note: state.totalAmount }),
  });
  const flows = (session: InteractiveSession): CorrectionFlows => ({
    note: (plan, follow) =>
      runNoteFlow(session, plan.note, chosen, {
        correction: plan.annuls ? 'total' : 'diferencia',
        followUp: followUp(follow),
      }),
    newInvoice: (change, follow) => runRepeatFlow(session, chosen, { change, followUp: followUp(follow) }),
  });

  return (action) =>
    action === 'corregir'
      ? runCorrectionFlow(
          {
            currency: voucher.currency,
            invoiceKind: voucherKind,
            noteKind: (plan) => noteKindChoices(plan.note, voucherKind),
            number: voucher.number,
            pointOfSale,
            total: voucher.total,
            voucher,
            withSession: (run) => withSession((session) => run(flows(session))),
          },
          correctionProblems(voucherKind, actions, voucher),
        )
      : withSession((session) =>
          action === 'repetir'
            ? runRepeatFlow(session, chosen)
            : runNoteFlow(session, action === 'nota-credito' ? 'credito' : 'debito', chosen),
        );
}

/** Lo mismo con la E y sus notas. */
function emitFromExportVoucher(
  detail: IssuedExportDetail,
  query: QueriedFrom,
  actions: VoucherActions,
): (action: EmitAction) => Promise<Back | void> {
  const { pointOfSale: invoicePointOfSale, voucher, voucherKind } = detail;
  const chosen = { number: voucher.number, pointOfSale: invoicePointOfSale };
  const withSession = (run: (session: InteractiveSession, pointOfSale: number) => Promise<Back | void>) =>
    withQueriedPointOfSale(query.session, 'wsfex', query.pointOfSale, (session) =>
      run(session, requireStepValue(configuredPointOfSale(session), 'pointOfSale')),
    );
  const noteFlow = (
    session: InteractiveSession,
    note: 'credito' | 'debito',
    options?: Parameters<typeof runExportNoteFlow>[5],
  ) => runExportNoteFlow(session, note, voucherKind, undefined, chosen, options);
  const flows = (session: InteractiveSession, pointOfSale: number): CorrectionFlows => ({
    note: (plan, correction) =>
      noteFlow(session, plan.note, {
        correction: plan.annuls ? 'total' : 'diferencia',
        followUp: {
          nothingEmitted: correction.nothingEmitted,
          withoutSchedule: true,
          onResult: (result, state) =>
            correction.onResult(result, { invoice: state.invoice?.total, note: sumExportItems(state.items ?? []) }),
        },
      }),
    newInvoice: (_change, correction) =>
      runExportRepeatFlow(session, pointOfSale, chosen, {
        nothingEmitted: correction.nothingEmitted,
        withoutSchedule: true,
        onResult: (result) => correction.onResult(result, {}),
      }),
  });

  return (action) =>
    action === 'corregir'
      ? runCorrectionFlow(
          {
            currency: voucher.currencyCode,
            invoiceKind: voucherKind,
            noteKind: (plan) => (plan.note === 'credito' ? EXPORT_CREDIT_NOTE_KIND : EXPORT_DEBIT_NOTE_KIND),
            number: voucher.number,
            pointOfSale: invoicePointOfSale,
            total: voucher.total,
            withSession: (run) => withSession((session, pointOfSale) => run(flows(session, pointOfSale))),
          },
          correctionProblems(voucherKind, actions),
        )
      : withSession((session, pointOfSale) =>
          action === 'repetir'
            ? runExportRepeatFlow(session, pointOfSale, chosen)
            : noteFlow(session, action === 'nota-credito' ? 'credito' : 'debito'),
        );
}

/** Lo que se hace con el PDF además de guardarlo. */
type Way = EmailWay | 'whatsapp';

/** Lo que no pasó si no se genera el PDF. */
const UNDONE: Record<'borrador' | 'email' | 'whatsapp', string> = {
  borrador: 'ni se abrió el borrador',
  email: 'ni se mandó el email',
  whatsapp: 'ni se abrió WhatsApp',
};
const undoneKind = (way: Way): keyof typeof UNDONE => (typeof way === 'string' ? way : 'email');

const notSentText = (way: EmailWay): string =>
  way === 'borrador' ? 'No se abrió el borrador.' : 'No se mandó el email.';

interface IssuedDelivery {
  readonly client: EmailRecipientRef;
  readonly config: ArcliConfig;
  readonly environment: ArcliEnvironment;
  /** Al PDF le falta un dato o puede venir mal: se pregunta antes de mandarlo, como en `email enviar`. */
  readonly incomplete: boolean;
  readonly voucher: PdfVoucher;
  readonly way: Way;
}

/**
 * Manda el PDF recién hecho, como `arcli email enviar`. Lo mandado no vuelve: con avisos, se pregunta antes. El borrador
 * se revisa antes de enviarlo: no pregunta.
 */
async function mailPdf(pdf: SavedPdf, delivery: IssuedDelivery & { readonly way: EmailWay }): Promise<void> {
  const { client, environment, incomplete, voucher, way } = delivery;
  const config = way === 'borrador' ? delivery.config : { ...delivery.config, email: way.account };
  const notSent = () => writeTerminalOutput(noticePanel(`${notSentText(way)} El PDF quedó guardado.`, 'muted'));

  if (
    way !== 'borrador' &&
    incomplete &&
    !(await confirm('¿Mandamos el email igual?', 'Sí, mandarlo', 'No, no mandarlo', undefined, {
      defaultAnswer: false,
    }))
  ) {
    notSent();

    return;
  }

  const to = await askRecipients(config, client, environment);

  if (to === BACK) {
    notSent();

    return;
  }

  await deliverWaiting((interruption) =>
    deliverByEmail(way, issuedEmailable({ pdf, voucher }, { email: to }), config, interruption),
  );
}

/** Un error se muestra sin salir de la lista. Con `delivery`, además lo manda por email o abre el chat. */
async function writePdf(
  voucher: PdfVoucher,
  config: ArcliConfig,
  delivery?: Omit<IssuedDelivery, 'config' | 'voucher'>,
): Promise<void> {
  const [outcome] = await generatePdfs({
    config,
    createExporter: () => createPdfExporter(config, defaultPdfStepDependencies),
    vouchers: [voucher],
  });

  if (!outcome) {
    throw new Error('La generación del PDF terminó sin resultado.');
  }

  writeTerminalOutput(formatPdfOutcomeAsText(outcome));

  if (delivery && 'path' in outcome) {
    const { client, environment, way } = delivery;

    if (way === 'whatsapp') {
      // ARCLI no envía nada: los avisos del PDF ya están a la vista antes de adjuntarlo.
      await deliverByWhatsapp({ client, config, environment, pdfPath: outcome.path, voucher });

      return;
    }

    const incomplete = delivery.incomplete || pdfNotices(outcome).length > 0;

    await mailPdf(outcome, { ...delivery, config, incomplete, voucher, way });
  }
}

/**
 * Mis comprobantes: lo que se puede hacer con el A, B o C que se está viendo: su PDF, como `arcli pdf generar` (lo que
 * se contesta va solo al PDF), una nota o repetirlo. Si ARCLI no arma el PDF (`issuedPdfObstacle`), dice por qué y
 * ofrece el resto. Devuelve `true` si terminó una nota o un repetir: ahí termina la consulta.
 */
export async function offerIssuedPdf(
  session: InteractiveSession,
  detail: Extract<VoucherDetail, { service: 'wsfe' }>,
  query: QueriedFrom,
): Promise<boolean | void> {
  const { pointOfSale, voucher, voucherKind } = detail;

  const obstacle = issuedPdfObstacle(voucher);

  if (obstacle) {
    writeTerminalOutput(noticePanel(obstacle, 'muted'));
  }

  const actions = issuedVoucherActions(detail, session.runtime.config.emisor.facturaA, today());
  const action = await askIssuedAction(
    actionChoices(actions, !obstacle && Boolean(voucher.cae), correctionProblems(voucherKind, actions, voucher)),
    emitFromVoucher(detail, query, actions),
  );

  if (action === 'terminado') {
    return true;
  }

  const way = action === 'email' ? await chooseEmailWay() : action === 'whatsapp' ? action : undefined;

  if (action === 'no' || (action === 'email' && !way)) {
    return;
  }

  const { runtime } = session;
  const waiting = waitingSpinner({ outputJson: false });
  const { readFailed, record } = await savedRecordOf(
    openLocalVoucherRecords(runtime, { onWaiting: waiting.onWaiting }),
    {
      arcaType: voucherKind.arcaType,
      cae: voucher.cae,
      number: voucher.number,
      pointOfSale,
    },
  ).finally(() => waiting.stop());

  // Antes de las preguntas: explica por qué se vuelve a pedir algo que se había contestado al emitir.
  if (readFailed) {
    writeLocalDataNotices([{ text: describeUnreadSavedData(readFailed) }]);
  }

  const prepared = { config: runtime.config, detail, record };
  const answers = await askMissingData(issuedPdf(prepared));

  if (answers === BACK) {
    writeTerminalOutput(
      noticePanel(way ? `No se generó el PDF ${UNDONE[undoneKind(way)]}.` : 'No se generó el PDF.', 'muted'),
    );

    return;
  }

  const issued = issuedPdf({ ...prepared, typed: answers });
  const config = await completeIssuer(issued.config, 'no generar el PDF');

  const notices = describeIssuedPdf(issued, { namesOptions: false });

  warnPdfNotices(notices);
  await writePdf(
    billingPdfVoucher(issued.result, issued.input, config),
    config,
    way && {
      client: {
        clientId: record?.clienteId,
        document: { number: detail.voucher.documentNumber, typeCode: detail.voucher.documentTypeCode },
      },
      way,
      environment: detail.environment,
      incomplete: Boolean(readFailed) || notices.length > 0,
    },
  );
}

/**
 * El nombre, el domicilio y la descripción del único ítem, si faltan o ARCA puede haberles cambiado letras. Enter deja el
 * que está, y eso no es escribirlo: no se devuelve, así el aviso sale igual.
 */
async function askExportTexts({ doubtful, missingTexts }: IssuedExportPdf): Promise<ExportPdfInput> {
  const doubtfulValue = (field: 'clientAddress' | 'clientName' | 'item') =>
    doubtful.find((text) => text.field === field && (text.item?.only ?? true))?.value;
  const name = doubtfulValue('clientName');
  const address = doubtfulValue('clientAddress');
  const description = doubtfulValue('item');
  const written = (answer: string, current: string | undefined) => (answer === current ? undefined : answer);

  if (name ?? address ?? description) {
    writeTerminalOutput(noticePanel(DOUBTFUL_TEXTS_REASON, 'muted'));
  }

  return {
    receiverName: name || missingTexts.includes('clientName') ? written(await askReceiverName(name), name) : undefined,
    receiverAddress:
      address || missingTexts.includes('clientAddress')
        ? written(await askReceiverAddress(address), address)
        : undefined,
    pdfDescription: description
      ? written(await askText('Descripción del ítem', { defaultValue: description }), description)
      : undefined,
  };
}

/**
 * Mis comprobantes: lo mismo con la E o la nota E. Su PDF lo busca de nuevo, como `arcli pdf generar`, porque la
 * lista no trae los nombres que imprime el PDF: si se emitió con ARCLI están guardados y no se consulta a ARCA.
 */
export async function offerIssuedExportPdf(
  session: InteractiveSession,
  viewed: IssuedExportDetail,
  gateway: ExportGateway,
  query: QueriedFrom,
): Promise<boolean | void> {
  const { environment, pointOfSale, service, voucher, voucherKind } = viewed;
  const actions = issuedVoucherActions(viewed, session.runtime.config.emisor.facturaA, today());
  const action = await askIssuedAction(
    actionChoices(actions, Boolean(voucher.cae), correctionProblems(voucherKind, actions)),
    emitFromExportVoucher(viewed, query, actions),
  );

  if (action === 'terminado') {
    return true;
  }

  const way = action === 'email' ? await chooseEmailWay() : action === 'whatsapp' ? action : undefined;

  if (action === 'no' || (action === 'email' && !way)) {
    return;
  }

  const { runtime } = session;
  const source = { gateway: withPrintedNames(gateway), service, voucherKind };
  const found = await orShowQueryError(() =>
    waitForArca(
      'Buscando el comprobante...',
      async (_signal, setText) => {
        const records = openLocalVoucherRecords(runtime, { onWaiting: () => setText(LOCAL_RECORDS_BUSY_TEXT) });
        const detail = await lookupVoucher(
          { service, voucherKind },
          { environment, number: voucher.number, pointOfSale },
          { arcaOnly: isArcaOnly({}, runtime), lacks: lacksPrintedNames, queryArca: (run) => run(source), records },
        );
        const saved = await savedRecordOf(
          records,
          { arcaType: voucherKind.arcaType, cae: detail.voucher.cae, number: voucher.number, pointOfSale },
          detail.local,
        );

        return { detail, saved };
      },
      { pending: true, query: true },
    ),
  );

  if (found?.detail.service !== 'wsfex') {
    return;
  }

  const { detail, saved } = found;

  writeLocalDataNotices([
    ...describeLocalLookup(detail.local, { environment, pointOfSale, shortcut: voucherKind.shortcut }),
    ...(saved.readFailed ? [{ text: describeUnreadSavedData(saved.readFailed) }] : []),
  ]);

  const prepared = { config: runtime.config, detail, record: saved.record };
  const issued = issuedExportPdf({ ...prepared, typed: await askExportTexts(issuedExportPdf(prepared)) });
  const config = await completeIssuer(issued.config, 'no generar el PDF');

  const notices = describeIssuedExportPdf(issued, { namesOptions: false });

  warnPdfNotices(notices);
  await writePdf(
    { family: 'export', result: issued.result },
    config,
    way && {
      client: { clientId: saved.record?.clienteId },
      way,
      environment: detail.environment,
      incomplete: Boolean(saved.readFailed) || notices.length > 0,
    },
  );
}
