import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, vi } from 'vitest';

import type { ClientData } from '../../../modules/clients/client-store';
import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import {
  NOVEMBER_RECORDS,
  storedExportRecord,
  storedRecord,
} from '../../../modules/vat-book/__tests__/fixtures/vat-book-records';
import type { VatBookIncompleteDetails } from '../../../modules/vat-book/vat-book';
import type { VatBookJson } from '../../../modules/vat-book/vat-book.presenter';
import { reviewedNotice } from '../../../modules/vat-book/vat-book.presenter';
import type { StoredVoucherRecord, VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { openSqliteVoucherRecordStore } from '../../../services/data';
import { type CsvVoucher, issuedCsv } from '../../../testing/issued-csv';
import {
  localDataPathsFor,
  movableClock,
  saveVouchersAt,
  SEED_VERSION,
  seedClientStore,
} from '../../../testing/local-data-seed';
import { stripAnsi } from '../../../ui';
import { runCli, testFolder, useConfigKeysFixture } from '../../__tests__/config-keys.fixture';
import { reportCliError, shouldPrintErrorAsJson } from '../../error-output';
import { createProgram } from '../../program';

/**
 * Lo común de los tests de `arcli libro-iva` (Libro IVA Digital de ventas): el programa entero (`createProgram`),
 * la carpeta de config del test (`ARCLI_CONFIG_DIR`), bases de SQLite de verdad sembradas con datos ficticios, el reloj
 * fijo y una carpeta de salida temporal por test. No hay ARCA ni certificado: el archivo de test reemplaza la fábrica
 * del cliente de ARCA por una que falla si se la llama (`arcaCalls`).
 */

/** CUIT de prueba (ficticio, con dígito verificador válido). */
export const CUIT = '20111111112';

/** 15/12/2026 al mediodía de Buenos Aires: noviembre terminó y pasó la ventana de 10 días para fechar en noviembre. */
const NOW = new Date('2026-12-15T15:00:00Z');

export const CBTE_FILE = 'LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt';
export const ALICUOTAS_FILE = 'LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt';

/** Lo que pide quien usa el CLI que no se toque: la cuenta de las veces que algo quiso ir a ARCA. */
export const arcaCalls = { count: 0 };

let out = '';

/** La carpeta de salida del test (`--carpeta`), vacía al empezar. */
export const outFolder = () => out;

/** Lo que quedó en la carpeta de salida. */
export const writtenEntries = () => readdirSync(out);

/** La carpeta del libro: `libro-iva-<CUIT>-<AAAAMM>[-testing]`. */
export const bookFolderName = (yyyymm = '202611', environment: ArcliEnvironment = 'produccion') =>
  `libro-iva-${CUIT}-${yyyymm}${environment === 'testing' ? '-testing' : ''}`;

export const bookFolder = (yyyymm = '202611', environment: ArcliEnvironment = 'produccion') =>
  join(out, bookFolderName(yyyymm, environment));

/** Un archivo escrito por el comando, tal cual (bytes). */
export function writtenFile(name: string, yyyymm = '202611', environment: ArcliEnvironment = 'produccion'): Buffer {
  const path = join(bookFolder(yyyymm, environment), name);

  expect(existsSync(path), `no escribió ${bookFolderName(yyyymm, environment)}/${name}`).toBe(true);

  return readFileSync(path);
}

/** Las líneas de un archivo del libro, sin el CRLF. */
export const linesOf = (file: Buffer) => file.toString('latin1').split('\r\n').slice(0, -1);

const expectedFixture = (name: string) =>
  readFileSync(new URL(`../../../modules/vat-book/__tests__/fixtures/${name}`, import.meta.url));

/** Los archivos esperados, escritos a mano desde el diseño de registro. */
export const EXPECTED_CBTE = expectedFixture(CBTE_FILE);
export const EXPECTED_ALICUOTAS = expectedFixture(ALICUOTAS_FILE);

export const hashOf = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

export interface Run {
  readonly code: number;
  /** Lo que cortó el comando, si algo lo cortó. */
  readonly error?: unknown;
  readonly stderr: string;
  readonly stdout: string;
}

/** El comando entero, como `index.ts`, sin terminal salvo que se pida un ancho; guarda además el error que lo cortó. */
export async function run(args: readonly string[], { columns = 0 }: { readonly columns?: number } = {}): Promise<Run> {
  let stdout = '';
  let stderr = '';
  let error: unknown;
  const spies = [
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdout += String(chunk);

      return true;
    }),
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr += String(chunk);

      return true;
    }),
  ];
  const argv = ['node', 'arcli', ...args];
  const saved = [process.stdout.columns, process.stderr.columns] as const;

  process.stdout.columns = columns;
  process.stderr.columns = columns;
  process.exitCode = 0;

  try {
    await createProgram().parseAsync(argv);
  } catch (caught) {
    error = caught;
    process.exitCode = reportCliError(caught, shouldPrintErrorAsJson(argv));
  } finally {
    [process.stdout.columns, process.stderr.columns] = saved;
    spies.forEach((spy) => spy.mockRestore());
  }

  return { code: Number(process.exitCode ?? 0), error, stderr, stdout };
}

