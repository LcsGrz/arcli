import { z } from 'zod';

import { InputValidationError } from '../../lib/errors/app-error';
import { defined } from '../../lib/objects/defined';
import { type CsvRow, readCsv } from '../../lib/text/csv';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { ivaRateId } from '../billing/arca-codes';

import { toCents, toSixDecimals } from './voucher-record.values';
import type { VoucherNumber, VoucherRecord } from './voucher-record-store';
import { isExportVoucherType, voucherKindOfType } from './voucher-types';

/*
 * El CSV de emitidos de "Mis Comprobantes" de ARCA, pasado a comprobantes para guardar. Sin base ni ARCA: lo que depende
 * de lo guardado está en voucher-import.plan.ts y de quién es el archivo, en voucher-import.owner.ts.
 */

/** Por qué una fila no se importa. Es el `motivo` del `--json`: contrato. */
export type ImportProblem =
  'cae-en-otro-numero' | 'ilegible' | 'moneda-extranjera' | 'otro-cae' | 'rango' | 'tipo-desconocido';

/** Un comprobante del archivo. `linea` es la del archivo: 1 es el encabezado. */
export interface ImportableRow {
  readonly kind: 'comprobante';
  readonly linea: number;
  readonly record: VoucherRecord;
}

export interface NotImportedRow {
  readonly kind: 'no-importable';
  readonly linea: number;
  readonly motivo: ImportProblem;
  /** Sin él, la fila no se pudo leer. */
  readonly voucher?: Pick<VoucherRecord, 'cae'> & VoucherNumber;
}

type ImportedRow = ImportableRow | NotImportedRow;

/** Las alícuotas del archivo, como las nombra, con la tasa de ARCLI. La de 0 % no trae el IVA: es 0. */
const ALIQUOTS = [
  ['0%', '0'],
  ['2,5%', '2.5'],
  ['5%', '5'],
  ['10,5%', '10.5'],
  ['21%', '21'],
  ['27%', '27'],
] as const;

type AliquotName = (typeof ALIQUOTS)[number][0];

const integer = (min: number, max: number) =>
  z.string().regex(/^\d+$/).transform(Number).pipe(z.number().min(min).max(max));
const decimal = (pattern: RegExp) =>
  z
    .string()
    .regex(pattern)
    .transform((value) => Number(value.replace(',', '.')));
/** `1692,10`: coma decimal, sin separador de miles y a lo sumo dos decimales. */
const cents = decimal(/^\d+(?:,\d{1,2})?$/)
  .transform(toCents)
  .pipe(z.number().max(Number.MAX_SAFE_INTEGER));

/** Una celda vacía, o una columna que no está, es "no se sabe". */
const optional = <T extends z.ZodType>(schema: T) =>
  z
    .literal('')
    .transform(() => undefined)
    .or(schema)
    .optional();

const requiredCells = z.object({
  'Cód. Autorización': z.string().regex(/^\d{14}$/),
  'Fecha de Emisión': z.iso.date(),
  'Imp. Total': cents,
  Moneda: z.string().min(1),
  'Número Desde': integer(1, 99_999_999),
  'Número Hasta': integer(1, 99_999_999),
  'Punto de Venta': integer(1, 99_999),
  'Tipo de Comprobante': integer(1, 999),
});

const REQUIRED_COLUMNS = Object.keys(requiredCells.shape);

const aliquotCells = Object.fromEntries(
  ALIQUOTS.flatMap(([name]) => [
    [`IVA ${name}`, optional(cents)],
    [`Imp. Neto Gravado IVA ${name}`, optional(cents)],
  ]),
) as Record<`Imp. Neto Gravado IVA ${AliquotName}` | `IVA ${AliquotName}`, ReturnType<typeof optional<typeof cents>>>;

const cellsSchema = requiredCells.extend({
  ...aliquotCells,
  'Denominación Receptor': optional(z.string()),
  'Imp. Neto Gravado Total': optional(cents),
  'Imp. Neto No Gravado': optional(cents),
  'Imp. Op. Exentas': optional(cents),
  'Nro. Doc. Receptor': optional(z.string().regex(/^\d+$/)),
  'Otros Tributos': optional(cents),
  'Tipo Cambio': optional(decimal(/^\d+(?:,\d+)?$/)),
  'Tipo Doc. Receptor': optional(integer(0, 999)),
  'Total IVA': optional(cents),
});

type Cells = z.output<typeof cellsSchema>;

/**
 * El IVA por alícuota. Una vacía, o con todo en 0, no es una alícuota del comprobante. Con una a medias (el neto sin su
 * IVA) no se guarda ninguna: faltaría un dato y no se vería.
 */
function aliquotsOf(cells: Cells): VoucherRecord['alicuotasIva'] {
  const read = ALIQUOTS.map(([name, rate]) => ({
    alicuotaId: ivaRateId(rate),
    baseCentavos: cells[`Imp. Neto Gravado IVA ${name}`],
    importeCentavos: name === '0%' ? 0 : cells[`IVA ${name}`],
  })).filter(({ baseCentavos, importeCentavos }) => baseCentavos || importeCentavos);
  const whole = read.flatMap(({ alicuotaId, baseCentavos, importeCentavos }) =>
    baseCentavos === undefined || importeCentavos === undefined ? [] : [{ alicuotaId, baseCentavos, importeCentavos }],
  );

  return whole.length > 0 && whole.length === read.length ? whole : undefined;
}

