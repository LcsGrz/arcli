import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../../modules/local-data/local-data-error';
import type { PendingStore } from '../../../modules/pending/pending-store';
import type { SqlitePendingStoreOptions, SqliteVoucherRecordStoreOptions } from '../../../services/data';

import { arca, plain, type Run } from './pendientes.fixture';
import {
  arcaLedger,
  FC,
  FE,
  jsonOf,
  outcomesOf,
  reintentar,
  type RetryJson,
  unconfirmed,
  useRetryCommand,
} from './pendientes.reintentar.fixture';

/**
 * Lo que se avisa al reintentar uno que ya estaba emitido: que no se guardó en esta computadora, que no se pudo cerrar su
 * pendiente y lo del cliente que se había pedido guardar. Con las tablas de WSFEX caídas no se puede armar el comprobante
 * para mostrarlo, y se avisa lo mismo. El asistente, en pending-notices.assistant.test.ts.
 */
const local = vi.hoisted(() => ({ fails: false }));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();
  const failing = (reason: 'disk-full' | 'locked') =>
    Promise.reject(new LocalDataError(reason, `base falsa: ${reason}`));

  return {
    ...actual,
    openSqlitePendingStore: (options: SqlitePendingStoreOptions): PendingStore => {
      const store = actual.openSqlitePendingStore(options);

      return {
        ...store,
        record: (ref, event) =>
          local.fails && event.hecho === 'emitido' ? failing('locked') : store.record(ref, event),
      };
    },
    openSqliteVoucherRecordStore: (options: SqliteVoucherRecordStoreOptions) => {
      const store = actual.openSqliteVoucherRecordStore(options);

      return {
        ...store,
        save: (...args: Parameters<typeof store.save>) => (local.fails ? failing('disk-full') : store.save(...args)),
      };
    },
  };
});

useRetryCommand();

beforeEach(() => {
  local.fails = false;
});

afterEach(() => {
  local.fails = false;
});

const NOT_SAVED = /no se pudo guardar en esta computadora: no hay lugar en el disco/;
const NOT_CLOSED = /quedó anotado como pendiente/;
const NOT_SAVED_CLIENT = /el cliente que habías pedido guardar no se guardó/;
const ALREADY = /Ya estaba emitido de un envío anterior/;

/** La misma E, por otro total: una igual a otra que sigue pendiente no se manda. */
const exportSale = (total: number) => [
  ...FE.map((arg) => (arg.startsWith('Consultoría') ? `Consultoría|1|${total}` : arg)),
  ...['--guardar-cliente', 'acme'],
];

interface Scenario {
  readonly flags?: readonly string[];
  /** Si contestan las tablas de WSFEX. */
  readonly tables: boolean;
  /** No se puede guardar el comprobante ni cerrar su pendiente. */
  readonly unsaved: boolean;
}

/** Reintenta esa venta, que ya estaba en ARCA. */
async function retried(args: readonly string[], { flags = [], tables, unsaved }: Scenario): Promise<Run> {
  const { id } = await unconfirmed(args, { arrives: true });
  const before = arcaLedger().received.length;

  local.fails = unsaved;

  if (!tables) {
    arca().respond((operation) => (operation.startsWith('FEXGetPARAM') ? { corta: () => undefined } : undefined));
  }

  const result = await reintentar(id, ...flags);

  arca().respond(() => undefined);
  local.fails = false;
  expect(arcaLedger().received, 'no se manda de nuevo').toHaveLength(before);
  expect(result.code, result.stderr).toBe(0);

  return result;
}

/** Una E con las tablas andando y otra con las tablas caídas. */
async function withAndWithoutTables(options: Omit<Scenario, 'tables'>) {
  return {
    down: await retried(exportSale(1500), { ...options, tables: false }),
    up: await retried(exportSale(1600), { ...options, tables: true }),
  };
}

/** Sin lo que cambia de una venta a la otra: el número, el CAE y el total. */
const comparable = (text: string) => plain(text).replace(/[\d.,-]*\d/g, '#');
const noticesOf = (value: unknown) => (value as { readonly avisos: readonly string[] }).avisos;

/** Todos los avisos del `--json`, los del comprobante y los de arriba, sin decir de cuál son. */
const allNotices = (json: RetryJson) =>
  [...json.resultados.flatMap(({ comprobante }) => (comprobante ? noticesOf(comprobante) : [])), ...noticesOf(json)]
    .map((notice) => comparable(notice).replace(/^Factura de exportación E #[.:] /, ''))
    .sort();

describe.each([
  ['guardada y cerrada', false],
  ['sin poder guardarla ni cerrarla', true],
])('una E que ya estaba emitida, %s: con las tablas caídas avisa lo mismo', (_name, unsaved) => {
  it('en texto', async () => {
    const { down, up } = await withAndWithoutTables({ unsaved });

    expect(comparable(down.stdout)).toBe(comparable(up.stdout));
    expect(comparable(down.stderr)).toBe(comparable(up.stderr));
    expect(plain(down.stdout)).toContain(arcaLedger().authorizations[0]?.cae);
    expect(plain(down.stderr)).toMatch(ALREADY);
    expect(plain(down.stderr)).toMatch(NOT_SAVED_CLIENT);
    expect(NOT_SAVED.test(plain(down.stderr))).toBe(unsaved);
    expect(NOT_CLOSED.test(plain(down.stderr))).toBe(unsaved);
  });

  it('en --json', async () => {
    const { down, up } = await withAndWithoutTables({ flags: ['--json'], unsaved });
    const json = jsonOf(down);
    const notices = allNotices(json);

    expect(outcomesOf(json)).toEqual(['ya-emitido']);
    // Sin las tablas no se puede armar, como siempre: los avisos van arriba.
    expect(json.resultados[0]).toMatchObject({ cae: arcaLedger().authorizations[0]?.cae, comprobante: null });
    expect(notices).toEqual(allNotices(jsonOf(up)));
    expect(notices.join(' ')).toMatch(ALREADY);
    expect(NOT_SAVED.test(notices.join(' '))).toBe(unsaved);
    expect(comparable(down.stderr)).toBe(comparable(up.stderr));
  });
});

it('con las tablas andando el --json no cambia: los avisos del comprobante van adentro', async () => {
  const json = jsonOf(await retried(exportSale(1500), { flags: ['--json'], tables: true, unsaved: true }));
  const own = noticesOf(json.resultados[0]?.comprobante).join(' ');

  expect(own).toMatch(ALREADY);
  expect(own).toMatch(NOT_SAVED);
  expect(noticesOf(json)).toEqual([expect.stringMatching(NOT_SAVED_CLIENT)]);
});

it('una C no usa esas tablas: avisa igual', async () => {
  const { stderr } = await retried(FC, { tables: false, unsaved: true });

  expect(plain(stderr)).toMatch(ALREADY);
  expect(plain(stderr)).toMatch(NOT_SAVED);
});
