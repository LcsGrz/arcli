import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readLocalData } from '../../local-data';
import { listSelect } from '../list-select';
import { runLocalDataMenu } from '../local-data.flow';

/**
 * Configuración > Datos locales muestra cualquier error y sigue en su menú, como los demás menús de gestión
 * (datos-locales.flow.test.ts cubre los de ARCLI). Para tener un bug a mano, `readLocalData` lo lanza.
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

describe('Configuración > Datos locales ante un bug', () => {
  it('un error que no es de ARCLI se muestra y vuelve a preguntar', async () => {
    const bug = new TypeError('se rompió');

    vi.mocked(readLocalData).mockRejectedValue(bug);
    // "Ver datos locales" la primera vez; si el menú siguiera, "Volver".
    vi.mocked(listSelect).mockImplementation(({ back, choices }) => {
      const first = vi.mocked(listSelect).mock.calls.length === 1;
      const ver = choices.find((choice) => 'value' in choice && choice.value === 'ver');

      return Promise.resolve((first && ver && 'value' in ver ? ver.value : back?.value) as never);
    });

    await expect(runLocalDataMenu()).resolves.toBeUndefined();
    expect(listSelect).toHaveBeenCalledTimes(2);
  });
});
