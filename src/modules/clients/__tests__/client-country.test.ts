import { describe, expect, it, vi } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { memoryClientStore } from '../../../testing/client-stores';
import { addClient, editClient, findClient } from '../client-actions';
import { clientCountryName } from '../client-country';
import type { ClientPadronOptions } from '../client-padron';
import { serializeClient } from '../clients.presenter';

import { companyClient, foreignClient, personClient } from './client-store.fixtures';

/**
 * Tanda de UI de la 2.7 (decidido el 4/12): el nombre del país de un cliente del exterior se guarda cuando se conoce
 * (`--pais-destino` por nombre, que consulta la tabla de ARCA) y sale en la ficha ("Estados Unidos (212)") y en
 * `exterior.paisNombre`. Por código, sin red, solo el código.
 */

const padron: ClientPadronOptions = {
  clock: { now: () => new Date('2026-12-04T15:00:00.000Z') },
  enabled: false,
  environment: 'testing',
  gateway: () => ({ getTaxpayer: vi.fn() }),
};

const countries = () => vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]);

describe('el nombre del país de un cliente del exterior', () => {
  it('agregar por nombre lo guarda con su código, y sale en exterior.paisNombre', async () => {
    const { client } = await addClient(
      memoryClientStore(),
      { alias: 'globex', nombre: 'Globex', paisDestino: 'estados unidos' },
      { countries: countries(), padron },
    );

    expect(client.pais).toBe(212);
    expect(clientCountryName(client)).toBe('ESTADOS UNIDOS');
    expect(serializeClient(client).exterior).toEqual({
      cuitPais: null,
      idImpositivo: null,
      pais: 212,
      paisNombre: 'ESTADOS UNIDOS',
    });
  });

  it('agregar por código no consulta la tabla ni guarda nombre', async () => {
    const table = countries();
    const { client } = await addClient(
      memoryClientStore(),
      { alias: 'globex', nombre: 'Globex', paisDestino: '212' },
      { countries: table, padron },
    );

    expect(table).not.toHaveBeenCalled();
    expect(clientCountryName(client)).toBeUndefined();
    expect(serializeClient(client).exterior).toMatchObject({ pais: 212, paisNombre: null });
  });

  it('editar por nombre lo suma a los extras que ya tenía, sin pisarlos', async () => {
    const store = memoryClientStore([foreignClient({ extras: { otro: { a: 1 } }, pais: 203 })]);
    const { client } = await editClient(
      store,
      'acme-us',
      { paisDestino: 'Estados Unidos' },
      { countries: countries(), padron },
    );

    expect(client.extras).toEqual({ 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' }, otro: { a: 1 } });
  });

  it('si después se cambia el país por código, el nombre viejo no vale', async () => {
    const store = memoryClientStore([foreignClient({ pais: 203 })]);

    await editClient(store, 'acme-us', { paisDestino: 'Estados Unidos' }, { countries: countries(), padron });

    const { client } = await editClient(store, 'acme-us', { paisDestino: '203' }, { countries: countries(), padron });

    expect(client.pais).toBe(203);
    expect(clientCountryName(client)).toBeUndefined();
  });
});

describe('CLIENT_NOT_FOUND con parecidos: con qué encontrarlos (galería de la 2.7)', () => {
  const failure = async (ref: string, clients = [companyClient(), personClient()]) => {
    try {
      await findClient(memoryClientStore(clients), ref);
    } catch (error) {
      return serializeError(error);
    }

    throw new Error('no falló');
  };

  it('sin alias, el documento entre paréntesis, sin hablar de un alias que no tiene', async () => {
    expect((await failure('perez')).sugerencia).toBe(
      'Parecidos: Juan Pérez (12.345.678). Usá lo que va entre paréntesis.',
    );
  });

  it('con alias, el alias', async () => {
    expect((await failure('distribuidora')).sugerencia).toBe(
      'Parecidos: Distribuidora Ñandú SRL (loro). Usá lo que va entre paréntesis.',
    );
  });

  it('si ninguno tiene con qué encontrarlo, la lista', async () => {
    expect((await failure('acme', [foreignClient({ alias: undefined })])).sugerencia).toBe(
      'Mirá los guardados con `arcli clientes`.',
    );
  });
});

describe('el nombre del país: los bordes', () => {
  it('agregar por nombre guarda el nombre de ese código en la tabla, sin espacios a los costados', async () => {
    const table = vi.fn(async () => [
      { code: 203, name: 'BRASIL' },
      { code: 212, name: ' ESTADOS UNIDOS ' },
    ]);
    const { client } = await addClient(
      memoryClientStore(),
      { nombre: 'Globex', paisDestino: 'Estados Unidos' },
      { countries: table, padron },
    );

    expect(client.extras).toEqual({ 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' } });
  });

  it.each([
    ['sin país', { extras: { 'arcli.pais': { nombre: 'BRASIL' } } }],
    ['con el dato vacío', { extras: { 'arcli.pais': null }, pais: 203 }],
    ['con un nombre que no es texto', { extras: { 'arcli.pais': { codigo: 203, nombre: 5 } }, pais: 203 }],
    ['con un nombre en blanco', { extras: { 'arcli.pais': { codigo: 203, nombre: '  ' } }, pais: 203 }],
  ])('%s: no hay nombre, se ve el código', (_name, client) => {
    expect(clientCountryName(client)).toBeUndefined();
  });

  it('el nombre guardado sale sin espacios a los costados', () => {
    expect(clientCountryName({ extras: { 'arcli.pais': { codigo: 203, nombre: ' BRASIL ' } }, pais: 203 })).toBe(
      'BRASIL',
    );
  });
});
