import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reportCliError, shouldPrintErrorAsJson } from '../error-output';
import { LOCAL_RECORDS_BUSY_TEXT } from '../local-records';
import { createProgram } from '../program';
import { startSpinner } from '../spinner';

import { runCli, useConfigKeysFixture } from './config-keys.fixture';
import { CUIT } from './local-data-seed.fixture';

/**
 * DATOS-1, revisión de #356: con la base tomada, describirla reintenta hasta unos 30 s. `arcli datos` y el plan de
 * `datos restaurar` lo muestran con el spinner de `consultar` (`LOCAL_RECORDS_BUSY_TEXT`), que se detiene antes de la
 * salida; con `--json`, sin spinner. La espera de verdad (una base tomada) la prueba describe-voucher-database.test.ts:
 * acá el adaptador avisa `onWaiting` y sigue.
 */

const events: string[] = [];

vi.mock('../spinner', async (original) => ({
  ...(await original<typeof import('../spinner')>()),
  startSpinner: vi.fn((text: string) => {
    events.push(`spinner: ${text}`);

    return { stop: () => events.push('stop') };
  }),
}));

const BACKUP = {
  createdAt: '2026-11-26T15:00:00.000Z',
  kind: 'daily',
  path: '/ficticia/copias/comprobantes-2026-11-26-120000.db',
  sizeBytes: 2048,
} as const;

vi.mock('../../services/data', async (original) => {
  const actual = await original<typeof import('../../services/data')>();
  const waiting = (options: { readonly onWaiting?: () => void }) => {
    options.onWaiting?.();
    options.onWaiting?.();
  };

  return {
    ...actual,
    describeClientDatabase: async (options: Parameters<typeof actual.describeClientDatabase>[0]) => {
      waiting(options);

      return { clients: 0, exists: false, setAside: [] };
    },
    listVoucherBackups: async () => [BACKUP],
    restoreVoucherBackup: async () => ({ restoredFrom: BACKUP.path }),
    describeVoucherDatabase: async (options: Parameters<typeof actual.describeVoucherDatabase>[0]) => {
      waiting(options);

      return { exists: false, setAside: [], vouchers: 0 };
    },
  };
});

useConfigKeysFixture();

async function run(...args: readonly string[]): Promise<number> {
  const argv = ['node', 'arcli', ...args];
  const spies = [process.stdout, process.stderr].map((stream) =>
    vi.spyOn(stream, 'write').mockImplementation(() => {
      events.push('salida');

      return true;
    }),
  );

  process.exitCode = undefined;

  try {
    await createProgram().parseAsync(argv);
  } catch (error) {
    process.exitCode = reportCliError(error, shouldPrintErrorAsJson(argv));
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }

  return Number(process.exitCode ?? 0);
}

beforeEach(async () => {
  expect((await runCli('config', 'establecer', 'cuit', CUIT)).code).toBe(0);
  events.length = 0;
});

afterEach(() => {
  vi.mocked(startSpinner).mockClear();
});

describe('la base tomada en arcli datos (DATOS-1)', () => {
  it('arranca un solo spinner con el texto de la base tomada y lo detiene antes de la salida', async () => {
    expect(await run('datos', '--testing')).toBe(0);

    expect(events.filter((event) => event !== 'salida')).toEqual([`spinner: ${LOCAL_RECORDS_BUSY_TEXT}`, 'stop']);
    expect(events.indexOf('stop')).toBeLessThan(events.indexOf('salida'));
  });

  it('con --json no hay spinner', async () => {
    expect(await run('datos', '--json')).toBe(0);

    expect(startSpinner).not.toHaveBeenCalled();
  });

  it('el plan de datos restaurar también, antes de restaurar y de la salida', async () => {
    expect(await run('datos', 'restaurar', 'ultima', '--testing', '--reemplazar')).toBe(0);

    expect(events.filter((event) => event !== 'salida')).toEqual([`spinner: ${LOCAL_RECORDS_BUSY_TEXT}`, 'stop']);
    expect(events.indexOf('stop')).toBeLessThan(events.indexOf('salida'));
  });
});
