import * as fs from 'node:fs';
import { readdirSync, truncateSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { withDatabaseLock } from '../database-lock';
import { loadSqliteDriver, openSqliteConnection, type SqliteConnection } from '../sqlite-driver';

import { cae, damagedBase, record } from './damaged-database.fixtures';
import {
  CUIT,
  cutFile,
  expectLocalDataError,
  fingerprint,
  inspect,
  openStore,
  recoveryOf,
  scalar,
} from './local-data.fixtures';

/**
 * Fallas que no se arman con archivos (ARQ-12 PR 4b): en Windows una base abierta por otro proceso no se puede
 * renombrar (EBUSY o EPERM), y un disco lleno. Lo de Windows con un proceso real está en data.e2e.ts (solo corre ahí);
 * acá el rename falla a propósito, en los tres sistemas.
 */
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();

  return { ...actual, renameSync: vi.fn(actual.renameSync), statSync: vi.fn(actual.statSync) };
});

vi.mock('../sqlite-driver', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../sqlite-driver')>();

  return { ...actual, loadSqliteDriver: vi.fn(actual.loadSqliteDriver) };
});

const actualFs = await vi.importActual<typeof import('node:fs')>('node:fs');
const actualDriver = await vi.importActual<typeof import('../sqlite-driver')>('../sqlite-driver');

afterEach(() => {
  vi.mocked(fs.renameSync).mockImplementation(actualFs.renameSync);
  vi.mocked(fs.statSync).mockImplementation(actualFs.statSync);
  vi.mocked(loadSqliteDriver).mockImplementation(actualDriver.loadSqliteDriver);
});

const OFF = { enabled: false } as const;
const NEXT = record(50);
const setAsideNames = (file: string) => readdirSync(dirname(file)).filter((name) => name.includes('.rota-'));

describe('en Windows, una dañada abierta por otro (ARQ-12 PR 4b)', () => {
  it.each(['EBUSY', 'EPERM'])(
    'si no se puede mover (%s), ese save da damaged sin tocar y el siguiente la aparta',
    async (code) => {
      const { dataDirectory, file } = await damagedBase((path) => truncateSync(path, 100));
      const before = fingerprint(file);

      // Mientras el otro la tiene abierta, mover la base falla; lo demás (temporales, copias) se mueve.
      vi.mocked(fs.renameSync).mockImplementation((from, to) => {
        if (basename(String(from)) === 'comprobantes.db') {
          throw Object.assign(new Error(`${code}: resource busy or locked, rename`), { code });
        }

        actualFs.renameSync(from, to);
      });

      await expectLocalDataError(openStore(dataDirectory, { backups: OFF }).save(NEXT), 'damaged');
      expect(fs.renameSync).toHaveBeenCalled();
      expect(fingerprint(file)).toEqual(before);
      expect(setAsideNames(file)).toEqual([]);

      // El otro la cerró.
      vi.mocked(fs.renameSync).mockImplementation(actualFs.renameSync);

      const outcome = await openStore(dataDirectory, { backups: OFF }).save(NEXT);

      expect(recoveryOf(outcome)?.setAside).toMatch(/rota/);
      expect(setAsideNames(file)).toHaveLength(1);
    },
  );

  // Un -journal suelto al lado de la base nueva la rompería: si no se puede mover con la dañada, la dañada vuelve.
  it('si el -journal no se puede mover, la dañada vuelve a su lugar y da damaged', async () => {
    const { dataDirectory, file } = await damagedBase((path) => truncateSync(path, 100));
    const journal = `${file}-journal`;

    writeFileSync(journal, Buffer.from('un journal ajeno '.repeat(64)));

    const before = { base: fingerprint(file).hash, journal: fingerprint(journal).hash };

    vi.mocked(fs.renameSync).mockImplementation((from, to) => {
      if (String(from).endsWith('-journal')) {
        throw Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' });
      }

      actualFs.renameSync(from, to);
    });

    await expectLocalDataError(openStore(dataDirectory, { backups: OFF }).save(NEXT), 'damaged');
    expect({ base: fingerprint(file).hash, journal: fingerprint(journal).hash }).toEqual(before);
    expect(setAsideNames(file)).toEqual([]);
  });
});

