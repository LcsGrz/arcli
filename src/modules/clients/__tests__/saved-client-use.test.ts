import { describe, expect, it, vi } from 'vitest';

import type { StoredClient } from '../client-store';
import { markSavedClientUse, rememberSavedClientCountry } from '../saved-client-use';

import { foreignClient } from './client-store.fixtures';

/**
 * Lo que anota el uso de un cliente guardado después del CAE (CLIENTES-1 PR 3) y el nombre del país de la E: nunca
 * tira y devuelve el error para avisarlo. Los vivos de Stryker de la 2.7 en este archivo.
 */

const LINK = { id: 'c1' } as const;
const CAE = '76463926585341';

function stored(overrides: Partial<StoredClient> = {}): StoredClient {
  return { ...foreignClient(), createdAt: '', id: 'c1', updatedAt: '2026-12-01T00:00:00.000Z', ...overrides };
}

describe('markSavedClientUse', () => {
  it('un rechazo sin error devuelve uno igual, para que se avise', async () => {
    const touch = vi.fn().mockRejectedValue(undefined);

    expect(await markSavedClientUse({ touch }, LINK, CAE)).toEqual(new Error('No se pudo anotar el último uso.'));
  });
});

describe('rememberSavedClientCountry', () => {
  it('guarda el nombre sin los espacios de alrededor', async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const findById = vi.fn().mockResolvedValue(stored());

    expect(await rememberSavedClientCountry({ findById, update }, LINK, CAE, { code: 212, name: ' EEUU ' })).toBe(
      undefined,
    );
    expect(update).toHaveBeenCalledWith(
      'c1',
      { extras: { 'arcli.pais': { codigo: 212, nombre: 'EEUU' } } },
      { expectedUpdatedAt: '2026-12-01T00:00:00.000Z' },
    );
  });

  it('sin nombre del país no hace nada, y no tira', async () => {
    const findById = vi.fn();

    await expect(
      rememberSavedClientCountry({ findById, update: vi.fn() }, LINK, CAE, { code: 212 }),
    ).resolves.toBeUndefined();
    expect(findById).not.toHaveBeenCalled();
  });

  it('si no se puede guardar, devuelve ese error; sin error, uno que lo dice', async () => {
    const taken = new Error('database is locked');
    const findById = vi.fn().mockResolvedValue(stored());

    expect(
      await rememberSavedClientCountry({ findById, update: vi.fn().mockRejectedValue(taken) }, LINK, CAE, {
        code: 212,
        name: 'EEUU',
      }),
    ).toBe(taken);
    expect(
      await rememberSavedClientCountry({ findById, update: vi.fn().mockRejectedValue(null) }, LINK, CAE, {
        code: 212,
        name: 'EEUU',
      }),
    ).toEqual(new Error('No se pudo guardar el nombre del país.'));
  });
});