/**
 * Los importes, menos los que el archivo trae en 0 porque no los informa. Con el neto y el IVA en 0 y un total que no es
 * 0: en una A valen si la suma da el total (toda exenta); en las demás el neto y el IVA nunca, y lo exento, lo no gravado
 * y los tributos solo si la suma da.
 */
function amountsOf(cells: Cells) {
  const total = cells['Imp. Total'];
  const base = { ivaCentavos: cells['Total IVA'], netoCentavos: cells['Imp. Neto Gravado Total'] };
  const others = {
    exentoCentavos: cells['Imp. Op. Exentas'],
    noGravadoCentavos: cells['Imp. Neto No Gravado'],
    tributosCentavos: cells['Otros Tributos'],
  };

  if (base.ivaCentavos || base.netoCentavos || total === 0) {
    return { ...base, ...others, alicuotasIva: aliquotsOf(cells) };
  }

  if (Object.values(others).reduce<number>((sum, value) => sum + (value ?? 0), 0) !== total) {
    return {};
  }

  return voucherKindOfType(cells['Tipo de Comprobante'])?.letter === 'a' ? { ...base, ...others } : others;
}

/** Con qué no se importa una fila que se pudo leer. */
function problemOf(cells: Cells): ImportProblem | undefined {
  if (!voucherKindOfType(cells['Tipo de Comprobante'])) {
    return 'tipo-desconocido';
  }

  if (cells['Número Hasta'] !== cells['Número Desde']) {
    return 'rango';
  }

  // ARCA avisa que exporta los montos en pesos, y la base los guarda en la moneda del comprobante.
  return cells.Moneda === '$' ? undefined : 'moneda-extranjera';
}

function readRow({ cells: written, line: linea }: CsvRow, columns: readonly string[]): ImportedRow {
  const parsed =
    written.length === columns.length
      ? cellsSchema.safeParse(Object.fromEntries(columns.map((column, index) => [column, written[index]?.trim()])))
      : undefined;

  if (!parsed?.success) {
    return { kind: 'no-importable', linea, motivo: 'ilegible' };
  }

  const { data } = parsed;
  const tipo = data['Tipo de Comprobante'];
  const voucher = {
    cae: data['Cód. Autorización'],
    numero: data['Número Desde'],
    puntoVenta: data['Punto de Venta'],
    tipo,
  };
  const motivo = problemOf(data);

  if (motivo) {
    return { kind: 'no-importable', linea, motivo, voucher };
  }

  const rate = data['Tipo Cambio'];

  return {
    kind: 'comprobante',
    linea,
    record: defined<VoucherRecord>({
      ...voucher,
      ...amountsOf(data),
      cotizacion: rate === undefined ? undefined : toSixDecimals(rate),
      fecha: data['Fecha de Emisión'],
      fuente: 'importado',
      moneda: 'PES',
      receptorNombre: data['Denominación Receptor'],
      receptorNumeroDocumento: data['Nro. Doc. Receptor'],
      receptorTipoDocumento: data['Tipo Doc. Receptor'],
      servicio: isExportVoucherType(tipo) ? 'wsfex' : 'wsfe',
      totalCentavos: data['Imp. Total'],
    }),
  };
}

const DOWNLOAD_ISSUED =
  'En Mis Comprobantes de ARCA entrá a Emitidos, bajá el CSV e importalo como viene, sin guardarlo desde Excel.';

/** Un archivo que no es el de emitidos, o al que le falta una columna, es un `InputValidationError`. */
export function readIssuedVouchers(text: string): readonly ImportedRow[] {
  const [header, ...rows] = readCsv(text);

  if (!header) {
    throw new InputValidationError('El archivo está vacío.', undefined, DOWNLOAD_ISSUED);
  }

  const columns = header.cells.map((cell) => cell.trim());

  if (columns.includes('Denominación Emisor')) {
    throw new InputValidationError(
      'Es el archivo de comprobantes recibidos: solo se importan los emitidos.',
      undefined,
      DOWNLOAD_ISSUED,
    );
  }

  const missing = REQUIRED_COLUMNS.filter((column) => !columns.includes(column));

  if (missing.length > 0) {
    throw new InputValidationError(
      `No es el CSV de comprobantes emitidos de ARCA: ${missing.length === 1 ? 'falta la columna' : 'faltan las columnas'} ${joinWithAnd(missing.map((column) => `"${column}"`))}.`,
      undefined,
      DOWNLOAD_ISSUED,
    );
  }

  return rows.map((row) => readRow(row, columns));
}

/** El contenido del archivo. Un ZIP y un Excel empiezan con los mismos bytes. */
export function readIssuedVouchersFile(content: Uint8Array): readonly ImportedRow[] {
  const text = new TextDecoder().decode(content);

  if (text.startsWith('PK\u0003\u0004')) {
    throw new InputValidationError(
      'Es un ZIP o un Excel, y se importa el CSV.',
      undefined,
      'Si es el ZIP que baja ARCA, descomprimilo e importá el CSV que trae adentro. Si es un Excel, bajá de nuevo desde ARCA eligiendo CSV.',
    );
  }

  return readIssuedVouchers(text);
}
