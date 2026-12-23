import { describe, expect, it, vi } from 'vitest';

import { billingRequest, emissionPending } from '../../../modules/pending/__tests__/pending-store.fixtures';
import type { PendingStore } from '../../../modules/pending/pending-store';
import { openSqlitePendingStore, type SqlitePendingStoreOptions } from '../../../services/data';
import { readPendingRows } from '../../../testing/pending-database';
import { stripAnsi } from '../../../ui';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { dataDirectory } from '../../data-directory';
import { runInteractiveMode } from '../interactive-mode';

import { EMIT, expectFinished, runAssistant, useOnePathFixture } from './one-path.fixture';
import type { Steps } from './one-path.prompts';
import { BATCH_FILE, EXIT, fileSteps, FLOWS, useInputFiles } from './pending-flows.fixture';

/**
 * Emitir desde el asistente también vacía los datos de los pendientes resueltos hace 30 días, en cada flujo que emite y
 * sin haber abierto los pendientes. Lo demás, en pending-cleanup.command.test.ts.
 */
vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../prompts', async (original) =>
  (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>()),
);
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());
vi.mock('../../../modules/parameters/health', () => ({ checkArcaHealth: vi.fn(async () => 'funcionando') }));
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));
vi.mock('../batch-review', () => ({
  reviewBatch: vi.fn(async () => [1, 2]),
  reviewBatchResult: vi.fn(async () => undefined),
}));

const cleaning = vi.hoisted(() => ({ calls: 0, fails: false }));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqlitePendingStore: (options: SqlitePendingStoreOptions): PendingStore => {
      const store = actual.openSqlitePendingStore(options);

      return {
        ...store,
        async emptyClosed() {
          cleaning.calls += 1;

          if (cleaning.fails) {
            throw new Error('falla al vaciar');
          }

          return store.emptyClosed();
        },
      };
    },
  };
});

const profile = useOnePathFixture();

useInputFiles();

const CAE = '76999999999999';
const DAY = 24 * 60 * 60 * 1000;
const location = () => ({ cuit: PROFILE_CUIT, dataDirectory: dataDirectory(), environment: 'testing' }) as const;
const old = () => readPendingRows(location()).find(({ cae }) => cae === CAE);

/** Uno resuelto hace 31 días, en otro punto de venta. */
async function resolved(): Promise<void> {
  const store = openSqlitePendingStore({
    ...location(),
    clock: { now: () => new Date(Date.now() - 31 * DAY) },
    onRecovered: () => undefined,
    onTablesRestored: () => undefined,
    version: '0.0.0-test',
  });
  const pending = await store.create(emissionPending(billingRequest()));

  await store.record(pending, { cae: CAE, fuente: 'respuesta', hecho: 'emitido', numero: 41 });
  expect(old()).toMatchObject({ solicitud: expect.anything() as unknown });
}

async function emitWith(steps: Steps, after: Steps = []): Promise<string> {
  cleaning.calls = 0;

  const all = [...steps, ...after, EXIT];
  const run = await runAssistant(() => runInteractiveMode({}), { steps: all });

  expectFinished(run, all);
  expect(run.exitCode).toBe(0);
  expect(cleaning.calls, 'una vez por corrida').toBe(1);

  return stripAnsi(run.after.join('') + profile.stderr);
}

const EMITTING = [
  ...FLOWS.map(([name, flow]) => {
    const steps = () => (flow.steps().at(-1)?.[0] === EMIT[0] ? flow.steps() : [...flow.steps(), EMIT]);

    // Con el CUIT de un cliente nuevo, después de emitir ofrece guardarlo.
    const after: Steps = flow.atajo === 'fcea' ? [[/Guardamos a CUIT/, 'No']] : [];

    return { after, name, prepare: flow.prepare, steps };
  }),
  {
    after: [],
    name: 'Cargar un archivo con un lote',
    prepare: undefined,
    steps: () => [...fileSteps(BATCH_FILE), EMIT] as Steps,
  },
];

describe('emitir en el asistente', () => {
  it.each(EMITTING)('$name: vacía el resuelto hace 31 días', async ({ after, prepare, steps }) => {
    cleaning.fails = false;
    prepare?.();
    await resolved();
    await emitWith(steps(), after);

    expect(old()).toMatchObject({ entrada: null, numero: 41, solicitud: null });
  });

  it('si falla, no se nota', async () => {
    const [{ steps }] = EMITTING as [(typeof EMITTING)[number]];

    cleaning.fails = true;
    await resolved();

    expect(await emitWith(steps())).not.toMatch(/falla al vaciar|datos locales/i);
    expect(old()).toMatchObject({ solicitud: expect.anything() as unknown });
  });
});
