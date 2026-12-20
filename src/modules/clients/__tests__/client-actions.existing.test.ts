import { describe, expect, it, vi } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { memoryClientStore } from '../../../testing/client-stores';
import type { PadronGateway } from '../../padron/padron';
import { addClient } from '../client-actions';
import type { ClientPadronOptions } from '../client-padron';

import { companyClient, foreignClient } from './client-store.fixtures';

/**
 * Agregar un cliente que ya está guardado, en el núcleo: uno del exterior repetido (mismo país y el mismo ID impositivo
 * o, sin él, el mismo nombre) es el mismo cliente, como uno local con el mismo documento, y `addClient` no lo duplica:
 * corta con `CLIENT_ALREADY_EXISTS` y dice cómo actualizarlo. Lo que se pregunta en una terminal es de quien llama
 * (clientes.agregar-existente.test.ts y el asistente). Un cliente del exterior que no es el mismo se guarda como hasta
 * ahora. Datos ficticios.
 */

async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('no falló');
}

function padron(): ClientPadronOptions {
  const gateway: PadronGateway = { getTaxpayer: vi.fn(async () => null) };

  return {
    clock: { now: () => new Date('2026-12-19T15:00:00.000Z') },
    enabled: true,
    environment: 'testing',
    gateway: () => gateway,
  };
}

/** La tabla de países de ARCA, para un país escrito por nombre. */
const countries = () => vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]);

describe('addClient con un cliente del exterior que ya está guardado', () => {
  it('el mismo país y el mismo ID impositivo, escrito con espacios y en minúsculas: CLIENT_ALREADY_EXISTS, sin guardar otro', async () => {
    const store = memoryClientStore([foreignClient()]);
    const error = await failureOf(() =>
      addClient(
        store,
        { idImpositivo: 'us 000 test', nombre: 'Acme Incorporated', paisDestino: '212' },
        { padron: padron() },
      ),
    );

    expect(error).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS' });
    expect(error.sugerencia).toContain('`arcli clientes editar acme-us`');
    expect(store.created).toEqual([]);
  });

  it('el mismo país y el mismo nombre, sin ID impositivo en ninguno: CLIENT_ALREADY_EXISTS, sin guardar otro', async () => {
    const store = memoryClientStore([foreignClient({ alias: undefined, idImpositivo: undefined })]);
    const error = await failureOf(() =>
      addClient(store, { nombre: 'ACME INC.', paisDestino: '212', telefono: '+1 305 555 0100' }, { padron: padron() }),
    );

    expect(error).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS' });
    // Sin alias, la lista no da con qué nombrarlo: la sugerencia lleva su id.
    expect(error.sugerencia).toContain('`arcli clientes editar cliente-1`');
    expect(store.created).toEqual([]);
  });

  it('el país escrito por nombre, que es el guardado con el nombre de ARCA: CLIENT_ALREADY_EXISTS', async () => {
    const store = memoryClientStore([
      foreignClient({ extras: { 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' } } }),
    ]);
    const error = await failureOf(() =>
      addClient(
        store,
        { idImpositivo: 'US-000-TEST', nombre: 'Acme Inc.', paisDestino: 'Estados Unidos' },
        { countries: countries(), padron: padron() },
      ),
    );

    expect(error).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS' });
    expect(store.created).toEqual([]);
  });

  it('el mismo nombre en otro país no es el mismo cliente: se guarda', async () => {
    const store = memoryClientStore([foreignClient({ alias: undefined, idImpositivo: undefined })]);

    await addClient(store, { nombre: 'Acme Inc.', paisDestino: '203' }, { padron: padron() });

    expect(store.created).toEqual([expect.objectContaining({ nombre: 'Acme Inc.', pais: 203 })]);
  });

  it('el mismo nombre y país con otro ID impositivo no es el mismo cliente: se guarda', async () => {
    const store = memoryClientStore([foreignClient()]);

    await addClient(
      store,
      { idImpositivo: 'US-999-TEST', nombre: 'Acme Inc.', paisDestino: '212' },
      { padron: padron() },
    );

    expect(store.created).toEqual([expect.objectContaining({ idImpositivo: 'US-999-TEST', pais: 212 })]);
  });
});

describe('addClient con el ID impositivo en uno solo de los dos (decidido el 20/12)', () => {
  it('el guardado sin ID y el nuevo con ID, mismo país y nombre: CLIENT_ALREADY_EXISTS', async () => {
    const store = memoryClientStore([foreignClient({ idImpositivo: undefined })]);
    const error = await failureOf(() =>
      addClient(store, { idImpositivo: 'US-1', nombre: 'Acme Inc.', paisDestino: '212' }, { padron: padron() }),
    );

    expect(error).toMatchObject({
      codigo: 'CLIENT_ALREADY_EXISTS',
      detalles: { campo: 'documento' },
      // Se encontró por el nombre: el guardado no tiene ID impositivo.
      error: 'Ya hay un cliente del exterior guardado con ese país y ese nombre.',
    });
    expect(store.created).toEqual([]);
  });

  it('el guardado con ID y el nuevo sin ID, mismo país y nombre: CLIENT_ALREADY_EXISTS', async () => {
    const store = memoryClientStore([foreignClient()]);
    const error = await failureOf(() =>
      addClient(store, { nombre: 'Acme Inc.', paisDestino: '212' }, { padron: padron() }),
    );

    expect(error).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS', detalles: { campo: 'documento' } });
  });

  it('con IDs distintos en los dos: son dos clientes', async () => {
    const store = memoryClientStore([foreignClient()]);

    await addClient(store, { idImpositivo: 'US-999', nombre: 'Acme Inc.', paisDestino: '212' }, { padron: padron() });

    expect(store.created).toHaveLength(1);
  });
});

describe('addClient con el alias del mismo cliente del exterior', () => {
  it('trae su propio alias: es el del exterior que ya está (campo documento), no el error de alias', async () => {
    const store = memoryClientStore([foreignClient()]);
    const error = await failureOf(() =>
      addClient(
        store,
        { alias: 'acme-us', idImpositivo: 'US-000-TEST', nombre: 'Acme Inc.', paisDestino: '212' },
        { padron: padron() },
      ),
    );

    expect(error).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS', detalles: { campo: 'documento' } });
    expect(store.created).toEqual([]);
  });

  it('con el alias de otro del exterior que no es este: el error de alias, después de mirar el país', async () => {
    const store = memoryClientStore([foreignClient()]);
    const error = await failureOf(() =>
      addClient(store, { alias: 'acme-us', nombre: 'Globex Corp.', paisDestino: '212' }, { padron: padron() }),
    );

    expect(error).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS', detalles: { campo: 'alias' } });
  });
});

describe('addClient con el alias de otro cliente', () => {
  it('uno del exterior que no es el guardado, con su alias: sigue siendo el error de alias', async () => {
    const store = memoryClientStore([companyClient()]);
    const error = await failureOf(() =>
      addClient(store, { alias: 'LORO', nombre: 'Globex Corp.', paisDestino: '212' }, { padron: padron() }),
    );

    expect(error).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS', detalles: { campo: 'alias' } });
    expect(store.created).toEqual([]);
  });
});