/** Una conexión que, al guardar un comprobante, falla como SQLite sin lugar en el disco (SQLITE_FULL, 13). */
function diskFullConnection(connection: SqliteConnection): SqliteConnection {
  return {
    all: (sql, parameters) => connection.all(sql, parameters),
    close: () => connection.close(),
    exec: (sql) => connection.exec(sql),
    get: (sql, parameters) => connection.get(sql, parameters),
    run(sql, parameters) {
      if (sql.trimStart().startsWith('INSERT INTO comprobantes')) {
        throw Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 });
      }

      return connection.run(sql, parameters);
    },
  };
}

describe('un disco lleno no es una base dañada (ARQ-12 PR 4b)', () => {
  it('save da disk-full, no aparta nada y la base queda como estaba', async () => {
    const { dataDirectory, file } = await damagedBase(() => undefined);

    vi.mocked(loadSqliteDriver).mockImplementation(async () => {
      const driver = await actualDriver.loadSqliteDriver();

      return { open: (path, options) => diskFullConnection(driver.open(path, options)) };
    });

    await expectLocalDataError(openStore(dataDirectory, { backups: OFF }).save(NEXT), 'disk-full');
    vi.mocked(loadSqliteDriver).mockImplementation(actualDriver.loadSqliteDriver);

    expect(setAsideNames(file)).toEqual([]);
    await expect(openStore(dataDirectory).findByCae(cae(1))).resolves.toMatchObject({ numero: 1 });
    await expect(openStore(dataDirectory).findByCae(NEXT.cae)).resolves.toBeUndefined();
  });
});

/**
 * Cómo ve Node en Windows la base y la que otro puso en su ruta (ARQ-29, CI de #319): como `number`, el inodo (el File
 * ID de NTFS, que pasa de 2^53) da el mismo para los dos, y la fecha de creación también (file system tunneling). Con
 * `bigint` el inodo es el real, distinto; la fecha sigue igual.
 */
function statLikeWindows(file: string): void {
  vi.mocked(fs.statSync).mockImplementation(((path: fs.PathLike, options?: fs.StatSyncOptions) => {
    const stats = actualFs.statSync(path, options);

    if (String(path) !== file || stats === undefined) {
      return stats;
    }

    return options?.bigint
      ? Object.assign(stats, { birthtimeMs: 1n, birthtimeNs: 1_000_000n })
      : Object.assign(stats, { birthtimeMs: 1, ino: 18_295_873_486_197_300 });
  }) as typeof fs.statSync);
}