/** `arcli libro-iva` con la carpeta de salida del test. */
export const libroIva = (...args: readonly string[]) => run(['libro-iva', '--carpeta', out, ...args]);

/** El JSON de la salida; si no salió bien, falla diciendo qué pasó. */
export function json<T>({ code, error, stderr, stdout }: Run): T {
  expect(code, `salió con ${code}: ${error instanceof Error ? error.message : stderr}`).toBe(0);
  expect(stdout, 'no escribió el JSON').not.toBe('');

  return JSON.parse(stdout) as T;
}

/** El error del `--json`, de stderr: un solo documento JSON, con stdout vacío. */
export function jsonError<T = Record<string, unknown>>({
  code,
  stderr,
  stdout,
}: Run): { codigo: string; detalles: T; error: string; sugerencia: string | null } {
  expect(code, `no falló: ${stdout}`).not.toBe(0);
  expect(stdout).toBe('');

  return JSON.parse(stderr) as { codigo: string; detalles: T; error: string; sugerencia: string | null };
}

/** El texto sin color ni bordes de panel, con los espacios y saltos de línea juntos. */
const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯|\s]+/g, ' ');

/** stdout y stderr juntos, en texto plano: lo que ve la persona sin importar por dónde salió. */
export const seen = ({ stderr, stdout }: Run) => plain(`${stdout}\n${stderr}`);

/** Noviembre, que tiene que salir y sin ir a ARCA: el JSON y los avisos, sin el que dice qué se revisó. */
export async function november(...args: readonly string[]) {
  const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json', ...args));

  expect(arcaCalls.count).toBe(0);

  return { ...book, notices: book.avisos.filter((notice) => notice !== reviewedNotice(book.revisado, book.entorno)) };
}

/** Lo que falta de noviembre, que tiene que frenar sin escribir nada ni ir a ARCA. */
export async function incompleteNovember(): Promise<VatBookIncompleteDetails & { readonly error: string }> {
  const { codigo, detalles, error } = jsonError<VatBookIncompleteDetails>(
    await libroIva('--periodo', '11/2026', '--json'),
  );

  expect(codigo).toBe('VAT_BOOK_INCOMPLETE');
  expect(writtenEntries()).toEqual([]);
  expect(arcaCalls.count).toBe(0);

  return { ...detalles, error };
}

/** El aviso está también en el texto de noviembre, y el comando sale con 0. */
export async function expectNoticeInText(notice: string | undefined): Promise<void> {
  const result = await libroIva('--periodo', '11/2026', '--reemplazar');
  const bare = (text: string) => text.replaceAll('`', '');

  expect(result.code).toBe(0);
  expect(notice).toBeTruthy();
  expect(bare(seen(result))).toContain(bare(plain(notice ?? '')));
}

