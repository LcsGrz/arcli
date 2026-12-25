import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fstatSync,
  ftruncateSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { afterEach, expect } from 'vitest';

import type { Clock } from '../../../lib/time/clock';
import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import type {
  SaveOutcome,
  StoredVoucherRecord,
  VoucherRecord,
  VoucherRecordStore,
} from '../../../modules/vouchers/voucher-record-store';
import { latestVersion } from '../migrations';
import {
  findVoucherRecordByCae,
  openSqliteVoucherRecordStore,
  type SqliteVoucherRecordStoreOptions,
} from '../sqlite-voucher-record-store';
import { VOUCHERS_MIGRATIONS } from '../vouchers-schema';

/**
 * Lo compartido por los tests de los datos locales (ARQ-12 PR 4a): carpetas temporales, un reloj fijo, comprobantes
 * ficticios y una conexión cruda a SQLite para mirar lo que quedó en el archivo, sin pasar por el código probado.
 */

/** CUITs de prueba (ficticios, con dígito verificador válido). */
export const CUIT = '20111111112';
export const OTHER_CUIT = '20333333334';
export const VERSION = '9.9.9-test';
export const NOW = '2026-11-26T15:00:00.000Z';
/** `'arcl'`: el `application_id` de las bases de ARCLI. */
export const APPLICATION_ID = 1634886508;
export const SCHEMA_V1 = 1000;
/** La última versión de comprobantes.db: la de una base recién creada (la v1 más sus menores). */
export const SCHEMA_LATEST = latestVersion(VOUCHERS_MIGRATIONS);

/** El sistema no aplica los permisos POSIX (Windows) o el usuario los saltea (root). */
export const withPermissions = process.platform !== 'win32' && process.getuid?.() !== 0;

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

/** Una carpeta de datos vacía, que se borra al terminar el test. */
export function temporaryDataDirectory(prefix = 'arcli-datos-'): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));

  directories.push(directory);

  return directory;
}

/** Un reloj que se puede adelantar. */
export function movableClock(start = NOW): Clock & { set(iso: string): void } {
  let now = new Date(start);

  return {
    now: () => new Date(now),
    set(iso) {
      now = new Date(iso);
    },
  };
}

/** Una Factura C ficticia de A/B/C; cada test cambia lo que le importa. */
export function voucherRecord(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
  return {
    cae: '76123456789012',
    fecha: '2026-11-26',
    fuente: 'emitido',
    numero: 1,
    puntoVenta: 2,
    servicio: 'wsfe',
    tipo: 11,
    totalCentavos: 1_210_050,
    ...overrides,
  };
}

/** El adaptador de verdad, más una lectura por CAE para mirar qué quedó guardado. */
export interface InspectableVoucherRecordStore extends VoucherRecordStore {
  /** El guardado con ese CAE, también uno reemplazado (es historial). Sin base, `undefined`; lee como el adaptador. */
  findByCae(cae: string): Promise<StoredVoucherRecord | undefined>;
}

export function openStore(
  dataDirectory: string,
  options: Partial<Omit<SqliteVoucherRecordStoreOptions, 'dataDirectory'>> = {},
): InspectableVoucherRecordStore {
  const storeOptions = {
    clock: movableClock(),
    cuit: CUIT,
    environment: 'testing',
    version: VERSION,
    ...options,
    dataDirectory,
  } as const;

  return {
    ...openSqliteVoucherRecordStore(storeOptions),
    findByCae: (cae) => findVoucherRecordByCae(storeOptions, cae),
  };
}

export function vouchersFile(dataDirectory: string, cuit = CUIT, environment: ArcliEnvironment = 'testing'): string {
  return join(dataDirectory, 'datos', cuit, environment, 'comprobantes.db');
}

export function clientsFile(dataDirectory: string, cuit = CUIT): string {
  return join(dataDirectory, 'datos', cuit, 'clientes.db');
}

type SqliteModule = typeof import('node:sqlite');

let sqlite: SqliteModule | undefined;

