import { afterEach, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../../modules/local-data/local-data-error';
import type { SqliteVoucherRecordStoreOptions } from '../../../services/data';
import { arca } from '../../commands/__tests__/pendientes.fixture';
import { arcaLedger, FE, savedState, unconfirmed } from '../../commands/__tests__/pendientes.reintentar.fixture';

import { leave, openAssistant, seenText, sentByAssistant, until, usePendingAssistant } from './pending-menu.fixture';

/**
 * Una E que ya estaba emitida, con las tablas de WSFEX caídas y sin poder guardarla en esta computadora: el asistente
 * avisa lo mismo que con las tablas andando, la verifique al abrir o al emitirla. El comando, en
 * pendientes.reintentar.avisos.test.ts.
 */
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn() }));

const local = vi.hoisted(() => ({ fails: false }));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: SqliteVoucherRecordStoreOptions) => {
      const store = actual.openSqliteVoucherRecordStore(options);

      return {
        ...store,
        save: (...args: Parameters<typeof store.save>) =>
          local.fails ? Promise.reject(new LocalDataError('disk-full', 'base falsa: disk-full')) : store.save(...args),
      };
    },
  };
});

usePendingAssistant();

afterEach(() => {
  local.fails = false;
});

const down = { corta: () => undefined };

/** Todo lo que hay que saber de ella, con su CAE. */
async function expectTold(): Promise<void> {
  await until(() => expect(seenText()).toMatch(/no se pudo guardar en esta computadora: no hay lugar en el disco/));
  expect(seenText()).toContain(arcaLedger().authorizations[0]?.cae);
  expect(seenText()).toMatch(/Ya estaba emitido de un envío anterior/);
  expect(seenText()).toMatch(/el cliente que habías pedido guardar no se guardó/);
  expect(sentByAssistant()).toEqual([]);
}

it('al verificarla cuando se abre', async () => {
  const pending = await unconfirmed([...FE, '--guardar-cliente', 'acme'], { arrives: true });

  local.fails = true;
  arca().respond((operation) => (operation.startsWith('FEXGetPARAM') ? down : undefined));
  await openAssistant();
  await expectTold();
  await until(() => expect(savedState(pending)[0]).toBe('emitido'));
  await leave();
});
