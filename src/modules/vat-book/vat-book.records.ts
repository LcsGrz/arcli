import { isoDateToArcaDate } from '../../lib/dates/arca-date';
import { alpha, amount, latin1Lines, numeric, rate, toLatin1 } from '../../lib/text/fixed-width';
import { ARCA_CURRENCIES, ARCA_LOCAL_CURRENCY_CODE } from '../billing/currency-codes';
import type { StoredVoucherRecord, VoucherNumber } from '../vouchers/voucher-record-store';

import { isExportVoucherType, isVatBookVoucherType } from './vat-book.voucher-types';

/*
 * Un comprobante guardado a las líneas de LIBRO_IVA_DIGITAL_VENTAS_CBTE (266) y LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS (62),
 * campo por campo como el diseño de registro (Anexo I) y las Especificaciones del Libro IVA Digital. El detalle, con la
 * fuente de cada valor, está en __tests__/fixtures/LIBRO_IVA_DIGITAL_VENTAS.md. Los importes van en la moneda original
 * del comprobante y en positivo, también en las notas (Especificaciones, consideraciones generales 1).
 */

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
  /** `detalleCompleto` distinto de `true`, o le falta un dato de la cabecera que ARCA siempre informa. */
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

/** Una fila del archivo de alícuotas. */
interface AliquotRow {
  readonly alicuotaId: number;
  readonly baseCentavos: number;
  readonly importeCentavos: number;
}

/** "Debe ser mayor o igual a 00001 y menor a 09998" (Especificaciones, campo 3). */
const MAX_POINT_OF_SALE = 9997;

/** Código de documento 80 (CUIT): el de la E, con la CUIT del país (Especificaciones, campo 7). */
const CUIT_DOCUMENT = 80;

/** Código de documento 99, "Sin identificar / Venta global diaria" (Tablas del Sistema, documentos). */
const UNIDENTIFIED_DOCUMENT = 99;

/** La leyenda del campo 8 con el documento 99, en mayúsculas (Especificaciones, campo 8). */
const FINAL_CONSUMER_NAME = 'CONSUMIDOR FINAL';

const NAME_WIDTH = 30;

/** El código de la alícuota 0 % (Tablas del Sistema, alícuotas; el mismo de WSFE). */
const ZERO_RATE_ALIQUOT = 3;

/** El tipo de cambio de los pesos, también obligatorio (campo 18). */
const LOCAL_CURRENCY_RATE = '1';

/** Campo 22: obligatorio solo para los tipos 017 y 018, que ARCLI no emite (P10). */
const NO_DUE_DATE = '00000000';

/**
 * Las monedas de ARCA que no están en la tabla de monedas del Libro (Tablas del Sistema; diseño P7). Las demás de
 * `ARCA_CURRENCIES` están, con el mismo código: los numéricos de WSFE con sus tres dígitos (`060`) [S: la tabla del
 * Libro los muestra sin el cero, `60`; se supone la misma tabla].
 */
const NOT_IN_VAT_BOOK_CURRENCIES = new Set(['NZD', 'RUB']);

const VAT_BOOK_CURRENCIES = new Set(
  ARCA_CURRENCIES.map(({ arca }) => arca).filter((code) => !NOT_IN_VAT_BOOK_CURRENCIES.has(code)),
);

/** Un comprobante a sus líneas, o el motivo por el que no entra. Pura: no lee nada. */
export function vatBookRecord(record: StoredVoucherRecord): VatBookLines | VatBookUnrepresentable {
  const motivo = unrepresentableReason(record);

  if (motivo) {
    return { kind: 'unrepresentable', motivo };
  }

  const rows = aliquotRows(record);
  const name = receiverName(record);
  const alicuotas = rows.map((row) => aliquotLine(record, row));

  return {
    alicuotas,
    avisos: name.aviso ? [name.aviso] : [],
    cbte: voucherLine(record, rows, name.text),
    kind: 'lines',
  };
}

/** Los comprobantes del mes, en el orden en que vienen, a los dos archivos. */
export function vatBookFiles(records: readonly StoredVoucherRecord[]): VatBookFiles | VatBookNotRepresentable {
  const cbte: string[] = [];
  const alicuotas: string[] = [];
  const avisos: (VoucherNumber & VatBookNotice)[] = [];
  const noRepresentables: (VoucherNumber & { readonly motivo: VatBookUnrepresentableReason })[] = [];

  for (const record of records) {
    const number = { numero: record.numero, puntoVenta: record.puntoVenta, tipo: record.tipo };
    const result = vatBookRecord(record);

    if (result.kind === 'unrepresentable') {
      noRepresentables.push({ ...number, motivo: result.motivo });
      continue;
    }

    cbte.push(result.cbte);
    alicuotas.push(...result.alicuotas);
    avisos.push(...result.avisos.map((aviso) => ({ ...number, ...aviso })));
  }

  if (noRepresentables.length > 0) {
    return { kind: 'unrepresentable', noRepresentables };
  }

  return { alicuotas: latin1Lines(alicuotas), avisos, cbte: latin1Lines(cbte), kind: 'files' };
}

