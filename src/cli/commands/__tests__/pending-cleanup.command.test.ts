import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PENDING_BUSY_TIMEOUT_MS } from '../../../lib/time/times';
import type { PendingStore } from '../../../modules/pending/pending-store';
import type { SqlitePendingStoreOptions } from '../../../services/data';
import { pendingDatabaseFile } from '../../../testing/pending-database';

import { CAE, invoice, location, MINUTE, rowOf, rows, run, sent } from './pendientes.fixture';
import { batchArgs, FC, FE } from './pending-unsent.fixture';
import { authorizedNumbers, cutSale, emit, FAMILIES, NEXT, useRepeatedSales } from './repeated-sale.fixture';

/**
 * Emitir vacía los datos de los pendientes resueltos hace 30 días, sin haber abierto nunca `arcli pendientes`. Es
 * limpieza: va después de entregar lo emitido, una vez por corrida, y nada de lo que le pase se nota. Cuáles se vacían,
 * en pending-store.contract.test.ts; el asistente, en pending-cleanup.assistant.test.ts.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));

/** Lo que cambia el test al vaciar, en la cola de verdad, y lo que ya se había escrito cada vez. */
const cleaning = vi.hoisted(() => ({
  before: undefined as (() => void) | undefined,
  written: [] as string[],
}));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqlitePendingStore: (options: SqlitePendingStoreOptions): PendingStore => {
      const store = actual.openSqlitePendingStore(options);

      return {
        ...store,
        async emptyClosed() {
          cleaning.written.push(
            vi
              .mocked(process.stdout.write)
              .mock.calls.map(([chunk]) => String(chunk))
              .join(''),
          );
          cleaning.before?.();

          return store.emptyClosed();
        },
      };
    },
  };
});

useRepeatedSales();

afterEach(() => {
  cleaning.before = undefined;
  cleaning.written = [];
});

const DAY = 24 * 60 * MINUTE;
const SERVICES = [
  ['fc', FC],
  ['fe', FE],
] as const;

/** Uno que se resolvió hace `days`, en otro punto de venta que los que se emiten. */
const resolved = (days: number) =>
  sent(invoice(), {
    agoMs: days * DAY,
    events: [{ cae: CAE, fuente: 'respuesta', hecho: 'emitido', numero: 41 }],
  });

describe('emitir, sin haber abierto nunca los pendientes', () => {
  it.each(FAMILIES)('$name: vacía el resuelto hace 31 días', async ({ args, keepAssociated }) => {
    keepAssociated();

    const { id } = await resolved(31);
    const result = await emit(args);

    expect(result.code, result.stderr).toBe(0);
    expect(rowOf(id)).toMatchObject({ cae: CAE, entrada: null, numero: 41, receptor: null, solicitud: null });
    expect(rows()).toHaveLength(2);
    expect(rows()[1], 'el recién emitido').toMatchObject({ numero: NEXT, solicitud: expect.anything() as unknown });
  });

  it('el resuelto hace 29 días conserva sus datos', async () => {
    const { id } = await resolved(29);

    await emit(FC);

    expect(rowOf(id)).toMatchObject({ entrada: expect.anything() as unknown, solicitud: expect.anything() as unknown });
  });

  it('un lote: una sola vez, con el resultado de todos ya escrito', async () => {
    const { id } = await resolved(31);
    const { stdout } = await emit(batchArgs({}, {}, {}));

    expect(authorizedNumbers()).toHaveLength(3);
    expect(cleaning.written).toEqual([stdout]);
    expect(JSON.parse(stdout)).toHaveLength(3);
    expect(rowOf(id)).toMatchObject({ solicitud: null });
  });

  it.each(SERVICES)('%s: una vista previa no vacía nada', async (_name, args) => {
    await resolved(31);
    await run(...args, '--previsualizar', '--json');

    expect(cleaning.written).toEqual([]);
  });

  it('frenada porque una igual ya salió: no se emitió nada, así que tampoco', async () => {
    await cutSale(FC);
    await emit(FC);

    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(cleaning.written).toEqual([]);
  });
});

describe.each(SERVICES)('%s: si no se puede vaciar, la emisión sale igual y sin avisos', (_name, args) => {
  it('falla', async () => {
    const { id } = await resolved(31);

    cleaning.before = () => {
      throw new Error('falla al vaciar');
    };

    const result = await emit(args);

    expect(cleaning.written).toHaveLength(1);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toMatchObject({ avisos: [], numero: NEXT });
    expect(rowOf(id)).toMatchObject({ solicitud: expect.anything() as unknown });
  });

  it('la base está tomada por otro ARCLI: no se la espera', async () => {
    await resolved(31);

    let other: DatabaseSync | undefined;
    let started = 0;

    cleaning.before = () => {
      other = new DatabaseSync(pendingDatabaseFile(location()));
      other.exec('BEGIN IMMEDIATE');
      started = performance.now();
    };

    try {
      const result = await emit(args);

      expect(performance.now() - started).toBeLessThan(PENDING_BUSY_TIMEOUT_MS / 2);
      expect(other).toBeDefined();
      expect(result).toMatchObject({ code: 0, stderr: '' });
    } finally {
      other?.close();
    }
  });
});