describe('una base que otro proceso movió entre mirarla y abrirla (ARQ-12 PR 4b)', () => {
  // Visto en el CI de #318: uno aparta la dañada justo cuando el otro la abre. SQLite no crea una vacía (mustExist) y
  // se vuelve a mirar: vale la que puso el otro. También con la identidad de archivo como la ve Node en Windows.
  it.each([
    [
      'save',
      'este sistema',
      (dataDirectory: string) => openStore(dataDirectory, { backups: OFF }).save(NEXT),
      { kind: 'saved' },
    ],
    ['findByCae', 'este sistema', (dataDirectory: string) => openStore(dataDirectory).findByCae(cae(1)), { numero: 1 }],
    [
      'save',
      'Windows',
      (dataDirectory: string) => openStore(dataDirectory, { backups: OFF }).save(NEXT),
      { kind: 'saved' },
    ],
    ['findByCae', 'Windows', (dataDirectory: string) => openStore(dataDirectory).findByCae(cae(1)), { numero: 1 }],
  ] as const)(
    '%s la vuelve a mirar y usa la que quedó (identidad de %s)',
    async (_name, system, operation, expected) => {
      const { dataDirectory, file } = await damagedBase(() => undefined);
      let moved = false;

      if (system === 'Windows') {
        statLikeWindows(file);
      }

      vi.mocked(loadSqliteDriver).mockImplementation(async () => {
        const driver = await actualDriver.loadSqliteDriver();

        return {
          open(path, options) {
            if (moved || path !== file) {
              return driver.open(path, options);
            }

            moved = true;
            actualFs.renameSync(file, `${file}.otro`);

            try {
              return driver.open(path, options);
            } finally {
              // El otro pone la suya: otro archivo en la misma ruta.
              actualFs.copyFileSync(`${file}.otro`, file);
            }
          },
        };
      });

      await expect(operation(dataDirectory)).resolves.toMatchObject(expected);
      expect(moved).toBe(true);
    },
  );

  // ARQ-32 (CI de #328, 4 procesos con la base cortada): otro la aparta justo después de que esta la vio y antes de
  // tomar su identidad, y todavía no puso la nueva cuando falla el open (SQLITE_CANTOPEN). No había identidad que
  // comparar y salía `unavailable`; es la base movida por otro: se vuelve a mirar y, sin base, se espera el turno.
  it('save: si otro la aparta entre que se la ve y se toma su identidad, espera el turno y guarda', async () => {
    const { dataDirectory, file } = await damagedBase((path) => cutFile(path, (size) => Math.floor(size / 2)));
    const aside = join(dirname(file), 'comprobantes.rota-2026-11-26-120000.db');
    let moved = false;

    vi.mocked(fs.statSync).mockImplementation(((path: fs.PathLike, options?: fs.StatSyncOptions) => {
      if (!moved && String(path) === file && options?.bigint) {
        moved = true;
        // El otro, con el turno, la aparta; la nueva la pone después (acá, nunca: este la repone con su turno).
        actualFs.renameSync(file, aside);
      }

      return actualFs.statSync(path, options);
    }) as typeof fs.statSync);

    const outcome = await openStore(dataDirectory, { backups: OFF }).save(NEXT);

    expect(moved).toBe(true);
    expect(outcome).toMatchObject({ kind: 'saved', recovered: { setAside: aside } });
    expect(setAsideNames(file)).toEqual([basename(aside)]);
  });
});

/**
 * Sobre el archivo `ino`, la cabecera como la leyó SQLite en una base cortada (CI de #318, Linux con Node 22.22.1). El
 * inodo va como `bigint`: en Windows, como `number`, la base repuesta podía dar el mismo que la cortada (el File ID de
 * NTFS pasa de 2^53, ARQ-29) y también se leía sin cabecera, así que `save` daba `damaged` después de apartarla
 * (ARQ-36, CI de #335 y #338).
 */
function headerlessConnection(connection: SqliteConnection, path: string, ino: bigint): SqliteConnection {
  // La base en memoria con el esquema de los pasos (schema-repair.ts) no es un archivo.
  const blind = path !== ':memory:' && actualFs.statSync(path, { bigint: true }).ino === ino;

  return {
    ...connection,
    get(sql, parameters) {
      if (blind && sql === 'PRAGMA application_id') {
        return { application_id: 0 };
      }

      return blind && sql === 'PRAGMA user_version' ? { user_version: 0 } : connection.get(sql, parameters);
    },
  };
}

/** Un `damaged` porque mover la base dio EBUSY o EPERM (set-aside.ts): el camino de Windows con la base abierta por otro. */
function movingWasBusy(error: unknown): boolean {
  const { cause, reason } = (error ?? {}) as { cause?: { code?: unknown }; reason?: unknown };

  return reason === 'damaged' && (cause?.code === 'EBUSY' || cause?.code === 'EPERM');
}

