import { savedRecordOf } from '../vouchers/voucher-lookup';
import { exportIssuedVoucherFromRecord } from '../vouchers/voucher-record.mapping';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import { doubtfulExportTexts, withArcaTexts } from './export.free-texts';
import type { ExportIssuedVoucher } from './export.types';

/** Un comprobante de ARCA con los textos de `saved`, el mismo guardado en esta computadora. Los demás datos no cambian. */
function withTextsOf(voucher: ExportIssuedVoucher, saved: ExportIssuedVoucher): ExportIssuedVoucher {
  return {
    ...voucher,
    clientAddress: saved.clientAddress || voucher.clientAddress,
    clientName: saved.clientName || voucher.clientName,
    clientTaxId: saved.clientTaxId || voucher.clientTaxId,
    commercialObservations: saved.commercialObservations || voucher.commercialObservations,
    incotermDescription: saved.incotermDescription || voucher.incotermDescription,
    // Cada uno con el suyo: si la lista guardada no es la misma, vale la de ARCA.
    items: voucher.items?.map((item, index) => {
      const same = saved.items?.[index];

      return same?.total === item.total
        ? { ...item, code: same.code || item.code, description: same.description || item.description }
        : item;
    }),
    observations: saved.observations || voucher.observations,
    paymentTerms: saved.paymentTerms || voucher.paymentTerms,
  };
}

/**
 * Un comprobante E para copiar sus datos en otro (el asociado de una nota, "Repetir"): los textos guardados en esta
 * computadora ganan a los de ARCA, que cambia letras por `¿`. Tiene que ser el mismo CAE. `doubtfulTexts` son los que
 * quedaron con `¿`. Si la base no se puede leer valen los de ARCA.
 */
export async function completeWithSavedTexts(
  voucher: ExportIssuedVoucher,
  records?: Pick<VoucherRecordStore, 'findByNumber'>,
): Promise<ExportIssuedVoucher> {
  const { record } = records ? await savedRecordOf(records, voucher) : {};
  const completed = withArcaTexts(record ? withTextsOf(voucher, exportIssuedVoucherFromRecord(record)) : voucher);
  const sent = record?.fuente === 'emitido' && record.detalleCompleto === true;

  return { ...completed, doubtfulTexts: doubtfulExportTexts(completed, sent) };
}
