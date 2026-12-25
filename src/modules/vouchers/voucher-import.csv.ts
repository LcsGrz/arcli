import { z } from 'zod';

import { InputValidationError } from '../../lib/errors/app-error';
import { type CsvRow, readCsv } from '../../lib/text/csv';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { upperFirst } from '../../lib/text/title-case';
import { ivaRateId } from '../catalog/arca-codes';
import { isExportVoucherType, voucherKindOfType } from '../catalog/voucher-types';

import type { ForeignVoucher } from './voucher-import.plan';
import { toCents, toSixDecimals } from './voucher-record.values';
import type { VoucherRecord } from './voucher-record-store';

/*
 * Lo que tienen en común los dos CSV de "Mis Comprobantes" de ARCA, el de emitidos y el de recibidos: el encabezado, las
 * celdas, los importes y con qué no se importa una fila. Lo propio de cada uno, en voucher-import.ts y
 * received-import.ts.
 */

/** Por qué una fila no se importa. Es el `motivo` del `--json`: contrato. */
export type ImportProblem =
  | 'cae-en-otro-numero'
  | 'codigo-repetido'
  | 'ilegible'
  | 'moneda-extranjera'
  | 'otro-cae'
  | 'rango'
  | 'tipo-desconocido';

/** Un comprobante del archivo. `linea` es la del archivo: 1 es el encabezado. */
export interface ImportableRow<R = VoucherRecord> {
  readonly kind: 'comprobante';
  readonly linea: number;
  readonly record: R;
}

export interface NotImportedRow {
  readonly kind: 'no-importable';
  readonly linea: number;
  readonly motivo: ImportProblem;
  /** Sin él, la fila no se pudo leer. */
  readonly voucher?: ForeignVoucher;
}

export type ImportedRow<R = VoucherRecord> = ImportableRow<R> | NotImportedRow;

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

export const integer = (min: number, max: number) =>
  z.string().regex(/^\d+$/).transform(Number).pipe(z.number().min(min).max(max));
const decimal = (pattern: RegExp) =>
  z
    .string()
    .regex(pattern)
    .transform((value) => Number(value.replace(',', '.')))
    // Uno más grande no entra exacto en la base, ya en centavos.
    .pipe(z.number().max(Number.MAX_SAFE_INTEGER / 100));
/** `1692,10`: coma decimal, sin separador de miles y a lo sumo dos decimales. */
const cents = decimal(/^\d+(?:,\d{1,2})?$/).transform(toCents);

/** Una celda vacía, o una columna que no está, es "no se sabe". */
export const optional = <T extends z.ZodType>(schema: T) =>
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

const detailCells = z.object({
  ...aliquotCells,
  'Imp. Neto Gravado Total': optional(cents),
  'Imp. Neto No Gravado': optional(cents),
  'Imp. Op. Exentas': optional(cents),
  'Otros Tributos': optional(cents),
  'Tipo Cambio': optional(decimal(/^\d+(?:,\d+)?$/)),
  'Total IVA': optional(cents),
});

type RequiredCells = z.output<typeof requiredCells>;
type DetailCells = z.output<typeof detailCells>;

/**
 * El IVA por alícuota. Una vacía, o con todo en 0, no es una alícuota del comprobante. Con una a medias (el neto sin su
 * IVA) no se guarda ninguna: faltaría un dato y no se vería.
 */