describe('una base cortada que SQLite lee sin cabecera (ARQ-12 PR 4b)', () => {
  // La cabecera del archivo dice que es de ARCLI: es una base dañada, no la de otro programa.
  it('leer da damaged y save la aparta, no mismatch', async () => {
    const { dataDirectory, file } = await damagedBase((path) => cutFile(path, (size) => Math.floor(size / 2)));
    const { ino } = actualFs.statSync(file, { bigint: true });

    vi.mocked(loadSqliteDriver).mockImplementation(async () => {
      const driver = await actualDriver.loadSqliteDriver();

      return { open: (path, options) => headerlessConnection(driver.open(path, options), path, ino) };
    });

    await expectLocalDataError(openStore(dataDirectory).findByCae(cae(1)), 'damaged');

    const save = () => openStore(dataDirectory, { backups: OFF }).save(NEXT);
    // En Windows, algo de afuera (un antivirus, el indexador) puede tener la base abierta justo al moverla: ese save da
    // `damaged` sin tocarla y el siguiente la aparta, como dice el diseño (arriba, "una dañada abierta por otro").
    const outcome = await save().catch((error: unknown) => {
      if (!movingWasBusy(error)) {
        throw error;
      }

      expect(setAsideNames(file)).toEqual([]);

      return save();
    });

    expect(recoveryOf(outcome)?.setAside).toMatch(/rota/);
    expect(setAsideNames(file)).toHaveLength(1);
  });
});

/**
 * Leer y guardar mientras otro proceso cambia con el turno qué archivo es la base (ARQ-34, revisión de #333): apartar
 * una dañada o restaurar una copia deja un hueco sin base. Quien la vio y la pierde en el medio espera el turno del
 * otro y vuelve a mirar, en vez de decir que no está.
 */