/** El primer motivo por el que no entra, en el orden de la lista del diseño (§4.4); `undefined` si entra. */
function unrepresentableReason(record: StoredVoucherRecord): VatBookUnrepresentableReason | undefined {
  const isExport = isExportVoucherType(record.tipo);

  if (!isVatBookVoucherType(record.tipo)) return 'tipo-no-incluido';
  if (record.detalleCompleto !== true || isMissingHeader(record, isExport)) return 'sin-detalle';
  if ((record.tributos?.length ?? 0) > 0 || (record.tributosCentavos ?? 0) !== 0) return 'con-tributos';
  if (record.puntoVenta < 1 || record.puntoVenta > MAX_POINT_OF_SALE) return 'punto-de-venta-fuera-de-rango';
  if (!VAT_BOOK_CURRENCIES.has(record.moneda ?? '')) return 'moneda-fuera-de-tabla';
  if (!fitsRate(currencyRate(record))) return 'cotizacion-fuera-de-rango';
  if (isExport && !record.receptorCuitPais) return 'sin-cuit-pais';
  // Un nombre que queda vacío en Latin-1 (solo emojis) tampoco es un nombre.
  if (!isUnidentified(record, isExport) && !toLatin1(record.receptorNombre ?? '').text.trim()) return 'sin-nombre';
  if (!amountsFit(record)) return 'importe-fuera-de-rango';
  if (!totalAddsUp(record)) return 'total-no-cuadra';

  return undefined;
}

/**
 * Lo que ARCA informa siempre en la cabecera y hace falta para escribir la línea: la moneda, la cotización si no es en
 * pesos y, en A y B, el tipo de documento. Si falta, `consultar --arca` lo completa, como el detalle.
 */
function isMissingHeader(record: StoredVoucherRecord, isExport: boolean): boolean {
  return (
    record.moneda === undefined ||
    (record.moneda !== ARCA_LOCAL_CURRENCY_CODE && record.cotizacion === undefined) ||
    (!isExport && record.receptorTipoDocumento === undefined)
  );
}

/** Con `PES`, siempre 1 (campo 18: `0001000000`), aunque no esté guardada. */
function currencyRate(record: StoredVoucherRecord): string {
  return record.moneda === ARCA_LOCAL_CURRENCY_CODE ? LOCAL_CURRENCY_RATE : (record.cotizacion ?? '');
}

/** Cada importe que se escribe entra en 13 enteros y 2 decimales (o 12, si es negativo). */
function amountsFit(record: StoredVoucherRecord): boolean {
  const amounts = [
    record.totalCentavos,
    record.noGravadoCentavos ?? 0,
    record.exentoCentavos ?? 0,
    ...aliquotRows(record).flatMap((row) => [row.baseCentavos, row.importeCentavos]),
  ];

  return amounts.every((centavos) => fits(() => amount(centavos)));
}

function fitsRate(cotizacion: string): boolean {
  return fits(() => rate(cotizacion));
}

/** Si el campo entra: `fixed-width` tira `RangeError` si no, y el ancho es una sola regla, la de ahí. */
function fits(write: () => string): boolean {
  try {
    write();

    return true;
  } catch (error) {
    if (error instanceof RangeError) {
      return false;
    }

    throw error;
  }
}

function isUnidentified(record: StoredVoucherRecord, isExport: boolean): boolean {
  return !isExport && record.receptorTipoDocumento === UNIDENTIFIED_DOCUMENT;
}

/**
 * Campo 9: "deberá ser igual a la suma de todos los importes que componen el comprobante". Se suma lo que se escribe:
 * el neto y el impuesto de las filas de alícuotas, el no gravado, el exento y los tributos.
 */
function totalAddsUp(record: StoredVoucherRecord): boolean {
  const parts = aliquotRows(record).reduce(
    (sum, row) => sum + row.baseCentavos + row.importeCentavos,
    (record.noGravadoCentavos ?? 0) + (record.exentoCentavos ?? 0) + (record.tributosCentavos ?? 0),
  );

  return parts === record.totalCentavos;
}

/**
 * Las filas del archivo de alícuotas, en el orden guardado. Sin filas (una A solo exenta o solo no gravada), una 0 % en
 * cero: el campo 19 pide 1 como mínimo (P6) [S: que el Portal acepte la fila en cero se confirma en la prueba]. La E,
 * una 0 % con el total como neto (P3) [S: la alternativa es el total en no gravado].
 */
