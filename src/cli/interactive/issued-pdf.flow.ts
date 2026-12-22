import { resolveSaleCondition } from '../../modules/billing/sale-condition';
import type { ArcliConfig } from '../../modules/config/config.schemas';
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
import {
  describeIssuedExportPdf,
  describeIssuedPdf,
  DOUBTFUL_TEXTS_REASON,
  formatPdfOutcomeAsText,
  PDF_QUESTION,
} from '../../modules/pdf/pdf.presenter';
import {
  type BillingPdfInput,
  billingPdfVoucher,
  generatePdfs,
  type PdfVoucher,
} from '../../modules/pdf/pdf-generation';
import { isArcaOnly, lookupVoucher, savedRecordOf } from '../../modules/vouchers/voucher-lookup';
import type { VoucherDetail } from '../../modules/vouchers/voucher-query';
import { attentionNoticesPanel, noticePanel, writeTerminalOutput } from '../../ui';
import { createPdfExporter, defaultPdfStepDependencies } from '../commands/billing.command.pdf';
import { LOCAL_RECORDS_BUSY_TEXT, openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';
import { waitingSpinner } from '../voucher-query';

import { waitForArca } from './arca-wait';
import { orShowQueryError } from './invoice-picker';
import { completeIssuer } from './issuer';
import { askPdfDescription, askReceiverAddress, askReceiverName, askSaleCondition } from './pdf.flow';
import { askText, confirm } from './prompts';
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

/** La pregunta del PDF. Arranca en "No", para que Enter siga volviendo a la lista. Uno sin CAE no puede tenerlo. */
const wantsPdf = async (cae: string | undefined): Promise<boolean> =>
  Boolean(cae) &&
  (await confirm(PDF_QUESTION.message, PDF_QUESTION.yes, PDF_QUESTION.no, undefined, { defaultAnswer: false }));

/** Un error se muestra sin salir de la lista. */
async function writePdf(voucher: PdfVoucher, config: ArcliConfig): Promise<void> {
  const outcomes = await generatePdfs({
    config,
    createExporter: () => createPdfExporter(config, defaultPdfStepDependencies),
    vouchers: [voucher],
  });

  writeTerminalOutput(outcomes.map((outcome) => formatPdfOutcomeAsText(outcome)).join('\n'));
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

  if (!(await wantsPdf(voucher.cae))) {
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
    writeTerminalOutput(noticePanel('No se generó el PDF.', 'muted'));

    return;
  }

  const issued = issuedPdf({ ...prepared, typed: answers });
  const config = await completeIssuer(issued.config, 'no generar el PDF');

  warnPdfNotices(describeIssuedPdf(issued, { namesOptions: false }));
  await writePdf(billingPdfVoucher(issued.result, issued.input, config), config);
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
  if (!(await wantsPdf(voucher.cae))) {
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

  warnPdfNotices(describeIssuedExportPdf(issued, { namesOptions: false }));
  await writePdf({ family: 'export', result: issued.result }, config);
}