/** `node:sqlite` sin el aviso experimental de Node 22 en la salida de los tests. */
export function loadSqlite(): SqliteModule {
  if (sqlite) {
    return sqlite;
  }

  const original = process.emitWarning;

  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    if (String(warning).includes('SQLite')) {
      return;
    }

    Reflect.apply(original, process, [warning, ...rest]);
  }) as typeof process.emitWarning;

  try {
    sqlite = process.getBuiltinModule('node:sqlite') as SqliteModule;
  } finally {
    process.emitWarning = original;
  }

  return sqlite;
}

/** Abre el archivo con SQLite crudo (sin pragmas), corre `use` y siempre cierra: en Windows, abierto no se borra. */
export function inspect<T>(file: string, use: (database: DatabaseSync) => T, options: { readOnly?: boolean } = {}): T {
  const database = new (loadSqlite().DatabaseSync)(file, { timeout: 5000, ...options });

  try {
    return use(database);
  } finally {
    database.close();
  }
}

/** El primer valor de la primera fila. */
export function scalar(database: DatabaseSync, sql: string): unknown {
  return Object.values(database.prepare(sql).get() ?? {})[0];
}

/** Una base de SQLite en memoria con el DDL de un archivo, para comparar estructuras. */
export function inMemory<T>(ddl: string, use: (database: DatabaseSync) => T): T {
  const database = new (loadSqlite().DatabaseSync)(':memory:');

  try {
    database.exec(ddl);

    return use(database);
  } finally {
    database.close();
  }
}

/** Contenido (hash) y fecha de modificación: lo que cambia si alguien escribió el archivo. */
export function fingerprint(file: string): { readonly hash: string; readonly mtimeMs: number; readonly size: number } {
  // Por el descriptor: el contenido y la fecha son del mismo archivo abierto, no de dos miradas a la ruta.
  const descriptor = openSync(file, 'r');

  try {
    const stats = fstatSync(descriptor);

    return {
      hash: createHash('sha256').update(readFileSync(descriptor)).digest('hex'),
      mtimeMs: stats.mtimeMs,
      size: stats.size,
    };
  } finally {
    closeSync(descriptor);
  }
}

export function permissions(path: string): number {
  return statSync(path).mode & 0o777;
}

/** Lo que dejó SQLite al lado de la base: `-journal`, `-wal`, `-shm`, listando la carpeta. */
export function companions(file: string): string[] {
  const names = new Set(readdirSync(dirname(file)));

  return ['-journal', '-wal', '-shm'].filter((suffix) => names.has(`${basename(file)}${suffix}`));
}

/** La promesa rechaza con `LocalDataError` y esa razón. */
export async function expectLocalDataError(promise: Promise<unknown>, reason: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ name: 'LocalDataError', reason });
}

/** Lo que `save` devuelve además cuando tuvo que apartar una base dañada y reponerla (ARQ-12 PR 4b). */
export interface Recovery {
  /** Donde quedó la dañada: `comprobantes.rota-<fecha>.db`, en la carpeta de la base. */
  readonly setAside: string;
  /** La copia desde la que se repuso; sin copia sana, `undefined` (base vacía v1). */
  readonly restoredFrom?: string;
}

/**
 * La recuperación que informó `save`, si la hubo. Los tests de una base dañada siempre la apartan: sin `setAside`
 * (una base que faltaba) no es la de este tipo y falla.
 */
export function recoveryOf(outcome: SaveOutcome): Recovery | undefined {
  const { recovered } = outcome;

  if (recovered === undefined) {
    return undefined;
  }

  const { restoredFrom, setAside } = recovered;

  expect(setAside).toEqual(expect.any(String));

  return { setAside: String(setAside), ...(restoredFrom === undefined ? {} : { restoredFrom }) };
}

/** `datos/<CUIT>/<entorno>/copias/`. */
export function backupsFolder(dataDirectory: string): string {
  return join(dirname(vouchersFile(dataDirectory)), 'copias');
}

/** Los archivos de la carpeta de copias, ordenados; sin carpeta, ninguno. */
export function backupNames(dataDirectory: string): string[] {
  const folder = backupsFolder(dataDirectory);

  return existsSync(folder) ? readdirSync(folder).sort() : [];
}