// --- Siembra ----------------------------------------------------------------------------------------------------------

const paths = (environment: ArcliEnvironment = 'produccion') => ({
  vouchers: localDataPathsFor(testFolder(), CUIT).vouchersFile(environment),
});

export const vouchersFile = (environment: ArcliEnvironment = 'produccion') => paths(environment).vouchers;

/** Lo guardado (`StoredVoucherRecord`) como se guarda (`VoucherRecord`). */
function asRecord(stored: StoredVoucherRecord): VoucherRecord {
  return without(stored, 'savedAt') as VoucherRecord;
}

/** Una copia sin esa clave (lo que no se guardó: "no se sabe"). */
export function without<T extends object>(value: T, key: keyof T): T {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key)) as T;
}

/** Guarda los comprobantes en la base del entorno, en orden, el 1/12/2026 (como si los hubiera traído `ultimos`). */
export async function seed(records: readonly VoucherRecord[], environment: ArcliEnvironment = 'produccion') {
  return saveVouchersAt(
    { cuit: CUIT, dataDirectory: testFolder() },
    environment,
    records.map((value, index) => ({ at: new Date(Date.UTC(2026, 11, 1, 12, 0, index)).toISOString(), value })),
  );
}

/** Lo que dijo ARCA del último número (`arcli ultimos`), consultado a esa hora (ISO UTC). */
export async function seedLastNumber(
  { numero, puntoVenta, tipo }: { readonly numero: number; readonly puntoVenta: number; readonly tipo: number },
  at: string,
  environment: ArcliEnvironment = 'produccion',
) {
  const clock = movableClock();

  clock.set(at);

  await openSqliteVoucherRecordStore({
    backups: { enabled: false },
    clock,
    cuit: CUIT,
    dataDirectory: testFolder(),
    environment,
    version: SEED_VERSION,
  }).recordLastNumber(tipo, puntoVenta, numero);
}

/** Importa en producción, como `comprobantes importar --confirmar`, un CSV de emitidos con esos comprobantes. `noImportados`, los que no entran. */
export async function importIssued(vouchers: readonly CsvVoucher[], noImportados: readonly unknown[] = []) {
  const folder = mkdtempSync(join(tmpdir(), 'arcli-emitidos-'));
  const file = join(folder, 'emitidos.csv');

  try {
    writeFileSync(file, issuedCsv(vouchers));

    const imported = json<{ readonly importado: boolean; readonly noImportados: readonly unknown[] }>(
      await run(['comprobantes', 'importar', file, '--confirmar', '--json']),
    );

    expect(imported).toMatchObject({ importado: true, noImportados });

    return imported;
  } finally {
    // Importar puede preguntarle a ARCA de quién es el archivo: lo que se cuenta es lo que hace el libro.
    arcaCalls.count = 0;
    rmSync(folder, { force: true, recursive: true });
  }
}

/** Un cliente guardado en clientes.db. */
export async function seedClient(client: ClientData) {
  const clock = movableClock();

  clock.set('2026-11-01T12:00:00.000Z');

  return seedClientStore({ cuit: CUIT, dataDirectory: testFolder() }, clock).create(client);
}

let caeCounter = 0;

/** Un CAE ficticio que no se repite en el test. */
const nextCae = () => String(87_000_000_000_000 + ++caeCounter);

/** Una A o B con el detalle completo, en pesos, de $ 10.000 + 21 %: cada test cambia lo suyo. */
export const voucher = (overrides: Partial<VoucherRecord>): VoucherRecord =>
  asRecord(storedRecord({ cae: nextCae(), receptorNombre: 'ACME S.A.', ...overrides }));

