import { resolveSaleCondition } from '../../modules/catalog/sale-condition';
import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import { deliveryPanels } from '../../modules/email/email-outcome.presenter';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { withPrintedNames } from '../../modules/export/export.printed-names';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { describeLocalLookup, describeUnreadSavedData } from '../../modules/local-data/local-save.presenter';
import {
  type ExportPdfInput,
  type IssuedExportDetail,
  type IssuedExportPdf,
  issuedExportPdf,
  lacksPrintedNames,
} from '../../modules/pdf/issued-export-pdf';
import { type IssuedPdf, issuedPdf, issuedPdfObstacle } from '../../modules/pdf/issued-pdf';
import { missingCharacterNotices } from '../../modules/pdf/missing-characters';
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
import { isArcaOnly, lookupVoucher, savedRecordOf } from '../../modules/vouchers/voucher-lookup';
import type { VoucherDetail } from '../../modules/vouchers/voucher-query';
import { attentionNoticesPanel, noticePanel, withIcon, writeTerminalOutput } from '../../ui';
import { attachEmails, createPdfExporter, defaultPdfStepDependencies } from '../commands/billing.command.pdf';
import { issuedEmailable } from '../commands/issued-pdf.shared';
import { withConfigService } from '../config-service';
import { LOCAL_RECORDS_BUSY_TEXT, openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';
import { waitingSpinner } from '../voucher-query';

import { actionChoice } from './action-choice';
import { deliverWaiting, waitForArca } from './arca-wait';
import { runEmailSetup } from './email.flow';
import { orShowQueryError } from './invoice-picker';
import { completeIssuer } from './issuer';
import { askPdfDescription, askReceiverAddress, askReceiverName, askSaleCondition } from './pdf.flow';
import { askText, chooseOne, confirm } from './prompts';
import { askRecipients, emailIsReady, type EmailRecipientRef } from './send-email';
import type { InteractiveSession } from './session';

/** Lo que falta, con las preguntas del PDF al emitir: lo que ya se sabe no se vuelve a preguntar. Esc, BACK. */
async function askMissingData(issued: IssuedPdf): Promise<Back | BillingPdfInput> {
  const { config, input, missing } = issued;
  const pdfDescription = missing.includes('descripcion') ? await askPdfDescription() : input.pdfDescription;
  const receiverName = missing.includes('receptorNombre') ? await askReceiverName() : input.receiverName;
  const receiverAddress = missing.includes('receptorDomicilio') ? await askReceiverAddress() : input.receiverAddress;
  const saleCondition = missing.includes('condicionVenta')
    ? await askSaleCondition(resolveSaleCondition(input, config))
    : input.saleCondition;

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

type IssuedAction = 'email' | 'no' | 'pdf';

/**
 * Qué hacer con el comprobante que se está viendo. Arranca en "Volver", para que Enter siga volviendo a la lista. Uno sin
 * CAE no puede tener PDF.
 */
const askIssuedAction = async (cae: string | undefined): Promise<IssuedAction> =>
  cae
    ? chooseOne<IssuedAction>(
        '¿Qué hacemos con este comprobante?',
        [
          actionChoice('check', 'Mandar por email', 'email' as const),
          actionChoice('check', 'Generar el PDF', 'pdf' as const),
        ],
        'no',
        { back: { label: withIcon('back', 'Volver'), value: 'no' }, escapeValue: 'no' },
      )
    : 'no';

const NOT_SENT_PDF_SAVED = 'No se mandó el email. El PDF quedó guardado.';

/** La cuenta de email para mandar uno de la lista, ofreciendo configurarla si falta. Sin ella, `undefined`. */
async function readyEmailAccount(): Promise<ArcliConfig['email']> {
  const read = () => withConfigService((service) => service.getConfig());

  if (!emailIsReady(read())) {
    const setUp = await confirm(
      'El email todavía no está configurado. ¿Lo configuramos ahora?',
      'Sí, configurarlo',
      'Ahora no',
    );

    if (!setUp) {
      return undefined;
    }

    await runEmailSetup();
  }

  const config = read();

  // Sin guardar nada (se canceló la guía), no se sigue.
  return emailIsReady(config) ? config.email : undefined;
}

interface IssuedDelivery {
  readonly client: EmailRecipientRef;
  readonly config: ArcliConfig;
  readonly email: ArcliConfig['email'];
  readonly environment: ArcliEnvironment;
  /** Al PDF le falta un dato o puede venir mal: se pregunta antes de mandarlo, como en `email enviar`. */
  readonly incomplete: boolean;
  readonly voucher: PdfVoucher;
}

/** Manda el PDF recién hecho, como `arcli email enviar`. Lo mandado no vuelve: con avisos, se pregunta antes. */
async function mailPdf(pdf: SavedPdf, delivery: IssuedDelivery): Promise<void> {
  const { client, environment, incomplete, voucher } = delivery;
  const config = { ...delivery.config, email: delivery.email };
  const notSent = () => writeTerminalOutput(noticePanel(NOT_SENT_PDF_SAVED, 'muted'));

  if (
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

  await deliverWaiting(async (interruption) => {
    const [sent] = await attachEmails([issuedEmailable({ pdf, voucher }, { email: to })], config, {
      ...defaultPdfStepDependencies,
      interruption,
    });

    writeTerminalOutput(deliveryPanels({ email: sent?.email }).join('\n'));
  });
}

/** Un error se muestra sin salir de la lista. Con `delivery`, además lo manda por email. */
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
    const incomplete = delivery.incomplete || missingCharacterNotices(outcome).length > 0;

    await mailPdf(outcome, { ...delivery, config, incomplete, voucher });
  }
}

/**
 * Mis comprobantes: el PDF del A, B o C que se está viendo, como `arcli pdf generar`. Lo que se contesta va solo
 * al PDF. Si ARCLI no lo arma (`issuedPdfObstacle`), en lugar de la pregunta dice por qué.
 */
export async function offerIssuedPdf(
  session: InteractiveSession,
  detail: Extract<VoucherDetail, { service: 'wsfe' }>,
): Promise<void> {
  const { pointOfSale, voucher, voucherKind } = detail;

  const obstacle = issuedPdfObstacle(voucher);

  if (obstacle) {
    writeTerminalOutput(noticePanel(obstacle, 'muted'));

    return;
  }

  const action = await askIssuedAction(voucher.cae);
  const email = action === 'email' ? await readyEmailAccount() : undefined;

  if (action === 'no' || (action === 'email' && !email)) {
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
      noticePanel(email ? 'No se generó el PDF ni se mandó el email.' : 'No se generó el PDF.', 'muted'),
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
    email && {
      client: { clientId: record?.clienteId, documentNumber: detail.voucher.documentNumber },
      email,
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
      ? written(await askText('Descripción del ítem:', { defaultValue: description }), description)
      : undefined,
  };
}

/**
 * Mis comprobantes: el PDF de la E o la nota E que se está viendo. Lo busca de nuevo, como `arcli pdf generar`, porque la
 * lista no trae los nombres que imprime el PDF: si se emitió con ARCLI están guardados y no se consulta a ARCA.
 */
export async function offerIssuedExportPdf(
  session: InteractiveSession,
  { environment, pointOfSale, service, voucher, voucherKind }: IssuedExportDetail,
  gateway: ExportGateway,
): Promise<void> {
  const action = await askIssuedAction(voucher.cae);
  const email = action === 'email' ? await readyEmailAccount() : undefined;

  if (action === 'no' || (action === 'email' && !email)) {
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
    email && {
      client: { clientId: saved.record?.clienteId },
      email,
      environment: detail.environment,
      incomplete: Boolean(saved.readFailed) || notices.length > 0,
    },
  );
}
