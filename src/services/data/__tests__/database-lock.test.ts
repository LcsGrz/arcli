import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { waitForTurn, withDatabaseLock } from '../database-lock';
import { loadSqliteDriver, openSqliteConnection, type SqliteDriver } from '../sqlite-driver';

import { permissions, temporaryDataDirectory, withPermissions } from './local-data.fixtures';

/**
 * El turno de una base (ARQ-12 PR 4b, revisión de #318): un `BEGIN EXCLUSIVE` sobre `.turno-<base>`, que el sistema
 * suelta solo si el proceso muere. Lo de varios procesos reales y un SIGKILL con el turno tomado está en data.e2e.ts.
 */
afterEach(() => {
  vi.restoreAllMocks();
});

function folderWithBase(): { lock: string } {
  const folder = temporaryDataDirectory();

  return { lock: join(folder, '.turno-comprobantes.db') };
}

describe('el turno de la base (ARQ-12 PR 4b)', () => {
  it('lo toma, corre y lo suelta, también si lo que corre falla', async () => {
    const driver = await loadSqliteDriver();
    const { lock } = folderWithBase();

    await expect(withDatabaseLock(driver, lock, () => 'corrió')).resolves.toBe('corrió');
    await expect(
      withDatabaseLock(driver, lock, () => {
        throw new Error('falló adentro');
      }),
    ).rejects.toThrow('falló adentro');

    const started = Date.now();

    await expect(withDatabaseLock(driver, lock, () => 'de nuevo')).resolves.toBe('de nuevo');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it.runIf(withPermissions)('el archivo del turno queda solo para el dueño', async () => {
    const { lock } = folderWithBase();

    await withDatabaseLock(await loadSqliteDriver(), lock, () => undefined);

    expect(permissions(lock)).toBe(0o600);
  });

  it('si lo tiene otro, espera a que lo suelte sin bloquear el proceso', async () => {
    const driver = await loadSqliteDriver();
    const { lock } = folderWithBase();

    await withDatabaseLock(driver, lock, () => undefined);

    const holder = await openSqliteConnection(lock, { timeoutMs: 100 });
    const order: string[] = [];

    holder.exec('BEGIN EXCLUSIVE');

    const released = setTimeout(300).then(() => {
      order.push('el otro lo suelta');
      holder.exec('ROLLBACK');
      holder.close();
    });

    await withDatabaseLock(driver, lock, () => order.push('corre'));
    await released;

    expect(order).toEqual(['el otro lo suelta', 'corre']);
  });

  it('si no llega a tenerlo, locked sin correr nada', async () => {
    const driver = await loadSqliteDriver();
    const { lock } = folderWithBase();

    await withDatabaseLock(driver, lock, () => undefined);

    const holder = await openSqliteConnection(lock, { timeoutMs: 100 });
    const start = performance.now();
    let ticks = 0;
    const work = vi.fn();

    holder.exec('BEGIN EXCLUSIVE');
    // 41 s más cada vez que se mira (también si lo mira otro, como vitest): la espera de 40 s vence en la primera vuelta.
    vi.spyOn(performance, 'now').mockImplementation(() => {
      ticks += 1;

      return start + ticks * 41_000;
    });

    try {
      await expect(withDatabaseLock(driver, lock, work)).rejects.toMatchObject({
        name: 'LocalDataError',
        reason: 'locked',
      });
    } finally {
      holder.exec('ROLLBACK');
      holder.close();
    }

    expect(work).not.toHaveBeenCalled();
  });

  // ARQ-35: la espera medía con `Date.now`; atrasar la hora del sistema la estiraba sin tope.
  // Con `Date.now` no vencería nunca: el tope es el del test.
  it(
    'si la hora del sistema retrocede, la espera igual vence: el reloj no es Date.now',
    { timeout: 5000 },
    async () => {
      const driver = await loadSqliteDriver();
      const { lock } = folderWithBase();

      await withDatabaseLock(driver, lock, () => undefined);

      const holder = await openSqliteConnection(lock, { timeoutMs: 100 });
      const realDate = Date.now();
      const realPerformance = performance.now();
      let looks = 0;
      let ticks = 0;
      const work = vi.fn();

      holder.exec('BEGIN EXCLUSIVE');
      // Cada vez que se mira la hora del sistema, una hora atrás.
      vi.spyOn(Date, 'now').mockImplementation(() => {
        looks += 1;

        return realDate - looks * 3_600_000;
      });
      // El reloj monótono avanza 41 s cada vez que se mira: la espera de 40 s vence en la primera vuelta.
      vi.spyOn(performance, 'now').mockImplementation(() => {
        ticks += 1;

        return realPerformance + ticks * 41_000;
      });

      try {
        await expect(withDatabaseLock(driver, lock, work)).rejects.toMatchObject({
          name: 'LocalDataError',
          reason: 'locked',
        });
      } finally {
        vi.restoreAllMocks();
        holder.exec('ROLLBACK');
        holder.close();
      }

      expect(work).not.toHaveBeenCalled();
    },
  );

  // Un turno que no es una base de SQLite no se confunde con la base dañada, y no se espera 40 s por él.
  it('un archivo del turno dañado da unavailable enseguida, no damaged', async () => {
    const { lock } = folderWithBase();
    const work = vi.fn();

    writeFileSync(lock, 'x'.repeat(4096));

    const started = Date.now();

    await expect(withDatabaseLock(await loadSqliteDriver(), lock, work)).rejects.toMatchObject({
      name: 'LocalDataError',
      reason: 'unavailable',
    });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(work).not.toHaveBeenCalled();
  });

  it('otro error al pedirlo sale como vino', async () => {
    const lock = join(temporaryDataDirectory(), 'no-existe', '.turno-comprobantes.db');

    await expect(withDatabaseLock(await loadSqliteDriver(), lock, vi.fn())).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('esperar el turno para leer (ARQ-34)', () => {
  it('espera a que el otro lo suelte', async () => {
    const driver = await loadSqliteDriver();
    const { lock } = folderWithBase();

    await withDatabaseLock(driver, lock, () => undefined);

    const holder = await openSqliteConnection(lock, { timeoutMs: 100 });
    const order: string[] = [];

    holder.exec('BEGIN EXCLUSIVE');

    const released = setTimeout(300).then(() => {
      order.push('el otro lo suelta');
      holder.exec('ROLLBACK');
      holder.close();
    });

    await expect(waitForTurn(driver, lock)).resolves.toBe(true);
    order.push('sigue');
    await released;

    expect(order).toEqual(['el otro lo suelta', 'sigue']);
  });

  // Leer no crea nada: sin archivo del turno, nadie lo pidió nunca.
  it('sin el archivo del turno no espera ni lo crea', async () => {
    const { lock } = folderWithBase();

    await expect(waitForTurn(await loadSqliteDriver(), lock)).resolves.toBe(false);
    expect(existsSync(lock)).toBe(false);
  });
});

/**
 * En Windows, OneDrive o un antivirus pueden tener abierto el `-journal` del turno, que cada `BEGIN EXCLUSIVE` crea y
 * `ROLLBACK` borra (el turno es una base vacía). SQLite lo dice, después de sus propios reintentos, con
 * SQLITE_CANTOPEN (14), SQLITE_IOERR_ACCESS (3338) o SQLITE_IOERR_DELETE (2570). Se simula ese error en un driver real.
 */
describe('el -journal del turno tomado por otro programa en Windows', () => {
  const realPlatform = process.platform;

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: realPlatform });
  });

  function windowsError(errcode: number): Error {
    return Object.assign(new Error('unable to open database file'), { code: 'ERR_SQLITE_ERROR', errcode });
  }

  /** Un driver real cuyo `BEGIN EXCLUSIVE` falla con `errcode` las primeras `failures` veces. */
  async function driverFailingTurn(errcode: number, failures: number): Promise<SqliteDriver & { attempts: number }> {
    const real = await loadSqliteDriver();
    const driver = {
      attempts: 0,
      open: (path: string, options: Parameters<SqliteDriver['open']>[1]) => {
        const connection = real.open(path, options);

        return {
          ...connection,
          close: () => connection.close(),
          exec: (sql: string) => {
            if (sql === 'BEGIN EXCLUSIVE') {
              driver.attempts += 1;

              if (driver.attempts <= failures) {
                throw windowsError(errcode);
              }
            }

            connection.exec(sql);
          },
        };
      },
    };

    return driver;
  }

  it.each([14, 3338, 2570])('con el error %i, espera como si lo tuviera otro y después corre', async (errcode) => {
    Object.defineProperty(process, 'platform', { value: 'win32' });

    const driver = await driverFailingTurn(errcode, 3);

    await expect(withDatabaseLock(driver, folderWithBase().lock, () => 'corrió')).resolves.toBe('corrió');
    expect(driver.attempts).toBe(4);
  });

  it('si no lo suelta en el plazo del turno, locked sin correr nada', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' });

    const driver = await driverFailingTurn(14, Number.POSITIVE_INFINITY);
    const start = performance.now();
    let ticks = 0;
    const work = vi.fn();

    // 41 s más cada vez que se mira: la espera de 40 s vence en la primera vuelta.
    vi.spyOn(performance, 'now').mockImplementation(() => {
      ticks += 1;

      return start + ticks * 41_000;
    });

    await expect(withDatabaseLock(driver, folderWithBase().lock, work)).rejects.toMatchObject({
      name: 'LocalDataError',
      reason: 'locked',
    });
    expect(work).not.toHaveBeenCalled();
  });

  it('en Windows, otro error de SQLite (13, disco lleno) no es el -journal tomado: sale sin esperar', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' });

    const driver = await driverFailingTurn(13, Number.POSITIVE_INFINITY);

    await expect(withDatabaseLock(driver, folderWithBase().lock, vi.fn())).rejects.toMatchObject({ errcode: 13 });
    expect(driver.attempts).toBe(1);
  });

  it('fuera de Windows ese error sale como vino, sin esperar', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux' });

    const driver = await driverFailingTurn(14, Number.POSITIVE_INFINITY);

    await expect(withDatabaseLock(driver, folderWithBase().lock, vi.fn())).rejects.toMatchObject({ errcode: 14 });
    expect(driver.attempts).toBe(1);
  });
});
