import { Separator } from '@inquirer/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import { runInteractiveMode } from '../interactive-mode';
import { type Choice, chooseOne } from '../prompts';

/*
 * La marca "(nuevo)" de Consultas en el menú principal sigue a las consultas de adentro: en 2.8.0 Consultas (2.5.0) y
 * Categorías del monotributo (2.6.0) ya no son nuevas, pero Constatar un comprobante recibido (2.7.0) sí.
 */

vi.mock('../../version', () => ({ CLI_VERSION: '2.8.0' }));
vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  chooseOne: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('../../../modules/interactive/config-fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../modules/interactive/config-fields')>()),
  listMissingSetupKeys: vi.fn(() => []),
}));
vi.mock('../../../modules/config/config.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../modules/config/config.service')>()),
  ConfigService: class {
    public close(): void {}
    public ensureInitialized(): void {}
    public getConfig(): object {
      return {};
    }
  },
}));
vi.mock('../queries.flow', () => ({ runQueriesMenu: vi.fn() }));
vi.mock('../../../modules/parameters/health', () => ({ checkArcaHealth: vi.fn(async () => 'funcionando') }));
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));
vi.mock('../session', () => ({
  createInteractiveSession: vi.fn(() => ({
    runtime: {
      certificateNotices: [],
      config: {},
      context: { cuit: 20333333334 },
      cuit: 20333333334,
      environment: 'testing',
      pointOfSale: 3,
    },
  })),
}));

const chooseOneMock = vi.mocked(chooseOne);

describe('menú principal en 2.8.0', () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('Consultas lleva "(nuevo)" por "Constatar un comprobante recibido", y su descripción la nombra', async () => {
    chooseOneMock.mockResolvedValueOnce('salir');

    await runInteractiveMode();

    const choices = (chooseOneMock.mock.calls[0]?.[1] ?? []) as ReadonlyArray<Choice<unknown> | Separator>;
    const queries = choices
      .filter((item): item is Choice<unknown> => !Separator.isSeparator(item))
      .find((choice) => choice.value === 'consultas');

    expect(stripAnsi(queries?.name ?? '')).toBe('Consultas (nuevo)');
    expect(queries?.description).toMatch(/constatar/);
  });
});
