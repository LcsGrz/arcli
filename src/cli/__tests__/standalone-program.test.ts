import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { currentDesktopShortcutEnvironment } from '../../modules/desktop-shortcut/installer';
import * as updates from '../../modules/update-check/update-check.service';
import { createProgramHelp } from '../help';
import { checkCliUpdate } from '../update-check';

/** ARCLI como un solo programa (`bun run programa:armar`): quien lo usa puede no tener Node ni npm. */
const program = vi.hoisted(() => ({ isStandalone: true }));

vi.mock('../../lib/standalone-program', () => ({ isStandaloneProgram: () => program.isStandalone }));

const check = () => checkCliUpdate({ signal: new AbortController().signal });

beforeEach(() => {
  program.isStandalone = true;
  vi.spyOn(updates, 'checkForUpdate').mockResolvedValue({ currentVersion: '1.0.0', latestVersion: '2.0.0' });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ARCLI como un solo programa', () => {
  it('no avisa de versiones nuevas: el aviso manda a usar npm', async () => {
    expect(await check()).toBeNull();

    program.isStandalone = false;
    expect(await check()).toMatchObject({ latestVersion: '2.0.0' });
  });

  it('la ayuda no dice cómo actualizar', () => {
    expect(createProgramHelp()).not.toContain('Actualizar:');

    program.isStandalone = false;
    expect(createProgramHelp()).toContain('Actualizar:');
  });

  it('el acceso directo abre el programa, sin Node', () => {
    expect(currentDesktopShortcutEnvironment('/config/config.json')).toMatchObject({
      cliPath: expect.stringMatching(/\S/) as string,
      nodePath: undefined,
    });

    program.isStandalone = false;
    expect(currentDesktopShortcutEnvironment('/config/config.json').nodePath).toBe(process.execPath);
  });
});