/** Una copia diaria (`comprobantes-<día argentino>….db`) o la de antes de migrar (`…antes-de….db`). */
export const DAILY_BACKUP = /^comprobantes-\d{4}-\d{2}-\d{2}(?!.*antes-de).*\.db$/;
export const MIGRATION_BACKUP = /^comprobantes-\d{4}-\d{2}-\d{2}.*antes-de.*\.db$/;

/**
 * La fecha de modificación una hora antes de `NOW`: una base que nadie está creando (ni otro proceso sin hard links).
 * Una hora antes del reloj fijo de los tests también es pasado para el reloj real.
 */
export function makeOld(path: string): void {
  const hourAgo = new Date(Date.parse(NOW) - 60 * 60 * 1000);

  utimesSync(path, hourAgo, hourAgo);
}

/** Corta el archivo al largo que da `size` según el actual, sobre el mismo descriptor (sin mirar la ruta dos veces). */
export function cutFile(path: string, size: (current: number) => number): void {
  const descriptor = openSync(path, 'r+');

  try {
    ftruncateSync(descriptor, size(fstatSync(descriptor).size));
  } finally {
    closeSync(descriptor);
  }
}

/** Salud de una base, mirada con SQLite crudo. */
export function health(file: string): { applicationId: unknown; check: unknown; version: unknown } {
  return inspect(file, (database) => ({
    applicationId: scalar(database, 'PRAGMA application_id'),
    check: scalar(database, 'PRAGMA quick_check'),
    version: scalar(database, 'PRAGMA user_version'),
  }));
}

/** Los CAE guardados en una base, ordenados. */
export function caes(file: string): string[] {
  return inspect(file, (database) =>
    database
      .prepare('SELECT cae FROM comprobantes ORDER BY cae')
      .all()
      .map(({ cae }) => String(cae)),
  );
}

/** La base que tiene otro hilo (`holdInWorker`). */
interface HeldInWorker {
  /** Cuándo terminó el hilo. */
  readonly done: Promise<unknown>;
  /** Si todavía la tiene. */
  readonly held: () => boolean;
  /** Le pide que la suelte ya, sin esperar a los `holdMs`. */
  readonly release: () => void;
  /** Si la soltó porque se lo pidieron (`release`) y no porque pasaron los `holdMs`; `undefined` si todavía la tiene. */
  readonly releasedOnRequest: () => boolean | undefined;
}

/**
 * Otro hilo abre `file` y corre `sql` (que toma la base: `BEGIN IMMEDIATE`, o `BEGIN; SELECT …` para leer), y la suelta
 * (`ROLLBACK`) cuando se lo piden (`release`) o, si nadie se lo pide, a los `holdMs`. Vuelve cuando ya la tomó.
 */
export async function holdInWorker(file: string, sql: string, holdMs: number): Promise<HeldInWorker> {
  // [0]: 1 tomada, 2 suelta. [1]: 1 si se pidió soltarla. [2]: 1 si la soltó por el pedido, 2 por los `holdMs`.
  const state = new Int32Array(new SharedArrayBuffer(12));
  const worker = new Worker(
    `
    const { workerData } = require('node:worker_threads');
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const { file, sql, holdMs, state } = workerData;
    const database = new DatabaseSync(file, { timeout: 1000 });
    database.exec(sql);
    Atomics.store(state, 0, 1);
    Atomics.notify(state, 0);
    const woke = Atomics.wait(state, 1, 0, holdMs);
    Atomics.store(state, 2, woke === 'timed-out' ? 2 : 1);
    database.exec('ROLLBACK');
    database.close();
    Atomics.store(state, 0, 2);
    `,
    { eval: true, workerData: { file, holdMs, sql, state } },
  );
  const done = new Promise((resolve) => worker.once('exit', resolve));

  while (Atomics.load(state, 0) === 0) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  return {
    done,
    held: () => Atomics.load(state, 0) === 1,
    release: () => {
      Atomics.store(state, 1, 1);
      Atomics.notify(state, 1);
    },
    releasedOnRequest: () => (Atomics.load(state, 0) === 2 ? Atomics.load(state, 2) === 1 : undefined),
  };
}
