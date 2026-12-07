import { describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { foreignClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import type { ClientStore } from '../../../modules/clients/client-store';

import { failure, useSavedClientFixture } from './saved-client.fixture';

/**
 * Revisión de CLIENTES-1 PR 3: en la E, si la emisión vuelve con un error después del CAE, el aviso del último uso que no
 * se pudo anotar también sale en stderr antes del error, como en A, B y C.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteClientStore: (options: Parameters<typeof actual.openSqliteClientStore>[0]): ClientStore => ({
      ...actual.openSqliteClientStore(options),
      touch: () => Promise.reject(new Error('disk I/O error')),
    }),
  };
});
vi.mock('../../../modules/export/export.emission', async (original) => {
  const actual = await original<typeof import('../../../modules/export/export.emission')>();

  return {
    ...actual,
    emitExport: async (...args: Parameters<typeof actual.emitExport>) => ({
      ...(await actual.emitExport(...args)),
      error: new AppError('Cortado después del CAE.', { code: 'UNEXPECTED_ERROR' }),
    }),
  };
});

const fixture = useSavedClientFixture();

describe('la E cortada después del CAE, con el último uso sin anotar', () => {
  it('el aviso del último uso sale en stderr antes del error', async () => {
    await fixture.seed(foreignClient());

    const result = await fixture.run(
      ...['fe', '-m', '1500', '--item', '001|Servicios|1|1500|unidad', '--cliente', 'acme-us'],
      ...['--emitir', '--json'],
    );

    expect(failure(result)).toMatchObject({ error: 'Cortado después del CAE.' });
    expect(result.stderr).toMatch(/último uso/);
  });
});
