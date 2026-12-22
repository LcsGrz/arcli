import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';

import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';

import { exportVoucher, jsonError, outFolder, type Run, run, voucher } from './libro-iva.fixture';

/**
 * Lo común de los tests de `arcli comprobantes` (los de un período). La config, el reloj (15/12/2026), las bases de
 * SQLite con datos ficticios y la carpeta de salida son los de `libro-iva.fixture.ts`.
 */

/** Un comprobante del `--json`. Los importes, con el signo que suman: los de una nota de crédito van en negativo. */
interface VoucherRow {
  readonly cae: string;
  readonly comprobante: string;
  readonly cotizacion: number | null;
  readonly exento: number | null;
  /** `YYYY-MM-DD`. */
  readonly fecha: string;
  readonly iva: number | null;
  readonly letra: string;
  /** El código de ARCA (`PES`, `DOL`), como en `ultimos`. */
  readonly moneda: string;
  readonly neto: number | null;
  readonly noGravado: number | null;
  readonly numero: number;
  /** En la E, el ID impositivo o la CUIT del país, como texto: puede tener letras. */
  readonly numeroDocumento: number | string | null;
  readonly puntoVenta: number;
  readonly receptor: string | null;
  readonly tipoArca: number;
  readonly tipoDocumento: number | null;
  readonly total: number;
  readonly tributos: number | null;
}

/** El `--json` del comando, que es también el archivo `.json` que exporta. */
export interface PeriodVouchersJson {
  readonly comprobantes: readonly VoucherRow[];
  readonly cuit: number;
  readonly entorno: string;
  /** Lo que falta en ARCLI, cada uno con el comando que lo trae. */
  readonly faltantes: ReadonlyArray<{ readonly comando: string }>;
  /** Lo que se pidió; `null` es "todos". */
  readonly filtros: {
    /** `alias` es `null` si se filtró por un documento que no está guardado, o si el cliente no tiene. */
    readonly cliente: { readonly alias: string | null; readonly numeroDocumento: number | null } | null;
    readonly puntoVenta: number | null;
    readonly tipoArca: number | null;
  };
  /** Los dos incluidos, en `YYYY-MM-DD`. */
  readonly periodo: { readonly desde: string; readonly hasta: string };
  readonly totales: ReadonlyArray<{ readonly cantidad: number; readonly moneda: string; readonly total: number }>;
}

/**
 * `arcli comprobantes`. Mientras no exista, todos los tests fallan acá y por eso: no por la siembra (va antes) ni por
 * una aserción que se cumple con el error de un comando desconocido.
 */
export async function comprobantes(...args: readonly string[]): Promise<Run> {
  const result = await run(['comprobantes', ...args]);

  expect(result.stderr, 'el comando no existe').not.toContain('comando desconocido `comprobantes`');

  return result;
}

/** El error de entrada del `--json`, con su mensaje. */
export async function inputError(...args: readonly string[]): Promise<string> {
  const { codigo, error } = jsonError(await comprobantes(...args, '--json'));

  expect(codigo).toBe('INPUT_VALIDATION_ERROR');

  return error;
}

/** `fa 3-101`: tipo de ARCA, punto de venta y número, para comparar qué comprobantes salieron sin mirar el orden. */
export const keysOf = ({ comprobantes: rows }: Pick<PeriodVouchersJson, 'comprobantes'>) =>
  rows.map(({ numero, puntoVenta, tipoArca }) => `${tipoArca} ${puntoVenta}-${numero}`).toSorted();

/** Los totales por moneda: `{ PES: 100 }`. */
export const totalsOf = ({ totales }: Pick<PeriodVouchersJson, 'totales'>) =>
  Object.fromEntries(totales.map(({ moneda, total }) => [moneda, total]));

