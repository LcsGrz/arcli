import type { ImportOutcome } from './voucher-import.plan';
import type { SaveSideEffects, VoucherNumber, VoucherRecord } from './voucher-record-store';

/**
 * Un comprobante que otro le emitió a este CUIT, del CSV de recibidos de ARCA. No es un `VoucherRecord`: así no se puede
 * guardar ni sumar con lo emitido. Los importes son siempre en pesos, como los trae el archivo; lo que no informa no
 * está.
 */
export interface ReceivedVoucher
  extends
    VoucherNumber,
    Pick<
      VoucherRecord,
      | 'alicuotasIva'
      | 'exentoCentavos'
      | 'fecha'
      | 'ivaCentavos'
      | 'netoCentavos'
      | 'noGravadoCentavos'
      | 'totalCentavos'
      | 'tributosCentavos'
    > {
  /** El CAE o el CAEA. Varios comprobantes pueden tener el mismo: no los distingue. */
  readonly cae: string;
  /** La de `monedaOriginal`, con 6 decimales. */
  readonly cotizacion?: string;
  readonly emisorNombre?: string;
  readonly emisorNumeroDocumento: string;
  readonly emisorTipoDocumento: number;
  /** Como la escribe el archivo; sin ella, el comprobante es en pesos. */
  readonly monedaOriginal?: string;
}

/** Los recibidos de un CUIT y entorno (`recibidos.db`). Los errores de la base son `LocalDataError`. */
export interface ReceivedVoucherStore {
  /** Todos en una transacción, un resultado por cada uno: se crean o se completan, nunca se cambia un dato. */
  importAll(
    vouchers: readonly ReceivedVoucher[],
  ): Promise<SaveSideEffects & { readonly outcomes: readonly ImportOutcome[] }>;
  /** Lo que haría `importAll`, sin escribir ni crear la base. */
  previewImport(vouchers: readonly ReceivedVoucher[]): Promise<readonly ImportOutcome[]>;
  /** Los de esos días (`YYYY-MM-DD`, incluidos), del más viejo al más nuevo, y la fecha del último de toda la base. */
  readPeriod(
    desde: string,
    hasta: string,
  ): Promise<{ readonly lastDate?: string; readonly records: readonly ReceivedVoucher[] }>;
}