describe('una base que otro cambia con el turno mientras esta la abre (ARQ-34)', () => {
  const lockOf = (dataDirectory: string) => join(dataDirectory, 'datos', `.turno-${CUIT}-testing-comprobantes.db`);
  const asideOf = (file: string) => join(dirname(file), 'comprobantes.reemplazada-2026-11-26-120000.db');

  /**
   * El otro proceso, con el turno: aparta la base justo cuando esta la abre y, un rato después, pone la restaurada (otro
   * archivo con lo mismo) o nada. `done` es cuándo soltó el turno; en `order` anota cuándo terminó con él.
   */
  function anotherMovesIt(
    file: string,
    lock: string,
    restores: boolean,
    order: string[] = [],
  ): { done?: Promise<void> } {
    const other: { done?: Promise<void> } = {};

    vi.mocked(loadSqliteDriver).mockImplementation(async () => {
      const driver = await actualDriver.loadSqliteDriver();

      return {
        open(path, options) {
          if (other.done === undefined && path === file) {
            // Hasta su primer `await`, `withDatabaseLock` corre ya: toma el turno y aparta la base antes de que esta la abra.
            other.done = withDatabaseLock(driver, lock, async () => {
              actualFs.renameSync(file, asideOf(file));
              await pause(200);

              if (restores) {
                actualFs.copyFileSync(asideOf(file), file);
              }

              order.push('el otro terminó con el turno');
            });
          }

          return driver.open(path, options);
        },
      };
    });

    return other;
  }

  it.each([
    ['findByCae', (dataDirectory: string) => openStore(dataDirectory).findByCae(cae(1))],
    [
      'findByNumber',
      (dataDirectory: string) =>
        openStore(dataDirectory).findByNumber({ numero: 1, puntoVenta: record(1).puntoVenta, tipo: record(1).tipo }),
    ],
  ] as const)('%s espera el turno del que restaura y encuentra lo guardado', async (_name, find) => {
    const { dataDirectory, file } = await damagedBase(() => undefined);
    const other = anotherMovesIt(file, lockOf(dataDirectory), true);

    const found = await find(dataDirectory).catch((error: unknown) => error);

    expect(other.done).toBeDefined();
    await other.done;
    expect(found).toMatchObject({ cae: cae(1), numero: 1 });
  });

  // Leer sin base sigue sin crear nada: si el otro la apartó y no puso otra, no está.
  it('si el otro la aparta y no pone otra, leer espera su turno, no la encuentra y no crea nada', async () => {
    const { dataDirectory, file } = await damagedBase(() => undefined);
    const order: string[] = [];
    const other = anotherMovesIt(file, lockOf(dataDirectory), false, order);
    const found = await openStore(dataDirectory)
      .findByCae(cae(1))
      .catch((error: unknown) => error)
      .finally(() => order.push('leyó'));

    expect(other.done).toBeDefined();
    await other.done;
    expect(found).toBeUndefined();
    // Esperó el turno: sin esperar, leía antes de que el otro terminara.
    expect(order).toEqual(['el otro terminó con el turno', 'leyó']);
    expect(actualFs.existsSync(file)).toBe(false);
  });

  // Llega cuando el otro ya la apartó y todavía no puso la nueva (revisión de #340): sin base y con el archivo del
  // turno, espera el turno y vuelve a mirar.
  it('una lectura que llega con la base ya apartada espera al que restaura y la encuentra', async () => {
    const { dataDirectory, file } = await damagedBase(() => undefined);
    const other = withDatabaseLock(await actualDriver.loadSqliteDriver(), lockOf(dataDirectory), async () => {
      actualFs.renameSync(file, asideOf(file));
      await pause(200);
      actualFs.copyFileSync(asideOf(file), file);
    });

    const found = await openStore(dataDirectory)
      .findByCae(cae(1))
      .catch((error: unknown) => error);

    await other;
    expect(found).toMatchObject({ cae: cae(1), numero: 1 });
  });

  // Si el turno no se suelta en la espera, leer no dice "no está": sale `locked` (revisión de #340). Antes el
  // reintento volvía a empezar, no veía la base y daba `undefined`.
  it('si el otro retiene el turno más que la espera, leer da locked y no "no está"', async () => {
    const { dataDirectory, file } = await damagedBase(() => undefined);
    const holder = await openSqliteConnection(lockOf(dataDirectory), { timeoutMs: 100 });
    const realNow = performance.now();
    let calls = 0;

    actualFs.renameSync(file, asideOf(file));
    holder.exec('BEGIN EXCLUSIVE');
    // Cada vez que se mira el reloj de las esperas pasaron 41 s: la del turno (40 s) vence en la primera vuelta.
    vi.spyOn(performance, 'now').mockImplementation(() => {
      calls += 1;

      return realNow + calls * 41_000;
    });

    try {
      // Sin reintento (ARQ-31): el que se prueba es el `locked` de la espera del turno, no el presupuesto.
      await expectLocalDataError(openStore(dataDirectory, { writeRetry: { budgetMs: 0 } }).findByCae(cae(1)), 'locked');
    } finally {
      vi.mocked(performance.now).mockRestore();
      holder.exec('ROLLBACK');
      holder.close();
    }
  });

  // Después de reponer la dañada, save soltaba el turno y abría sin volver a mirar: un restaurar en ese hueco daba
  // `unavailable`.
  it('save: un restaurar justo después de reponer la dañada no lo hace fallar', async () => {
    const { dataDirectory, file } = await damagedBase((path) => truncateSync(path, 100));
    const lock = lockOf(dataDirectory);
    let other: Promise<void> | undefined;

    vi.mocked(loadSqliteDriver).mockImplementation(async () => {
      const driver = await actualDriver.loadSqliteDriver();

      return {
        open(path, options) {
          const connection = driver.open(path, options);

          if (other !== undefined || path !== lock) {
            return connection;
          }

          return {
            ...connection,
            close: () => connection.close(),
            exec(sql) {
              connection.exec(sql);

              // Este soltó el turno de reponer: el otro lo toma y restaura (aparta la repuesta y pone una copia).
              if (sql === 'ROLLBACK' && other === undefined) {
                other = withDatabaseLock(driver, lock, async () => {
                  actualFs.renameSync(file, asideOf(file));
                  await pause(200);
                  actualFs.copyFileSync(asideOf(file), file);
                });
              }
            },
          };
        },
      };
    });

    const outcome = await openStore(dataDirectory, { backups: OFF })
      .save(NEXT)
      .catch((error: unknown) => error);

    expect(other).toBeDefined();
    await other;
    expect(outcome).toMatchObject({ kind: 'saved', recovered: { setAside: expect.stringMatching(/rota/) } });
    // Guardó en la que puso el otro, no en la que apartó.
    await expect(openStore(dataDirectory).findByCae(NEXT.cae)).resolves.toMatchObject({ numero: NEXT.numero });
  });

  // Repuso la dañada y al abrirla la base estaba tomada: el reintento (ARQ-31) la encuentra sana, pero quien guarda
  // se tiene que enterar de que se repuso (revisión de #340).
  it('save: si después de reponer abrir da locked, el reintento igual avisa la recuperación', async () => {
    const { dataDirectory, file } = await damagedBase((path) => truncateSync(path, 100));
    const lock = lockOf(dataDirectory);
    let repaired = false;
    let busy = false;

    vi.mocked(loadSqliteDriver).mockImplementation(async () => {
      const driver = await actualDriver.loadSqliteDriver();

      return {
        open(path, options) {
          if (repaired && !busy && path === file) {
            busy = true;
            throw Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
          }

          const connection = driver.open(path, options);

          if (path !== lock) {
            return connection;
          }

          return {
            ...connection,
            close: () => connection.close(),
            exec(sql) {
              connection.exec(sql);
              repaired ||= sql === 'ROLLBACK';
            },
          };
        },
      };
    });

    const outcome = await openStore(dataDirectory, { backups: OFF }).save(NEXT);

    expect(busy).toBe(true);
    expect(outcome).toMatchObject({ kind: 'saved', recovered: { setAside: expect.stringMatching(/rota/) } });
  });
});