/** Una E con el detalle completo. */
export const exportVoucher = (overrides: Partial<VoucherRecord>): VoucherRecord =>
  asRecord(
    storedExportRecord({ cae: nextCae(), receptorCuitPais: '55000002126', receptorNombre: 'Acme Inc.', ...overrides }),
  );

/** Facturas A del punto de venta 3 con esos números, una por día desde el 2/11. */
export const facturasA = (...numeros: number[]) =>
  numeros.map((numero, index) => voucher({ fecha: `2026-11-${String(index + 2).padStart(2, '0')}`, numero, tipo: 1 }));

/**
 * El anterior (31/10; en la E, 15/10) y el siguiente (1/12; en la E, 12/12) de cada tipo y punto de venta, guardados
 * fuera del mes: con ellos, los bordes de noviembre están confirmados. `omit` saca uno (`'anterior'` o `'siguiente'`).
 */
export function neighbors(
  series: { readonly desde: number; readonly hasta: number; readonly puntoVenta: number; readonly tipo: number },
  omit?: 'anterior' | 'siguiente',
): VoucherRecord[] {
  const isExport = series.tipo === 19 || series.tipo === 20 || series.tipo === 21;
  const make = isExport ? exportVoucher : voucher;
  const { puntoVenta, tipo } = series;
  // La E puede fecharse hasta 5 días antes o después de enviarse (WSFEX): sus vecinos confirman el mes si están a más
  // de 10 días de él.
  const [before, after] = isExport ? ['2026-10-15', '2026-12-12'] : ['2026-10-31', '2026-12-01'];

  return [
    ...(omit === 'anterior' || series.desde === 1
      ? []
      : [make({ fecha: before, numero: series.desde - 1, puntoVenta, tipo })]),
    ...(omit === 'siguiente' ? [] : [make({ fecha: after, numero: series.hasta + 1, puntoVenta, tipo })]),
  ];
}

/** Los tipos y puntos de venta de los once casos de noviembre, con su primero y su último. */
export const NOVEMBER_SERIES = [
  { desde: 101, hasta: 104, puntoVenta: 3, tipo: 1 },
  { desde: 15, hasta: 15, puntoVenta: 3, tipo: 3 },
  { desde: 201, hasta: 203, puntoVenta: 3, tipo: 6 },
  { desde: 9, hasta: 9, puntoVenta: 3, tipo: 9 },
  { desde: 7, hasta: 7, puntoVenta: 3, tipo: 201 },
  { desde: 31, hasta: 31, puntoVenta: 4, tipo: 19 },
] as const;

/** Los once casos de los archivos esperados, con sus vecinos fuera del mes: noviembre está entero. */
export async function seedCompleteNovember(environment: ArcliEnvironment = 'produccion') {
  await seed(
    [...NOVEMBER_RECORDS.map(asRecord), ...NOVEMBER_SERIES.flatMap((series) => neighbors(series))],
    environment,
  );
}

// --- Hooks ------------------------------------------------------------------------------------------------------------

/**
 * Una carpeta de config por test con el CUIT y el entorno de producción (como quien presenta el libro), el reloj fijo
 * en `NOW` y una carpeta de salida vacía. Sin certificado: el libro no lo necesita.
 */
export function useVatBookCommand(): void {
  useConfigKeysFixture();

  beforeEach(async () => {
    arcaCalls.count = 0;
    caeCounter = 0;
    out = realpathSync(mkdtempSync(join(tmpdir(), 'arcli-libro-')));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);

    for (const [key, value] of [
      ['cuit', CUIT],
      ['entorno', 'produccion'],
    ] as const) {
      const result = await runCli('config', 'establecer', key, value);

      expect(result.code, result.stderr).toBe(0);
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(out, { force: true, recursive: true });
  });
}

/** Si la base de comprobantes del entorno existe. */
export function existsBase(environment: ArcliEnvironment = 'produccion'): boolean {
  return existsSync(vouchersFile(environment));
}
