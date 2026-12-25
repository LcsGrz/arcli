import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { haveSameShortcut } from '../catalog/voucher-kind-map';
import type { ReceivedVoucher, ReceivedVoucherStore } from '../vouchers/received-store';
import type { VoucherDateRange } from '../vouchers/voucher-series';

import { type CurrencyTotal, totalsByCurrency } from './period-vouchers';

/** Uno de la lista: los importes son siempre en pesos. */
export type ListedReceived = ReceivedVoucher & { readonly moneda: string };

/** Los recibidos de un período. Sin decir si falta alguno: la numeración es de otros. */
export interface ReceivedVouchers {
  /** La fecha del más nuevo de todos los importados; sin ninguno, no está. */
  readonly lastDate?: string;
  readonly periodo: VoucherDateRange;
  /** Del más viejo al más nuevo. */
  readonly records: readonly ListedReceived[];
  /** El código de ARCA que se pidió; sin él, todos. */
  readonly tipo?: number;
  readonly totales: readonly CurrencyTotal[];
}

/** El caso de uso de `arcli comprobantes --recibidos`: lee solo recibidos.db, no escribe y no va a ARCA. */
export async function findReceivedVouchers({
  periodo,
  store,
  tipo,
}: Pick<ReceivedVouchers, 'periodo' | 'tipo'> & {
  readonly store: Pick<ReceivedVoucherStore, 'readPeriod'>;
}): Promise<ReceivedVouchers> {
  const { lastDate, records: saved } = await store.readPeriod(periodo.desde, periodo.hasta);
  const records = saved
    .filter((record) => tipo === undefined || haveSameShortcut(record.tipo, tipo))
    .map((record) => ({ ...record, moneda: ARCA_LOCAL_CURRENCY_CODE }));

  return { lastDate, periodo, records, tipo, totales: totalsByCurrency(records) };
}