/**
 * Un `save` que ya abrió la base y todavía no empezó su `BEGIN IMMEDIATE` cuando otro proceso restaura una copia
 * (ARQ-37): restaurar no lo espera (solo espera escrituras en curso), aparta la base y pone otra. La conexión del
 * `save` sigue sobre la apartada y SQLite no la deja escribir: SQLITE_READONLY_DBMOVED (1032). No es una carpeta de
 * solo lectura: se vuelve a mirar y se guarda en la que puso el otro. En Windows no pasa: una base abierta no se puede
 * mover (restaurar da `locked`).
 */
describe.skipIf(process.platform === 'win32')('una base que otro restaura entre abrirla y escribir (ARQ-37)', () => {
  const asideOf = (file: string) => join(dirname(file), 'comprobantes.reemplazada-2026-11-26-120000.db');

  it('save no da read-only: vuelve a mirar y guarda en la que puso el otro, no en la apartada', async () => {
    const { dataDirectory, file } = await damagedBase(() => undefined);
    let restored = false;

    vi.mocked(loadSqliteDriver).mockImplementation(async () => {
      const driver = await actualDriver.loadSqliteDriver();

      return {
        open(path, options) {
          const connection = driver.open(path, options);

          if (path !== file) {
            return connection;
          }

          return {
            ...connection,
            close: () => connection.close(),
            exec(sql) {
              // El otro restaura justo antes de que este empiece a escribir: aparta la base y pone otra con lo mismo.
              if (sql === 'BEGIN IMMEDIATE' && !restored) {
                restored = true;
                actualFs.renameSync(file, asideOf(file));
                actualFs.copyFileSync(asideOf(file), file);
              }

              connection.exec(sql);
            },
          };
        },
      };
    });

    const outcome = await openStore(dataDirectory, { backups: OFF })
      .save(NEXT)
      .catch((error: unknown) => error);

    expect(restored).toBe(true);
    expect(outcome).toMatchObject({ kind: 'saved' });
    await expect(openStore(dataDirectory).findByCae(NEXT.cae)).resolves.toMatchObject({ numero: NEXT.numero });
    // SQLite no dejó escribir en la apartada: sigue con los dos de antes.
    expect(inspect(asideOf(file), (database) => scalar(database, 'SELECT count(*) FROM comprobantes'))).toBe(2);
  });
});
