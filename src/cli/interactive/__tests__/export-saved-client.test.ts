import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StoredClient } from '../../../modules/clients/client-store';
import { askClientName } from '../export-saved-client';
import type { AssistantClients } from '../saved-clients';

/**
 * Revisión de #367 (5): el nombre del cliente de la E con la lista de los guardados, con `chooseOrTypeStep` de verdad
 * (las teclas por un stdin propio). Escribir el nombre de un cliente nuevo que empieza como uno guardado ("ACME" con
 * "ACME LLC" guardado) usa lo escrito: la fila se elige con las flechas o escribiéndola entera.
 */

const ENTER = '\r';
const UP = '\u001B[A';

const ACME_LLC: StoredClient = {
  alias: 'acme-us',
  createdAt: '2026-11-20T15:00:00.000Z',
  domicilio: '123 Main St, Miami, FL',
  id: '0b5d8f6e-1c2a-4e3b-9f00-000000000009',
  idImpositivo: '12-3456789',
  nombre: 'ACME LLC',
  pais: 212,
  updatedAt: '2026-11-20T15:00:00.000Z',
};

const clients: AssistantClients = {
  findByDocument: async () => undefined,
  list: async () => [ACME_LLC],
  store: () => undefined,
};

const TABLES = { countries: [{ code: 212, name: 'ESTADOS UNIDOS' }], countryCuits: [] };

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

let input: PassThrough;

beforeEach(() => {
  input = new PassThrough();
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(input as unknown as typeof process.stdin);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function answer(keys: readonly string[]) {
  const asked = askClientName(clients, TABLES, undefined);

  for (const key of keys) {
    await tick();
    input.write(key);
  }

  return asked;
}

describe('el nombre del cliente de la E con clientes guardados (revisión de #367)', () => {
  it('"ACME" con "ACME LLC" guardado es un cliente nuevo: lo escrito gana', async () => {
    expect(await answer(['A', 'C', 'M', 'E', ENTER])).toEqual({ clientName: 'ACME', savedClient: undefined });
  });

  it('con las flechas se elige el guardado que coincide', async () => {
    const chosen = await answer(['A', 'C', 'M', 'E', UP, ENTER]);

    expect(chosen).toMatchObject({ clientName: 'ACME LLC', savedClient: { ref: 'acme-us' } });
  });

  it('el nombre entero del guardado lo elige', async () => {
    const chosen = await answer([...'ACME LLC', ENTER]);

    expect(chosen).toMatchObject({ clientName: 'ACME LLC', savedClient: { ref: 'acme-us' } });
  });

  it('el alias del guardado lo elige, no es un nombre nuevo', async () => {
    const chosen = await answer([...'acme-us', ENTER]);

    expect(chosen).toMatchObject({ clientName: 'ACME LLC', savedClient: { ref: 'acme-us' } });
  });
});
