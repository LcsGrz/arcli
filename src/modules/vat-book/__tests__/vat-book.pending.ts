import type { StoredVoucherRecord, VoucherNumber } from '../../vouchers/voucher-record-store';

/*
 * Tests primero del Libro IVA Digital, PR 2 (el formato): `vat-book.records.ts` y `vat-book.completeness.ts` todavía no
 * existen. Acá están las firmas propuestas y un import dinámico, para que los tests compilen y queden en `it.fails`
 * mientras tanto. Al implementar: crear los módulos con estas firmas (o cambiarlas y decirlo en el PR), importarlos
 * directo desde los tests, pasar los `it.fails` a `it` y borrar este archivo.
 */

// --- vat-book.records.ts --------------------------------------------------------------------------------------------

/**
 * Por qué un comprobante no entra en el archivo (diseño §4.4). Se lista con su tipo, punto de venta y número; ninguno
 * se corrige solo.
 */
type VatBookUnrepresentableReason =
  /** Con `tributos` o `tributosCentavos` distinto de 0: los campos 11, 13 a 16 y 21 todavía no se reparten (P9). */
  | 'con-tributos'
  /** Una cotización de 10000 o más no entra en 4 enteros (campo 18). */
  | 'cotizacion-fuera-de-rango'
  /** Un importe de más de 13 enteros (campos de 15 posiciones). */
  | 'importe-fuera-de-rango'
  /** Una moneda que no está en la tabla del Libro (`RUB`, `NZD`). */
  | 'moneda-fuera-de-tabla'
  /** Punto de venta de 9998 o más (la especificación pide menor a 09998). */
  | 'punto-de-venta-fuera-de-rango'
  /** E sin `receptorCuitPais` (campo 7 con código 80). */
  | 'sin-cuit-pais'
  /** `detalleCompleto` distinto de `true`. */
  | 'sin-detalle'
  /** Sin `receptorNombre` y con un documento distinto de 99 (P8: el caso de uso lo completa de clientes.db antes). */
  | 'sin-nombre'
  /** C, FCE C y lo que no es de ventas A, B o E (P5). */
  | 'tipo-no-incluido'
  /** El total no es la suma de neto de las alícuotas, IVA, no gravado, exento y tributos (campo 9). */
  | 'total-no-cuadra';

/** Un texto que se escribió distinto de como está guardado (P15): un carácter fuera de Latin-1, o cortado a 30. */
interface VatBookNotice {
  readonly campo: 'nombre';
  readonly escrito: string;
  readonly original: string;
}

/** Las líneas de un comprobante, sin el CRLF: una de 266 caracteres y una de 62 por alícuota, en Latin-1. */
export interface VatBookLines {
  readonly alicuotas: readonly string[];
  readonly avisos: readonly VatBookNotice[];
  readonly cbte: string;
  readonly kind: 'lines';
}

interface VatBookUnrepresentable {
  readonly kind: 'unrepresentable';
  readonly motivo: VatBookUnrepresentableReason;
}

/** Los dos archivos, listos para escribir: Latin-1, cada línea con CRLF (también la última). */
interface VatBookFiles {
  readonly alicuotas: Buffer;
  readonly avisos: readonly (VoucherNumber & VatBookNotice)[];
  readonly cbte: Buffer;
  readonly kind: 'files';
}

/** Todos los que no entran, juntos (no el primero): con uno solo, no se escribe nada. */
interface VatBookNotRepresentable {
  readonly kind: 'unrepresentable';
  readonly noRepresentables: readonly (VoucherNumber & { readonly motivo: VatBookUnrepresentableReason })[];
}

export interface VatBookRecordsModule {
  /** Un comprobante a sus líneas, o el motivo por el que no entra. Pura: no lee nada. */
  vatBookRecord(record: StoredVoucherRecord): VatBookLines | VatBookUnrepresentable;
  /** Los comprobantes del mes, en el orden en que vienen, a los dos archivos. */
  vatBookFiles(records: readonly StoredVoucherRecord[]): VatBookFiles | VatBookNotRepresentable;
}

// --- vat-book.completeness.ts ---------------------------------------------------------------------------------------

/** El mes, del primero al último día, en `YYYY-MM-DD`. */
interface VatBookPeriod {
  readonly desde: string;
  readonly hasta: string;
}

/** Tipo y punto de venta: lo que tiene numeración propia. */
interface VoucherSeries {
  readonly puntoVenta: number;
  readonly tipo: number;
}

/** Un comprobante vigente del mes (lo que hace falta de `findByPeriod`). */
export interface PeriodVoucher extends VoucherNumber {
  readonly detalleCompleto?: boolean;
  readonly fecha: string;
}

/**
 * Por tipo y punto de venta conocido (con algo guardado antes o después del mes): el último guardado con fecha anterior
 * al mes y el primero con fecha posterior (lo que hace falta de `findPeriodBoundaries`).
 */
export interface PeriodBoundary extends VoucherSeries {
  readonly anterior?: { readonly fecha: string; readonly numero: number };
  readonly siguiente?: { readonly fecha: string; readonly numero: number };
}

/** Una fila de `ultimos_numeros`: el último que informó ARCA y cuándo (ISO UTC). */
export interface LastNumber extends VoucherSeries {
  readonly consultadoEl: string;
  readonly numero: number;
}

export interface VatBookCompletenessInput {
  readonly bordes: readonly PeriodBoundary[];
  readonly comprobantes: readonly PeriodVoucher[];
  readonly periodo: VatBookPeriod;
  readonly ultimosNumeros: readonly LastNumber[];
}

/** Cada problema trae el comando que lo arregla (`arcli consultar fb 121 --pv 3`), uno por grupo. */
interface VatBookGap extends VoucherSeries {
  readonly comando: string;
  readonly desde: number;
  readonly hasta: number;
}

interface VatBookEdge extends VoucherSeries {
  readonly comando: string;
  /** `inicio`: puede haber del mes antes del primero; `fin`: después del último; `mes`: no hay del mes y no se sabe. */
  readonly lado: 'fin' | 'inicio' | 'mes';
}

interface VatBookMissingDetail extends VoucherNumber {
  readonly comando: string;
}

export type VatBookCompleteness =
  | { readonly completo: true; readonly revisado: readonly VoucherSeries[] }
  | {
      readonly bordes: readonly VatBookEdge[];
      readonly completo: false;
      readonly huecos: readonly VatBookGap[];
      readonly revisado: readonly VoucherSeries[];
      readonly sinDetalle: readonly VatBookMissingDetail[];
    };

export interface VatBookCompletenessModule {
  /** Pura: qué falta para que el mes esté entero (diseño §4). `revisado`, los tipos y puntos de venta que miró. */
  checkVatBookCompleteness(input: VatBookCompletenessInput): VatBookCompleteness;
}

// --- carga ----------------------------------------------------------------------------------------------------------

/** El specifier va en una variable: TypeScript no busca el módulo y, mientras no existe, el import falla al correr. */
async function loadPending<T>(specifier: string): Promise<T> {
  const loaded: unknown = await import(/* @vite-ignore */ specifier);

  return loaded as T;
}

export const loadVatBookRecords = (): Promise<VatBookRecordsModule> =>
  loadPending<VatBookRecordsModule>('../vat-book.records');

export const loadVatBookCompleteness = (): Promise<VatBookCompletenessModule> =>
  loadPending<VatBookCompletenessModule>('../vat-book.completeness');
