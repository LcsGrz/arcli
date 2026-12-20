import { describe, expect, it, vi } from 'vitest';

import { memoryClientStore } from '../../../testing/client-stores';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import { editClient } from '../client-actions';
import { findSameForeignClient } from '../client-country';
import type { ClientPadronOptions } from '../client-padron';
import type { ClientData, StoredClient } from '../client-store';
import { createClientSaver, lookupClientToOffer, saveReceiverAsClient } from '../client-to-save';
import { describeClientSaveReport } from '../client-warnings.presenter';
import { serializeClientResult } from '../clients.presenter';

import { foreignClient } from './client-store.fixtures';

/**
 * Los clientes del exterior (decidido el 17/12): guardar con y sin CUIT del país es el mismo cliente, en los dos
 * sentidos, y el que no lo tenía se completa; cambiar el país borra el CUIT del país anterior.
 */

const padron: ClientPadronOptions = {
  clock: { now: () => new Date('2026-12-17T15:00:00.000Z') },
  enabled: false,
  environment: 'testing',
  gateway: () => ({ getTaxpayer: vi.fn() }),
};

const stored = (data: ClientData, id: string) => ({ ...data, createdAt: '', id, updatedAt: '' }) as StoredClient;

/** Un cliente del exterior sin ID impositivo: se reconoce por el nombre. */
const WITHOUT_CUIT: ClientData = { alias: 'globex', domicilio: '1 Main St', nombre: 'Globex Corp.', pais: 212 };
const COUNTRY_CUIT = '55000002126';

describe('findSameForeignClient: el CUIT del país en los dos sentidos', () => {
  it('el guardado sin CUIT del país es el mismo que el receptor con él, y al revés', () => {
    const withoutCuit = stored(WITHOUT_CUIT, 'a');
    const withCuit = stored({ ...WITHOUT_CUIT, cuitPais: COUNTRY_CUIT }, 'b');
    const receiver = { nombre: 'globex corp.', pais: 212 };

    expect(findSameForeignClient([withoutCuit], { ...receiver, cuitPais: COUNTRY_CUIT })).toBe(withoutCuit);
    expect(findSameForeignClient([withCuit], receiver)).toBe(withCuit);
  });

  it('con el duplicado de antes (uno sin CUIT del país y otro con él), gana el del mismo CUIT del país', () => {
    const withoutCuit = stored(WITHOUT_CUIT, 'a');
    const withCuit = stored({ ...WITHOUT_CUIT, cuitPais: COUNTRY_CUIT }, 'b');

    expect(
      findSameForeignClient([withoutCuit, withCuit], { cuitPais: COUNTRY_CUIT, nombre: 'Globex Corp.', pais: 212 }),
    ).toBe(withCuit);
    expect(findSameForeignClient([withoutCuit, withCuit], { nombre: 'Globex Corp.', pais: 212 })).toBe(withoutCuit);
  });

  it('con CUIT del país distinto en los dos, no es el mismo', () => {
    const withCuit = stored({ ...WITHOUT_CUIT, cuitPais: COUNTRY_CUIT }, 'b');

    expect(findSameForeignClient([withCuit], { cuitPais: '50000000000', nombre: 'Globex Corp.', pais: 212 })).toBe(
      undefined,
    );
  });
});