function aliquotRows(record: StoredVoucherRecord): readonly AliquotRow[] {
  if (isExportVoucherType(record.tipo)) {
    return [{ alicuotaId: ZERO_RATE_ALIQUOT, baseCentavos: record.totalCentavos, importeCentavos: 0 }];
  }

  const rows = record.alicuotasIva ?? [];

  return rows.length > 0 ? rows : [{ alicuotaId: ZERO_RATE_ALIQUOT, baseCentavos: 0, importeCentavos: 0 }];
}

/**
 * Campo 20, solo si todas las alícuotas son 0 %: `X` en la E (exportación al exterior; la base no distingue la zona
 * franca, `Z` [S]), `E` con exento y `N` con no gravado (Especificaciones, campo 20, y Tablas del Sistema, códigos de
 * operación). `A` (no alcanzado) nunca: ARCLI no lo puede saber (P6). Si hay IVA gravado, o no hay ni exento ni no
 * gravado, en blanco ("en caso contrario se informará en blanco o cero").
 */
function operationCode(record: StoredVoucherRecord, rows: readonly AliquotRow[]): string {
  if (isExportVoucherType(record.tipo)) return 'X';
  if (rows.some((row) => row.alicuotaId !== ZERO_RATE_ALIQUOT)) return ' ';
  if ((record.exentoCentavos ?? 0) !== 0) return 'E';
  if ((record.noGravadoCentavos ?? 0) !== 0) return 'N';

  return ' ';
}

/**
 * Campo 8: con el documento 99, la leyenda; si no, el nombre guardado en Latin-1 y cortado a 30, con un aviso si se
 * escribió distinto (P15).
 */
function receiverName(record: StoredVoucherRecord): { readonly aviso?: VatBookNotice; readonly text: string } {
  if (isUnidentified(record, isExportVoucherType(record.tipo))) {
    return { text: FINAL_CONSUMER_NAME };
  }

  const original = record.receptorNombre ?? '';
  const latin1 = toLatin1(original);
  const text = latin1.text.slice(0, NAME_WIDTH);

  if (!latin1.replaced && text === latin1.text) {
    return { text };
  }

  return { aviso: { campo: 'nombre', escrito: text.trimEnd(), original }, text };
}

/** Campos 6 y 7: en la E, 80 con la CUIT del país; si no, el documento guardado (0 con el 99). */
function receiverDocument(record: StoredVoucherRecord): string {
  if (isExportVoucherType(record.tipo)) {
    return `${numeric(CUIT_DOCUMENT, 2)}${numeric(record.receptorCuitPais ?? '', 20)}`;
  }

  return `${numeric(record.receptorTipoDocumento ?? '', 2)}${numeric(record.receptorNumeroDocumento ?? '0', 20)}`;
}

/** Tipo, punto de venta y número: el comienzo de las dos líneas. */
function voucherKey(record: StoredVoucherRecord): string {
  return `${numeric(record.tipo, 3)}${numeric(record.puntoVenta, 5)}${numeric(record.numero, 20)}`;
}

/** LIBRO_IVA_DIGITAL_VENTAS_CBTE: 266 posiciones. */
function voucherLine(record: StoredVoucherRecord, rows: readonly AliquotRow[], name: string): string {
  const zero = amount(0);

  return [
    numeric(isoDateToArcaDate(record.fecha), 8), // 1 fecha
    voucherKey(record), // 2 tipo, 3 punto de venta, 4 número
    numeric(record.numero, 20), // 5 número hasta: "en el resto de los casos … el dato registrado en el campo 4"
    receiverDocument(record), // 6 código y 7 número de documento
    alpha(name, NAME_WIDTH), // 8 nombre
    amount(record.totalCentavos), // 9 total
    amount(record.noGravadoCentavos ?? 0), // 10 no integran el neto gravado
    zero, // 11 percepción a no categorizados (P9)
    amount(record.exentoCentavos ?? 0), // 12 exentas
    zero, // 13 percepciones nacionales (P9)
    zero, // 14 percepciones de ingresos brutos (P9)
    zero, // 15 percepciones municipales (P9)
    zero, // 16 impuestos internos (P9)
    alpha(record.moneda ?? '', 3), // 17 moneda
    rate(currencyRate(record)), // 18 tipo de cambio
    numeric(rows.length, 1), // 19 cantidad de alícuotas
    operationCode(record, rows), // 20 código de operación
    zero, // 21 otros tributos (P9)
    NO_DUE_DATE, // 22 vencimiento o pago (P10)
  ].join('');
}

/** LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS: 62 posiciones, con el IVA guardado (el que autorizó ARCA, sin recalcular). */
function aliquotLine(record: StoredVoucherRecord, row: AliquotRow): string {
  return [
    voucherKey(record), // 1 tipo, 2 punto de venta, 3 número
    amount(row.baseCentavos), // 4 neto gravado
    numeric(row.alicuotaId, 4), // 5 alícuota
    amount(row.importeCentavos), // 6 impuesto liquidado
  ].join('');
}
