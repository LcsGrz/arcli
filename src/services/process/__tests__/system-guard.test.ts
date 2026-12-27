import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { assertSystemAllowed, NO_SYSTEM_VARIABLE } from '../system-guard';
import { openTaskSystem } from '../task-system';

/** Ningún test instala una tarea, muestra una notificación ni escribe donde el sistema las busca. */
const spawned = vi.hoisted(() => vi.fn(() => ({ status: 0, stderr: '', stdout: '' })));

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawnSync: spawned,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  expect(spawned).not.toHaveBeenCalled();
});

describe('desde un test, el sistema no se toca', () => {
  it.each(['launchctl', 'crontab', 'systemctl', 'schtasks.exe', 'powershell.exe', 'osascript', 'notify-send'])(
    'no corre %s',
    (command) => {
      expect(() => openTaskSystem().run(command, ['x'])).toThrow('Los tests no tocan el sistema');
    },
  );

  it('no escribe ni borra', () => {
    const path = join(homedir(), 'Library', 'LaunchAgents', 'x.plist');

    expect(() => openTaskSystem().write(path, 'x')).toThrow('Los tests no tocan el sistema');
    expect(() => openTaskSystem().remove(path)).toThrow('Los tests no tocan el sistema');
    expect(existsSync(join(homedir(), 'Library'))).toBe(false);
  });

  it('también sin la variable, y la variable alcanza para el arcli compilado', () => {
    expect(process.env[NO_SYSTEM_VARIABLE]).toBe('1');
    vi.stubEnv(NO_SYSTEM_VARIABLE, '');
    expect(() => assertSystemAllowed('nada')).toThrow('Los tests no tocan el sistema');

    expect(readFileSync(resolve('vitest.arca.config.ts'), 'utf8')).toContain(`${NO_SYSTEM_VARIABLE}: '1'`);

    for (const setup of ['setup.ts', 'e2e-setup.ts']) {
      expect(readFileSync(resolve('src/__tests__', setup), 'utf8')).toContain("process.env[NO_SYSTEM_VARIABLE] = '1'");
    }
  });
});