describe('guardar con CUIT del país un cliente guardado sin él', () => {
  it('--guardar-cliente: es el mismo cliente y se le suma el CUIT del país, sin crear otro', async () => {
    const store = memoryClientStore([WITHOUT_CUIT]);
    const result = await saveReceiverAsClient(store, {
      cuitPais: COUNTRY_CUIT,
      domicilio: '1 Main St',
      nombre: 'Globex Corp.',
      pais: 212,
    });

    expect(result).toMatchObject({ client: { cuitPais: COUNTRY_CUIT, id: 'cliente-1' }, kind: 'already-saved' });
    expect(store.created).toEqual([]);
    expect(store.updates).toEqual([{ changes: { cuitPais: COUNTRY_CUIT }, id: 'cliente-1' }]);
    expect((await store.list()).map((client) => client.cuitPais)).toEqual([COUNTRY_CUIT]);
  });

  it('el aviso dice que se sumó el CUIT del país', async () => {
    const clients = memoryClientStore([WITHOUT_CUIT]);
    const save = await createClientSaver({
      clients,
      vouchers: memoryVoucherRecordStore([{ cae: '1' } as StoredVoucherRecord]),
    })(() => ({ cuitPais: COUNTRY_CUIT, nombre: 'Globex Corp.', pais: 212 }), '1');

    expect(describeClientSaveReport(save)).toEqual([
      'Ya es tu cliente globex: no se guardó de nuevo; se le sumó el CUIT del país. Para cambiar sus datos: `arcli clientes editar globex`.',
    ]);
  });

  it('el guardado que ya tiene CUIT del país no se toca (P1)', async () => {
    const store = memoryClientStore([{ ...WITHOUT_CUIT, cuitPais: COUNTRY_CUIT }]);
    const result = await saveReceiverAsClient(store, { nombre: 'Globex Corp.', pais: 212 });

    expect(result).toMatchObject({ kind: 'already-saved' });
    expect(store.updates).toEqual([]);
  });

  it('si completarlo falla, sigue siendo el mismo cliente: no se crea otro ni falla el guardado', async () => {
    const store = memoryClientStore([WITHOUT_CUIT]);
    const result = await saveReceiverAsClient(
      { ...store, update: () => Promise.reject(new Error('database is locked')) },
      { cuitPais: COUNTRY_CUIT, nombre: 'Globex Corp.', pais: 212 },
    );

    expect(result).toMatchObject({ client: { alias: 'globex' }, kind: 'already-saved' });
    expect(result.kind === 'already-saved' && result.client.cuitPais).toBeUndefined();
    expect(store.created).toEqual([]);
  });

  it('el asistente lo reconoce como guardado: no ofrece guardarlo otra vez', async () => {
    const store = memoryClientStore([WITHOUT_CUIT]);

    expect(
      await lookupClientToOffer(store, { cuitPais: COUNTRY_CUIT, nombre: 'Globex Corp.', pais: 212 }),
    ).toMatchObject({ kind: 'read', saved: { alias: 'globex' } });
  });
});

describe('cambiar el país de un cliente del exterior', () => {
  it('sin CUIT del país nuevo, se borra el del país anterior y se avisa', async () => {
    const store = memoryClientStore([foreignClient()]);
    const result = await editClient(store, 'acme-us', { paisDestino: '203' }, { padron });

    expect(result.client).toMatchObject({ pais: 203 });
    expect(result.client.cuitPais).toBeUndefined();
    expect(store.updates).toEqual([{ changes: { cuitPais: null, pais: 203 }, id: 'cliente-1' }]);
    expect(serializeClientResult(result)).toMatchObject({
      avisos: ['Se borró el CUIT del país 55-00000212-6: era del país anterior.'],
      exterior: { cuitPais: null, pais: 203 },
    });
  });

  it('con el CUIT del país nuevo, queda ese', async () => {
    const store = memoryClientStore([foreignClient()]);
    const result = await editClient(store, 'acme-us', { cuitPais: '50000000000', paisDestino: '203' }, { padron });

    expect(result.client).toMatchObject({ cuitPais: '50000000000', pais: 203 });
    expect(result.warnings).toEqual([]);
  });

  it('el mismo país (por código o por nombre) no borra nada', async () => {
    const store = memoryClientStore([foreignClient()]);
    const countries = vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]);

    await editClient(store, 'acme-us', { paisDestino: '212' }, { padron });
    const byName = await editClient(store, 'acme-us', { paisDestino: 'Estados Unidos' }, { countries, padron });

    expect(byName.client.cuitPais).toBe(foreignClient().cuitPais);
    expect(byName.warnings).toEqual([]);
  });

  it('el ID impositivo no cambia: es del cliente', async () => {
    const store = memoryClientStore([foreignClient()]);
    const result = await editClient(store, 'acme-us', { paisDestino: '203' }, { padron });

    expect(result.client.idImpositivo).toBe(foreignClient().idImpositivo);
  });
});

