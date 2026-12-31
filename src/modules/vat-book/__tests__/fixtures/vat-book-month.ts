import type { StoredVoucherRecord, VoucherRecordStore } from '../../../vouchers/voucher-record-store';
import { buildVatBook, type VatBookResult } from '../../vat-book';

const NOVEMBER = { desde: '2026-11-01', hasta: '2026-11-30', periodo: '2026-11' } as const;

/**
 * Un mes entero: cada comprobante, solo en su serie con el número 1 (un punto de venta por comprobante), y `ultimos`
 * consultado en diciembre dice que es el último. Así no hay huecos ni bordes sin confirmar, tampoco en la E.
 */
function completeMonth(
  records: readonly StoredVoucherRecord[],
): Pick<VoucherRecordStore, 'findByNumbers' | 'readPeriod'> {
  const month = records.map((record, index) => ({ ...record, numero: 1, puntoVenta: index + 1 }));

  return {
    findByNumbers: async () => [],
    readPeriod: async () => ({
      boundaries: [],
      lastNumbers: month.map(({ puntoVenta, tipo }) => ({
        consultadoEl: '2026-12-20T12:00:00.000Z',
        numero: 1,
        puntoVenta,
        tipo,
      })),
      records: month,
    }),
  };
}

/** El libro de noviembre de un inscripto con esos comprobantes, sin huecos; falla si no lo arma. */
export async function novemberBook(
  records: readonly StoredVoucherRecord[],
): Promise<Extract<VatBookResult, { kind: 'book' }>> {
  const result = await buildVatBook({
    environment: 'produccion',
    findClient: async () => undefined,
    issuerIvaCondition: 'responsable-inscripto',
    period: NOVEMBER,
    store: completeMonth(records),
  });

  if (result.kind !== 'book') {
    throw new Error(`No armó el libro: ${JSON.stringify(result)}.`);
  }

  return result;
}
