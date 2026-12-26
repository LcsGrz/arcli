import { isoDateToArcaDate, isValidArcaDate } from '../../lib/dates/arca-date';
import { alpha, amount, latin1Lines, numeric, rate, toLatin1 } from '../../lib/text/fixed-width';
import { documentTypeCode, ivaRateFromId } from '../catalog/arca-codes';
import { ARCA_CURRENCIES, ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { isExportVoucherType } from '../catalog/voucher-types';
import type { StoredVoucherRecord, VoucherNumber } from '../vouchers/voucher-record-store';

import { isVatBookVoucherType, lacksFullDetail } from './vat-book.voucher-types';

/*
 * Un comprobante guardado a las líneas de LIBRO_IVA_DIGITAL_VENTAS_CBTE (266) y LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS (62),
 * campo por campo como el diseño de registro (Anexo I) y las Especificaciones del Libro IVA Digital. El detalle, con la
 * fuente de cada valor, está en __tests__/fixtures/LIBRO_IVA_DIGITAL_VENTAS.md. Los importes van en la moneda original
 * del comprobante y en positivo, también en las notas (Especificaciones, consideraciones generales 1). Lo que no se
 * puede escribir como pide la fuente no se corrige: se dice con un motivo, y la línea nunca tira.
 */

/** Por qué un comprobante no entra en el archivo. Se lista con su tipo, punto de venta y número. */
export type VatBookUnrepresentableReason =
  /** Una alícuota que no está en la tabla de alícuotas del Libro (Tablas del Sistema; los mismos ids de WSFE). */
  | 'alicuota-fuera-de-tabla'
  /** La misma alícuota en dos filas: el archivo de alícuotas lleva una por alícuota (campos 4 a 6). */
  | 'alicuota-repetida'
  /** Con tributos: todavía no se sabe a cuál de los campos 11, 13 a 16 y 21 va cada uno, sin una fuente. */
  | 'con-tributos'
  /** Una cotización de 10000 o más no entra en 4 enteros (campo 18). */
  | 'cotizacion-fuera-de-rango'
  /** Un tipo de documento del que no se confirmó el código en la tabla del Libro (campo 6). */
  | 'documento-fuera-de-tabla'
  /** Un número de documento que no es de 1 a 20 dígitos, o en cero sin ser el 99 (campo 7). */
  | 'documento-invalido'
  /** Una fecha que no existe (campo 1). */
  | 'fecha-invalida'
  /** Un importe de más de 13 enteros (campos de 15 posiciones). */
  | 'importe-fuera-de-rango'
  /** Un importe negativo: la fuente los pide en positivo (consideraciones generales 1). */
  | 'importe-negativo'
  /** Una moneda que no está en la tabla del Libro (`RUB`, `NZD`). */
  | 'moneda-fuera-de-tabla'
  /** Un número de comprobante que no es un entero positivo (campo 4). */
  | 'numero-invalido'
  /** Punto de venta de 9998 o más (la especificación pide menor a 09998). */
  | 'punto-de-venta-fuera-de-rango'
  /** E sin `receptorCuitPais` (campo 7 con código 80). */
  | 'sin-cuit-pais'
  /** Le falta la moneda, la cotización (fuera de `PES`) o el tipo de documento, que ARCA siempre informa. */
  | 'sin-dato-de-cabecera'
  /** `lacksFullDetail`: las alícuotas pueden no estar todas. */
  | 'sin-detalle'
  /** Solo alícuotas del 0 % sin un código de operación que se pueda elegir con la fuente (campo 20). */
  | 'sin-codigo-de-operacion'
  /** Sin `receptorNombre` y con un documento distinto de 99 (el caso de uso lo completa de clientes.db antes). */
  | 'sin-nombre'
  /** C, FCE C y lo que no es de ventas A, B o E. */
  | 'tipo-no-incluido'
  /** El total no es la suma de neto de las alícuotas, IVA, no gravado, exento y tributos (campo 9). */
  | 'total-no-cuadra';

/** Un texto que se escribió distinto de como está guardado: un carácter fuera de Latin-1, o cortado a 30. */
interface VatBookNotice {
  readonly campo: 'nombre';
  /** Como quedó escrito, sin espacios al final: el presentador lo muestra tal cual. */
  readonly escrito: string;
  readonly original: string;
}

/**
 * Las líneas de un comprobante, sin el CRLF: una de 266 caracteres y una de 62 por alícuota, en Latin-1.
 *
 * @internal Lo leen los tests.
 */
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

/**
 * La leyenda del campo 8 para el consumidor final sin identificar, en mayúsculas (Especificaciones, campo 8). [S] Se
 * escribe con todo documento 99, aunque tenga un nombre guardado: la fuente no dice qué hacer con un 99 con nombre.
 */
const FINAL_CONSUMER_NAME = 'CONSUMIDOR FINAL';

const NAME_WIDTH = 30;
const DOCUMENT_WIDTH = 20;

/** El código de la alícuota 0 % (Tablas del Sistema, alícuotas; el mismo de WSFE). */
const ZERO_RATE_ALIQUOT = 3;

/** El tipo de cambio de los pesos, también obligatorio (campo 18: `0001000000`). */
const LOCAL_CURRENCY_RATE = '1';

/** Campo 22: obligatorio solo para los tipos 017 y 018 (servicios públicos), que ARCLI no emite. */
const NO_DUE_DATE = '00000000';

/**
 * Las monedas de ARCA que no están en la tabla de monedas del Libro (Tablas del Sistema). Las demás de
 * `ARCA_CURRENCIES` están, con el mismo código: los numéricos de WSFE con sus tres dígitos (`060`) [S: la tabla del
 * Libro los muestra sin el cero, `60`; se supone la misma tabla].
 */
const NOT_IN_VAT_BOOK_CURRENCIES = new Set(['NZD', 'RUB']);

const VAT_BOOK_CURRENCIES = new Set(
  ARCA_CURRENCIES.map(({ arca }) => arca).filter((code) => !NOT_IN_VAT_BOOK_CURRENCIES.has(code)),
);

/**
 * Un comprobante a sus líneas, o el motivo por el que no entra. Pura: no lee nada y no tira.
 *
 * @internal Exportado para los tests; el comando usa `vatBookFiles`.
 */
export function vatBookRecord(record: StoredVoucherRecord): VatBookLines | VatBookUnrepresentable {
  const motivo = unrepresentableReason(record);

  if (motivo) {
    return { kind: 'unrepresentable', motivo };
  }

  const rows = aliquotRows(record);
  const name = receiverName(record);

  return {
    alicuotas: rows.map((row) => aliquotLine(record, row)),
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

/**
 * El primer motivo por el que no entra; `undefined` si entra. Después de estos controles, ningún campo de
 * `fixed-width` puede tirar.
 */
function unrepresentableReason(record: StoredVoucherRecord): VatBookUnrepresentableReason | undefined {
  const isExport = isExportVoucherType(record.tipo);

  if (!isVatBookVoucherType(record.tipo)) return 'tipo-no-incluido';
  if (lacksFullDetail(record)) return 'sin-detalle';
  if (isMissingHeader(record, isExport)) return 'sin-dato-de-cabecera';
  if (!isValidIsoDate(record.fecha)) return 'fecha-invalida';
  if ((record.tributos?.length ?? 0) > 0 || (record.tributosCentavos ?? 0) !== 0) return 'con-tributos';
  if (!Number.isSafeInteger(record.puntoVenta) || record.puntoVenta < 1 || record.puntoVenta > MAX_POINT_OF_SALE) {
    return 'punto-de-venta-fuera-de-rango';
  }
  if (!Number.isSafeInteger(record.numero) || record.numero < 1) return 'numero-invalido';
  if (!VAT_BOOK_CURRENCIES.has(record.moneda ?? '')) return 'moneda-fuera-de-tabla';
  if (!fits(() => rate(currencyRate(record)))) return 'cotizacion-fuera-de-rango';

  const documentReason = isExport ? exportDocumentReason(record) : documentReasonOf(record);

  if (documentReason) return documentReason;
  // Un nombre que queda vacío en Latin-1 (solo emojis) tampoco es un nombre.
  if (!isUnidentified(record, isExport) && !toLatin1(record.receptorNombre ?? '').text.trim()) return 'sin-nombre';

  return amountsReason(record);
}

/** Las alícuotas y los importes: la tabla, los negativos, el ancho, el código de operación y la suma. */
function amountsReason(record: StoredVoucherRecord): VatBookUnrepresentableReason | undefined {
  const rows = aliquotRows(record);
  const ids = rows.map((row) => row.alicuotaId);
  const amounts = [
    record.totalCentavos,
    record.noGravadoCentavos ?? 0,
    record.exentoCentavos ?? 0,
    ...rows.flatMap((row) => [row.baseCentavos, row.importeCentavos]),
  ];

  if (ids.some((id) => ivaRateFromId(id) === undefined)) return 'alicuota-fuera-de-tabla';
  if (new Set(ids).size !== ids.length) return 'alicuota-repetida';
  if (amounts.some((centavos) => centavos < 0)) return 'importe-negativo';
  if (!amounts.every((centavos) => fits(() => amount(centavos)))) return 'importe-fuera-de-rango';
  if (operationCode(record, rows) === undefined) return 'sin-codigo-de-operacion';
  if (!totalAddsUp(record, rows)) return 'total-no-cuadra';

  return undefined;
}

/**
 * Lo que ARCA informa siempre en la cabecera y hace falta para escribir la línea: la moneda, la cotización si no es en
 * pesos y, en A y B, el tipo de documento. Si falta, `consultar --arca` lo completa.
 */
function isMissingHeader(record: StoredVoucherRecord, isExport: boolean): boolean {
  return (
    record.moneda === undefined ||
    (record.moneda !== ARCA_LOCAL_CURRENCY_CODE && record.cotizacion === undefined) ||
    (!isExport && record.receptorTipoDocumento === undefined)
  );
}

function isValidIsoDate(fecha: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(fecha) && isValidArcaDate(isoDateToArcaDate(fecha));
}

/** En la E, el campo 7 es la CUIT del país (Especificaciones, campo 7: "código 80 y … tabla CUIT PAIS"). */
function exportDocumentReason(record: StoredVoucherRecord): VatBookUnrepresentableReason | undefined {
  if (!record.receptorCuitPais) return 'sin-cuit-pais';

  return isDocumentNumber(record.receptorCuitPais) ? undefined : 'documento-invalido';
}

const BOOK_DOCUMENT_TYPES: ReadonlySet<number> = new Set(
  (['cuit', 'cuil', 'dni', 'pasaporte', 'consumidor-final'] as const).map(documentTypeCode),
);

/**
 * Campos 6 y 7 de A y B. Los códigos 80, 86, 94, 96 y 99 son los mismos en WSFE y en la tabla de documentos del Libro
 * (Tablas del Sistema, "2. Tipo de Documento"); los demás no se probaron, así que no se escriben. Con el 99, el número
 * puede ser cero ("podrá ser cero en el supuesto de que el campo 6 sea igual a 99"); con los demás, no.
 */
function documentReasonOf(record: StoredVoucherRecord): VatBookUnrepresentableReason | undefined {
  const tipoDocumento = record.receptorTipoDocumento ?? 0;

  if (!BOOK_DOCUMENT_TYPES.has(tipoDocumento)) return 'documento-fuera-de-tabla';

  if (tipoDocumento === UNIDENTIFIED_DOCUMENT) {
    return isDocumentNumber(record.receptorNumeroDocumento ?? '0') ? undefined : 'documento-invalido';
  }

  const numero = record.receptorNumeroDocumento ?? '';

  return isDocumentNumber(numero) && /[1-9]/.test(numero) ? undefined : 'documento-invalido';
}

function isDocumentNumber(value: string): boolean {
  return /^\d+$/.test(value) && value.length <= DOCUMENT_WIDTH;
}

/** Con `PES`, siempre 1 (campo 18: `0001000000`), aunque no esté guardada. */
function currencyRate(record: StoredVoucherRecord): string {
  return record.moneda === ARCA_LOCAL_CURRENCY_CODE ? LOCAL_CURRENCY_RATE : (record.cotizacion ?? '');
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
 * Los importes como quedan en el archivo, en centavos de la moneda del comprobante: el neto y el IVA son los de las
 * filas de alícuotas (en la E, el total como neto al 0 %), así los totales que muestra ARCLI cierran como en el Portal.
 * Solo para un comprobante que entra (después de `vatBookRecord`).
 */
export function vatBookAmounts(record: StoredVoucherRecord): {
  readonly exento: number;
  readonly iva: number;
  readonly neto: number;
  readonly noGravado: number;
  readonly total: number;
} {
  const rows = aliquotRows(record);

  return {
    exento: record.exentoCentavos ?? 0,
    iva: rows.reduce((sum, row) => sum + row.importeCentavos, 0),
    neto: rows.reduce((sum, row) => sum + row.baseCentavos, 0),
    noGravado: record.noGravadoCentavos ?? 0,
    total: record.totalCentavos,
  };
}

/**
 * Campo 9: "deberá ser igual a la suma de todos los importes que componen el comprobante". Se suma lo que se escribe:
 * el neto y el impuesto de las filas de alícuotas, el no gravado y el exento. Uno con tributos no llega acá
 * (`con-tributos`).
 */
function totalAddsUp(record: StoredVoucherRecord, rows: readonly AliquotRow[]): boolean {
  const parts = rows.reduce(
    (sum, row) => sum + row.baseCentavos + row.importeCentavos,
    (record.noGravadoCentavos ?? 0) + (record.exentoCentavos ?? 0),
  );

  return parts === record.totalCentavos;
}

/**
 * Las filas del archivo de alícuotas, en el orden guardado. Sin filas (una A solo exenta o solo no gravada), una 0 % en
 * cero, porque el campo 19 pide 1 como mínimo [S: que el Portal acepte la fila en cero]. La E, una 0 % con el total como
 * neto [S: la alternativa es el total en no gravado; la fuente no lo dice].
 */
function aliquotRows(record: StoredVoucherRecord): readonly AliquotRow[] {
  if (isExportVoucherType(record.tipo)) {
    return [{ alicuotaId: ZERO_RATE_ALIQUOT, baseCentavos: record.totalCentavos, importeCentavos: 0 }];
  }

  const rows = record.alicuotasIva ?? [];

  return rows.length > 0 ? rows : [{ alicuotaId: ZERO_RATE_ALIQUOT, baseCentavos: 0, importeCentavos: 0 }];
}

/**
 * Campo 20: con IVA gravado, en blanco ("en caso contrario se informará en blanco o cero"). Si todas las alícuotas son
 * 0 %, la fuente pide el código (Especificaciones, campo 20; Tablas del Sistema, códigos de operación): `X` en la E
 * (exportación al exterior; [S] la base no distingue la zona franca, `Z`), `E` con exento y `N` con no gravado. `A`
 * (no alcanzado) nunca: ARCLI no lo puede saber. Una fila del 0 % con neto, o un comprobante sin nada, no tiene un
 * código que se pueda elegir con la fuente: `undefined`, y no se escribe.
 */
function operationCode(record: StoredVoucherRecord, rows: readonly AliquotRow[]): string | undefined {
  if (isExportVoucherType(record.tipo)) return 'X';
  if (rows.some((row) => row.alicuotaId !== ZERO_RATE_ALIQUOT)) return ' ';
  if (rows.some((row) => row.baseCentavos !== 0)) return undefined;
  if ((record.exentoCentavos ?? 0) !== 0) return 'E';
  if ((record.noGravadoCentavos ?? 0) !== 0) return 'N';

  return undefined;
}

/**
 * Campo 8: con el documento 99, la leyenda; si no, el nombre guardado en Latin-1 y cortado a 30, con un aviso si se
 * escribió distinto (la fuente acepta ISO 8859-1 y Windows-1252).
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
    return `${numeric(CUIT_DOCUMENT, 2)}${numeric(record.receptorCuitPais ?? '', DOCUMENT_WIDTH)}`;
  }

  return `${numeric(record.receptorTipoDocumento ?? '', 2)}${numeric(record.receptorNumeroDocumento ?? '0', DOCUMENT_WIDTH)}`;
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
    zero, // 11 percepción a no categorizados: sin tributos
    amount(record.exentoCentavos ?? 0), // 12 exentas
    zero, // 13 percepciones nacionales: sin tributos
    zero, // 14 percepciones de ingresos brutos: sin tributos
    zero, // 15 percepciones municipales: sin tributos
    zero, // 16 impuestos internos: sin tributos
    alpha(record.moneda ?? '', 3), // 17 moneda
    rate(currencyRate(record)), // 18 tipo de cambio
    numeric(rows.length, 1), // 19 cantidad de alícuotas
    operationCode(record, rows) ?? ' ', // 20 código de operación (ya controlado)
    zero, // 21 otros tributos: sin tributos
    NO_DUE_DATE, // 22 vencimiento o pago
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