/** Todos los tipos que emite ARCLI, por su código de ARCA: la letra y si resta (las notas de crédito). */
export const EVERY_TYPE = [
  { letra: 'A', tipo: 1 },
  { letra: 'A', tipo: 2 },
  { letra: 'A', resta: true, tipo: 3 },
  { letra: 'A', tipo: 4 },
  { letra: 'B', tipo: 6 },
  { letra: 'B', tipo: 7 },
  { letra: 'B', resta: true, tipo: 8 },
  { letra: 'B', tipo: 9 },
  { letra: 'C', tipo: 11 },
  { letra: 'C', tipo: 12 },
  { letra: 'C', resta: true, tipo: 13 },
  { letra: 'C', tipo: 15 },
  { letra: 'E', tipo: 19 },
  { letra: 'E', tipo: 20 },
  { letra: 'E', resta: true, tipo: 21 },
  { letra: 'A', tipo: 201 },
  { letra: 'A', tipo: 202 },
  { letra: 'A', resta: true, tipo: 203 },
  { letra: 'B', tipo: 206 },
  { letra: 'B', tipo: 207 },
  { letra: 'B', resta: true, tipo: 208 },
  { letra: 'C', tipo: 211 },
  { letra: 'C', tipo: 212 },
  { letra: 'C', resta: true, tipo: 213 },
] as const;

const isExport = (tipo: number) => tipo >= 19 && tipo <= 21;

/** Un comprobante de cualquier tipo por un total en centavos, en pesos y sin IVA. */
export const voucherFor = (tipo: number, totalCentavos: number, overrides: Partial<VoucherRecord> = {}) =>
  isExport(tipo)
    ? exportVoucher({ cotizacion: '1.000000', fecha: '2026-11-10', moneda: 'PES', tipo, totalCentavos, ...overrides })
    : voucher({
        alicuotasIva: [],
        fecha: '2026-11-10',
        ivaCentavos: 0,
        netoCentavos: totalCentavos,
        tipo,
        totalCentavos,
        ...overrides,
      });

/**
 * Uno de cada tipo. El total de cada uno, en pesos, es una potencia de 2 distinta: si a uno se le cambia el signo o
 * no se cuenta, la suma da otra cosa y no se puede compensar con otro.
 */
export const oneOfEachType = () =>
  EVERY_TYPE.map(({ tipo }, index) => voucherFor(tipo, 100 * 2 ** index, { numero: 1 }));

/** La suma de `oneOfEachType`, en pesos, con las notas de crédito restando. */
export const EVERY_TYPE_TOTAL = EVERY_TYPE.reduce(
  (sum, type, index) => sum + ('resta' in type ? -1 : 1) * 2 ** index,
  0,
);

// --- Archivos exportados ----------------------------------------------------------------------------------------------

export const exportPath = (name: string) => join(outFolder(), name);

/** El archivo exportado, tal cual. */
export function exported(name: string): string {
  expect(existsSync(exportPath(name)), `no escribió ${name}`).toBe(true);

  return readFileSync(exportPath(name), 'utf8');
}

/** Las celdas de un CSV con `;`, como las lee una planilla: sin las comillas y con las de adentro sin duplicar. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? '';

    if (quoted) {
      if (char !== '"') {
        cell += char;
      } else if (text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = false;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ';') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      rows.push([...row, cell.replace(/\r$/, '')]);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }

  expect(quoted, 'quedaron comillas sin cerrar').toBe(false);

  return cell === '' && row.length === 0 ? rows : [...rows, [...row, cell]];
}

const CSV_COLUMNS = [
  'fecha',
  'tipo',
  'letra',
  'punto de venta',
  'número',
  'documento',
  'receptor',
  'moneda',
  'cotización',
  'neto',
  'no gravado',
  'exento',
  'iva',
  'tributos',
  'total',
  'cae',
] as const;

type CsvColumn = (typeof CSV_COLUMNS)[number];

/** Las filas del CSV exportado, por el nombre de la columna; cada una tiene que tener todas las columnas. */
export function csvRows(name: string): Array<Record<CsvColumn, string>> {
  const [header = [], ...rows] = parseCsv(exported(name).replace(/^\uFEFF/, ''));

  expect(header.map((title) => title.toLowerCase())).toEqual(CSV_COLUMNS);

  return rows.map((cells) => {
    expect(cells, 'una fila con otra cantidad de columnas').toHaveLength(CSV_COLUMNS.length);

    return Object.fromEntries(CSV_COLUMNS.map((column, index) => [column, cells[index]])) as Record<CsvColumn, string>;
  });
}

/** Un importe del CSV, como lo lee una planilla en español: coma decimal, sin separador de miles ni otra cosa. */
export function csvNumber(cell: string): number {
  expect(cell).toMatch(/^-?\d+(,\d+)?$/);

  return Number(cell.replace(',', '.'));
}
