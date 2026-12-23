import { discriminatesIva, getVoucherKindByArcaType } from '../catalog/voucher-kind-map';

import type { VoucherRecord } from './voucher-record-store';

/** Los importes que trae el archivo de emitidos de ARCA. */
type FileAmounts = Partial<
  Pick<
    VoucherRecord,
    | 'alicuotasIva'
    | 'exentoCentavos'
    | 'ivaCentavos'
    | 'netoCentavos'
    | 'noGravadoCentavos'
    | 'totalCentavos'
    | 'tributosCentavos'
  >
> &
  Pick<VoucherRecord, 'tipo'>;

/**
 * Si los importes de una A o B importada cierran al centavo: las alícuotas suman el neto y el IVA, y las partes, el
 * total. Con eso el Libro IVA no necesita el detalle de ARCA (regla de ARCLI, no de un manual). Un importe sin guardar
 * vale 0; con el total en 0 la suma no prueba nada. La E no: el archivo no discrimina su total.
 */
export function fileAmountsAddUp({
  alicuotasIva = [],
  exentoCentavos = 0,
  ivaCentavos = 0,
  netoCentavos = 0,
  noGravadoCentavos = 0,
  tipo,
  totalCentavos,
  tributosCentavos = 0,
}: FileAmounts): boolean {
  const kind = getVoucherKindByArcaType(tipo);

  return (
    kind !== null &&
    discriminatesIva(kind.letter) &&
    totalCentavos !== 0 &&
    alicuotasIva.reduce((sum, { baseCentavos }) => sum + baseCentavos, 0) === netoCentavos &&
    alicuotasIva.reduce((sum, { importeCentavos }) => sum + importeCentavos, 0) === ivaCentavos &&
    netoCentavos + ivaCentavos + exentoCentavos + noGravadoCentavos + tributosCentavos === totalCentavos
  );
}
