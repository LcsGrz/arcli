import { isVoucherLinkable } from '../modules/clients/client-to-save';
import type { ArcliEnvironment } from '../modules/config/config.schemas';
import { describeRecordCorrection } from '../modules/local-data/local-save.presenter';
import { correctSavedRecord } from '../modules/vouchers/voucher-record-correction';
import type { LocalSaveReport } from '../modules/vouchers/voucher-record-saving';
import type { ArcliDataCorrection, VoucherRecordStore } from '../modules/vouchers/voucher-record-store';

import { writeLocalDataNotices } from './local-records';

/** Abre la base de comprobantes recién al corregir: lo emitido ya se guardó antes del PDF. */
export type CorrectableRecords = () => Pick<VoucherRecordStore, 'correctArcliData'>;

/** El comprobante emitido cuyo PDF se generó: su CAE, cómo quedó guardado y su entorno. */
interface PdfGenerated {
  readonly cae: string | null;
  readonly environment: ArcliEnvironment;
  readonly localRecord?: LocalSaveReport;
}

/**
 * Con el PDF generado, corrige lo guardado del comprobante con lo que quedó impreso (lo que se pregunta después del
 * CAE). Solo si el comprobante quedó guardado; si corregir falla, un aviso en el panel de datos locales.
 */
export async function correctRecordAfterPdf(
  records: CorrectableRecords | undefined,
  voucher: PdfGenerated,
  correction: ArcliDataCorrection,
): Promise<void> {
  if (!records || !voucher.cae || !isVoucherLinkable(voucher.localRecord)) {
    return;
  }

  const report = await correctSavedRecord(records(), voucher.cae, correction);

  writeLocalDataNotices(describeRecordCorrection(report, voucher.environment).map((text) => ({ text })));
}