function aliquotsOf(cells: DetailCells): VoucherRecord['alicuotasIva'] {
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
 * Los importes, solo si suman el total: si no, falta alguno y no se sabe cuál. En una B o C, el neto y el IVA los dos en
 * 0 no son un dato: el archivo no los informa. De una E, ninguno: su total no se discrimina, y uno guardado se sumaría
 * otra vez en el Libro IVA.
 */
function amountsOf(cells: DetailCells & RequiredCells) {
  if (isExportVoucherType(cells['Tipo de Comprobante'])) {
    return {};
  }

  const base = { ivaCentavos: cells['Total IVA'], netoCentavos: cells['Imp. Neto Gravado Total'] };
  const others = {
    exentoCentavos: cells['Imp. Op. Exentas'],
    noGravadoCentavos: cells['Imp. Neto No Gravado'],
    tributosCentavos: cells['Otros Tributos'],
  };
  const total = cells['Imp. Total'];
  const sum = Object.values({ ...base, ...others }).reduce<number>((partial, value) => partial + (value ?? 0), 0);

  if (sum !== total) {
    return {};
  }

  const informed =
    base.ivaCentavos ||
    base.netoCentavos ||
    total === 0 ||
    voucherKindOfType(cells['Tipo de Comprobante'])?.letter === 'a';

  return informed ? { ...base, ...others, alicuotasIva: aliquotsOf(cells) } : others;
}

/** Lo que se leyó de una fila que se puede importar, igual en los dos archivos. */
interface ReadVoucher {
  readonly amounts: ReturnType<typeof amountsOf>;
  readonly cotizacion?: string;
  /** Como la escribe ARCA: `$` son pesos. */
  readonly moneda: string;
  readonly totalCentavos: number;
  readonly voucher: ForeignVoucher;
}

type RawCells = Readonly<Record<string, string | undefined>>;

/** Lo propio de cada archivo. */
interface RowReader<R> {
  /** Si un tipo se puede importar en ese archivo. */
  readonly knowsType: (tipo: number) => boolean;
  /** Con qué no se importa, además de lo común. */
  readonly problemOf?: (moneda: string) => ImportProblem | undefined;
  /** `undefined`: le falta algo sin lo que no se puede guardar. */
  readonly recordOf: (read: ReadVoucher, cells: RawCells) => R | undefined;
}

function commonProblemOf(cells: RequiredCells, knowsType: (tipo: number) => boolean): ImportProblem | undefined {
  if (!knowsType(cells['Tipo de Comprobante'])) {
    return 'tipo-desconocido';
  }

  return cells['Número Hasta'] === cells['Número Desde'] ? undefined : 'rango';
}

const cellsOf = ({ cells }: CsvRow, columns: readonly string[]): RawCells =>
  Object.fromEntries(columns.map((column, index) => [column, cells[index]?.trim()]));

export function readRow<R>(row: CsvRow, columns: readonly string[], reader: RowReader<R>): ImportedRow<R> {
  const { line: linea } = row;
  const cells = cellsOf(row, columns);
  const required = row.cells.length === columns.length ? requiredCells.safeParse(cells) : undefined;

  if (!required?.success) {
    return { kind: 'no-importable', linea, motivo: 'ilegible' };
  }

  const { Moneda: moneda } = required.data;
  const voucher = {
    cae: required.data['Cód. Autorización'],
    fecha: required.data['Fecha de Emisión'],
    numero: required.data['Número Desde'],
    puntoVenta: required.data['Punto de Venta'],
    tipo: required.data['Tipo de Comprobante'],
  };
  // Antes que el resto de la fila: el motivo no puede depender de un dato opcional.
  const motivo = commonProblemOf(required.data, reader.knowsType) ?? reader.problemOf?.(moneda);

  if (motivo) {
    return { kind: 'no-importable', linea, motivo, voucher };
  }

  const detail = detailCells.safeParse(cells);
  const rate = detail.data?.['Tipo Cambio'];
  const record =
    detail.data &&
    reader.recordOf(
      {
        amounts: amountsOf({ ...required.data, ...detail.data }),
        cotizacion: rate === undefined ? undefined : toSixDecimals(rate),
        moneda,
        totalCentavos: required.data['Imp. Total'],
        voucher,
      },
      cells,
    );

  return record ? { kind: 'comprobante', linea, record } : { kind: 'no-importable', linea, motivo: 'ilegible' };
}

/** Cuál de los dos archivos es. Es el `archivo` del `--json`: contrato. */
export type ImportedFileKind = 'emitidos' | 'recibidos';

const downloadAdvice = (archivo: ImportedFileKind) =>
  `En Mis Comprobantes de ARCA entrá a ${upperFirst(archivo)}, bajá el CSV e importalo como viene, sin guardarlo desde Excel.`;

export interface ReadTable {
  readonly columns: readonly string[];
  readonly rows: readonly CsvRow[];
}

export function readTable(text: string): ReadTable {
  const [header, ...rows] = readCsv(text);

  if (!header) {
    throw new InputValidationError('El archivo está vacío.', undefined, downloadAdvice('emitidos'));
  }

  return { columns: header.cells.map((cell) => cell.trim()), rows };
}

/** Un archivo sin una de las columnas de `archivo` es un `InputValidationError`. `own`, las que tiene solo ese. */
export function requireColumns(
  columns: readonly string[],
  archivo: ImportedFileKind,
  own: readonly string[] = [],
): void {
  const missing = [...REQUIRED_COLUMNS, ...own].filter((column) => !columns.includes(column));

  if (missing.length > 0) {
    throw new InputValidationError(
      `No es el CSV de comprobantes ${archivo} de ARCA: ${missing.length === 1 ? 'falta la columna' : 'faltan las columnas'} ${joinWithAnd(missing.map((column) => `"${column}"`))}.`,
      undefined,
      downloadAdvice(archivo),
    );
  }
}