/** Decidido el 20/12: el ID impositivo en uno solo de los dos no los distingue, como el CUIT del país. */
describe('el ID impositivo en uno solo de los dos', () => {
  const TAX_ID = '98-7654321';

  it('findSameForeignClient: el guardado sin ID es el mismo que el receptor con él, y al revés', () => {
    const withoutId = stored(WITHOUT_CUIT, 'a');
    const withId = stored({ ...WITHOUT_CUIT, idImpositivo: TAX_ID }, 'b');

    expect(findSameForeignClient([withoutId], { idImpositivo: TAX_ID, nombre: 'Globex Corp.', pais: 212 })).toBe(
      withoutId,
    );
    expect(findSameForeignClient([withId], { nombre: 'globex corp.', pais: 212 })).toBe(withId);
  });

  it('con ID distinto en los dos, son dos clientes aunque tengan el mismo nombre', () => {
    const withId = stored({ ...WITHOUT_CUIT, idImpositivo: TAX_ID }, 'b');

    expect(findSameForeignClient([withId], { idImpositivo: '11-1111111', nombre: 'Globex Corp.', pais: 212 })).toBe(
      undefined,
    );
  });

  it('--guardar-cliente de la E: se le suma el ID impositivo que no tenía, sin crear otro, y el aviso lo dice', async () => {
    const clients = memoryClientStore([WITHOUT_CUIT]);
    const save = await createClientSaver({
      clients,
      vouchers: memoryVoucherRecordStore([{ cae: '1' } as StoredVoucherRecord]),
    })(() => ({ domicilio: '1 Main St', idImpositivo: TAX_ID, nombre: 'Globex Corp.', pais: 212 }), '1');

    expect(clients.created).toEqual([]);
    expect(clients.updates).toEqual([{ changes: { idImpositivo: TAX_ID }, id: 'cliente-1' }]);
    expect(describeClientSaveReport(save)).toEqual([
      'Ya es tu cliente globex: no se guardó de nuevo; se le sumó el ID impositivo. Para cambiar sus datos: `arcli clientes editar globex`.',
    ]);
  });

  it('con el CUIT del país y el ID impositivo que le faltaban, se suman los dos', async () => {
    const clients = memoryClientStore([WITHOUT_CUIT]);
    const save = await createClientSaver({
      clients,
      vouchers: memoryVoucherRecordStore([{ cae: '1' } as StoredVoucherRecord]),
    })(() => ({ cuitPais: COUNTRY_CUIT, idImpositivo: TAX_ID, nombre: 'Globex Corp.', pais: 212 }), '1');

    expect(clients.updates).toEqual([{ changes: { cuitPais: COUNTRY_CUIT, idImpositivo: TAX_ID }, id: 'cliente-1' }]);
    expect(describeClientSaveReport(save)).toEqual([
      'Ya es tu cliente globex: no se guardó de nuevo; se le sumaron el CUIT del país y el ID impositivo. Para cambiar sus datos: `arcli clientes editar globex`.',
    ]);
  });

  it('el receptor sin ID y el guardado con él: es el mismo, no se toca', async () => {
    const store = memoryClientStore([{ ...WITHOUT_CUIT, idImpositivo: TAX_ID }]);
    const result = await saveReceiverAsClient(store, { nombre: 'Globex Corp.', pais: 212 });

    expect(result).toMatchObject({ kind: 'already-saved' });
    expect(store.updates).toEqual([]);
    expect(store.created).toEqual([]);
  });
});
