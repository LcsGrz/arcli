import { resolveSaleCondition } from '../../modules/billing/sale-condition';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { describeUnreadSavedData } from '../../modules/local-data/local-save.presenter';
import { type IssuedPdf, issuedPdf, issuedPdfObstacle } from '../../modules/pdf/issued-pdf';
import { formatPdfOutcomeAsText, PDF_QUESTION } from '../../modules/pdf/pdf.presenter';
import { billingPdfVoucher, generatePdfs } from '../../modules/pdf/pdf-generation';
import { savedRecordOf } from '../../modules/vouchers/voucher-lookup';
import type { VoucherDetail } from '../../modules/vouchers/voucher-query';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { defaultPdfStepDependencies, loadPdfExporter, withCancellationAsNo } from '../commands/billing.command.pdf';
import { openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';
import { waitingSpinner } from '../voucher-query';

import { askPdfDescription, askReceiverAddress, askReceiverName, askSaleCondition, completeIssuer } from './pdf.flow';
import { confirm } from './prompts';
import type { InteractiveSession } from './session';

/** Lo que falta, con las preguntas del PDF al emitir: lo que ya se sabe no se vuelve a preguntar. Esc, BACK. */
async function askMissingData(issued: IssuedPdf): Promise<Back | Pick<IssuedPdf, 'config' | 'input'>> {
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

  return {
    config: await completeIssuer(config),
    input: { pdfDescription, receiverAddress, receiverName, saleCondition },
  };
}

/**
 * Mis comprobantes: el PDF del A, B o C que se está viendo, como `arcli pdf generar`. Arranca en "No", para que Enter
 * siga volviendo a la lista. Lo que se contesta va solo al PDF, y un error se muestra sin salir de la lista. Uno sin CAE
 * no puede tener PDF: no se pregunta. Si ARCLI no lo arma (`issuedPdfObstacle`), en lugar de la pregunta dice por qué.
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

  if (
    !voucher.cae ||
    !(await confirm(PDF_QUESTION.message, PDF_QUESTION.yes, PDF_QUESTION.no, undefined, { defaultAnswer: false }))
  ) {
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

  const issued = issuedPdf({ config: runtime.config, detail, record });
  const answers = await askMissingData(issued);

  if (answers === BACK) {
    writeTerminalOutput(noticePanel('No se generó el PDF.', 'muted'));

    return;
  }

  const { config, input } = answers;
  const outcomes = await generatePdfs({
    config,
    loadExporter: () => loadPdfExporter(config, true, withCancellationAsNo(defaultPdfStepDependencies)),
    vouchers: [billingPdfVoucher(issued.result, input, config)],
  });

  writeTerminalOutput(outcomes.map((outcome) => formatPdfOutcomeAsText(outcome)).join('\n'));
}
