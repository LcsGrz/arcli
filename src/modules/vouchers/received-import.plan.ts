import type { ReceivedVoucher } from './received-store';
import type { ImportOutcome } from './voucher-import.plan';

/** Lo guardado de un recibido. */
interface SavedReceived extends Pick<ReceivedVoucher, 'fecha' | 'totalCentavos'> {
  /** Si `voucher` trae algo que acá falta. */
  readonly lacks: (voucher: ReceivedVoucher) => boolean;
}

/** Cuál es: la numeración es de cada emisor, y un CAEA se repite en varios. */
const keyOf = (voucher: ReceivedVoucher) =>
  [voucher.emisorTipoDocumento, voucher.emisorNumeroDocumento, voucher.tipo, voucher.puntoVenta, voucher.numero].join(
    '-',
  );

/** Qué se hace con cada recibido de un archivo, en el mismo orden. Como en los emitidos: suma y completa, nunca cambia. */
export function planReceivedImport(
  vouchers: readonly ReceivedVoucher[],
  savedOf: (voucher: ReceivedVoucher) => SavedReceived | undefined,
): readonly ImportOutcome[] {
  const seen = new Map<string, ReceivedVoucher>();

  return vouchers.map((voucher): ImportOutcome => {
    const key = keyOf(voucher);
    const saved = savedOf(voucher);
    const first = seen.get(key);
    const known = saved ?? first;

    if (known && (known.fecha !== voucher.fecha || known.totalCentavos !== voucher.totalCentavos)) {
      return { differs: true, kind: 'igual' };
    }

    seen.set(key, first ?? voucher);

    if (!known) {
      return { kind: 'nuevo' };
    }

    // Lo que falta ya lo completó la primera.
    return !first && saved?.lacks(voucher) ? { kind: 'completado' } : { differs: false, kind: 'igual' };
  });
}
