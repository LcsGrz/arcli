import { describe, expect, it, vi } from 'vitest';

import { memoryClientStore } from '../../../testing/client-stores';
import { resolveBillingInputPlan } from '../../billing/billing.input-plan';
import { lookupBillingSavedClients } from '../../billing/billing.saved-client';
import { lookupExportSavedClient } from '../../export/export.saved-client';
import { findClient } from '../client-actions';

import { companyClient, foreignClient } from './client-store.fixtures';

/** La referencia de `--cliente` y de la clave `cliente`, con la misma tabla en las dos familias. */

const NOW = new Date('2026-11-11T15:00:00Z');

interface Written {
  readonly file?: string;
  readonly flag?: string;
}

type LinkOf = (written: Written, find: (ref: string) => void) => Promise<string | undefined>;

const billingLink: LinkOf = async ({ file, flag }, onFind) => {
  const store = memoryClientStore([
    companyClient({ alias: 'uno' }),
    companyClient({ alias: 'dos', numeroDocumento: '30500010912' }),
  ]);
  const flags = { cliente: flag };
  const source = { cliente: file, concepto: 'servicios', montoTotal: 1000 };
  const savedClients = await lookupBillingSavedClients({
    find: (ref) => {
      onFind(ref);
      return findClient(store, ref);
    },
    flags,
    padron: false,
    source,
  });
  const { inputs } = resolveBillingInputPlan({
    defaults: { defaultIvaCondition: 'consumidor-final' },
    flags,
    now: NOW,
    savedClients,
    shortcut: 'fc',
    source,
  });

  return inputs[0]?.savedClient?.alias;
};

// Hasta la búsqueda: con otro `cliente` en el archivo, la E después dice que son dos receptores.
const exportLink: LinkOf = async ({ file, flag }, onFind) => {
  const store = memoryClientStore([foreignClient({ alias: 'uno' }), foreignClient({ alias: 'dos', nombre: 'Otra' })]);
  const savedClient = await lookupExportSavedClient({
    file: { cliente: file },
    find: (ref) => {
      onFind(ref);
      return findClient(store, ref);
    },
    flags: { cliente: flag },
  });

  return savedClient?.kind === 'saved' ? savedClient.client.alias : undefined;
};

describe.each([
  ['A, B y C', billingLink],
  ['E', exportLink],
])('la referencia al cliente guardado en %s', (_family, linkOf) => {
  it.each<[string, Written, string]>([
    ['la del flag', { flag: 'uno' }, 'uno'],
    ['la del archivo', { file: 'dos' }, 'dos'],
    ['el flag gana al archivo', { file: 'dos', flag: 'uno' }, 'uno'],
    ['un flag en blanco no elige: va la del archivo', { file: 'dos', flag: '  ' }, 'dos'],
    ['sin los blancos de los costados, en el flag', { flag: ' uno ' }, 'uno'],
    ['sin los blancos de los costados, en el archivo', { file: ' dos ' }, 'dos'],
  ])('%s', async (_case, written, expected) => {
    const find = vi.fn();

    expect(await linkOf(written, find)).toBe(expected);
    expect(find.mock.calls).toEqual([[expected]]);
  });

  it.each<[string, Written]>([
    ['sin ninguna', {}],
    ['con las dos en blanco', { file: ' ', flag: '' }],
  ])('%s no se busca nada', async (_case, written) => {
    const find = vi.fn();

    expect(await linkOf(written, find)).toBeUndefined();
    expect(find).not.toHaveBeenCalled();
  });
});
