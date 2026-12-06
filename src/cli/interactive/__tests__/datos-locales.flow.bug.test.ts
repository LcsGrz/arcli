import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readLocalData } from '../../local-data';
import { listSelect } from '../list-select';
import { runLocalDataMenu } from '../local-data.flow';

/**
 * DATOS-1: Configuración > Datos locales muestra un error de ARCLI (`AppError`) y sigue
 * (datos-locales.flow.test.ts); un error que no es de ARCLI (un bug) no se esconde en el menú: corta el asistente, que
 * lo reporta. Para tener un bug a mano, `readLocalData` lo lanza.
 */

vi.mock('../list-select', async (original) => ({
  ...(await original<typeof import('../list-select')>()),
  listSelect: vi.fn(),
}));
vi.mock('../../local-data', async (original) => ({
  ...(await original<typeof import('../../local-data')>()),
  openLocalData: vi.fn(() => ({ backupsEnabled: true, cuit: '20111111112', port: {}, stopWaiting: () => undefined })),
  readLocalData: vi.fn(),
}));
vi.mock('../../config-service', () => ({ withConfigService: () => ({ cuit: '20111111112' }) }));

beforeEach(() => {
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(listSelect).mockReset();
});

describe('Configuración > Datos locales ante un bug (DATOS-1)', () => {
  it('un error que no es de ARCLI sale como vino y no vuelve a preguntar', async () => {
    const bug = new TypeError('se rompió');

    vi.mocked(readLocalData).mockRejectedValue(bug);
    // "Ver datos locales" la primera vez; si el menú siguiera, "Volver".
    vi.mocked(listSelect).mockImplementation(({ back, choices }) => {
      const first = vi.mocked(listSelect).mock.calls.length === 1;
      const ver = choices.find((choice) => 'value' in choice && choice.value === 'ver');

      return Promise.resolve((first && ver && 'value' in ver ? ver.value : back?.value) as never);
    });

    await expect(runLocalDataMenu()).rejects.toBe(bug);
    expect(listSelect).toHaveBeenCalledTimes(1);
  });
});
