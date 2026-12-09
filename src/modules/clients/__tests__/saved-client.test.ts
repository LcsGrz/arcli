import { describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { clientNotFoundError } from '../client-errors';
import type { StoredClient } from '../client-store';
import { clientDocumentType, isForeignClient, lookupSavedClients } from '../saved-client';

import { CLIENT_CUIT, companyClient, foreignClient, personClient } from './client-store.fixtures';

/**
 * Facturar a un cliente guardado (CLIENTES-1 PR 3), lo que dejó sin fijar Stryker en la 2.7: con qué flag de documento
 * se completa el receptor, qué es un cliente del exterior y cómo se buscan las referencias de un comando. Datos
 * ficticios.
 */

const stored = (client: Partial<StoredClient>) =>
  ({ createdAt: '', id: 'c', updatedAt: '', ...client }) as StoredClient;

describe('clientDocumentType: el documento como lo escriben los flags', () => {
  it.each([
    ['CUIT', 80, 'cuit'],
    ['CUIL', 86, 'cuil'],
    ['DNI', 96, 'dni'],
    ['otro documento (consumidor final)', 99, undefined],
  ])('%s', (_name, tipoDocumento, type) => {
    expect(clientDocumentType(stored({ numeroDocumento: CLIENT_CUIT, tipoDocumento }))).toBe(type);
  });
});

describe('isForeignClient', () => {
  it('con país y sin documento argentino, sí; con documento, aunque tenga país, no', () => {
    expect(isForeignClient(foreignClient())).toBe(true);
    expect(isForeignClient(companyClient({ pais: 212 }))).toBe(false);
    expect(isForeignClient(personClient())).toBe(false);
  });
});

describe('lookupSavedClients', () => {
  it('busca cada referencia una vez; las vacías o en blanco, ninguna', async () => {
    const find = vi.fn(async (ref: string) => stored({ alias: ref }));
    const found = await lookupSavedClients([undefined, '', '  ', 'loro', 'loro'], find);

    expect(find.mock.calls).toEqual([['loro']]);
    expect([...found.keys()]).toEqual(['loro']);
  });

  it('uno que no está queda como su error; otro error de la base corta', async () => {
    const notFound = clientNotFoundError('nadie');
    const unreadable = new AppError('La base de clientes está dañada.', { code: 'LOCAL_DATA_ERROR' });

    expect((await lookupSavedClients(['nadie'], () => Promise.reject(notFound))).get('nadie')).toBe(notFound);
    await expect(lookupSavedClients(['loro'], () => Promise.reject(unreadable))).rejects.toBe(unreadable);
  });
});
