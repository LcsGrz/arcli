import { resolve } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';

import { openTaskSystem } from '../../services/process/task-system';
import { createFakeTaskSystem, type FakeTaskSystem } from '../../testing/fake-task-system';
import { currentScheduledTask } from '../scheduled-task';

/**
 * La tarea usa la misma carpeta de datos que quien la activó, aunque el sistema la corra con otras variables: en Linux,
 * `XDG_CONFIG_HOME` puede estar solo en la terminal o solo en systemd. El sistema está en memoria.
 * En Windows no se corre: la carpeta resuelta es una ruta de Windows, que un Linux no tiene.
 */
const itOutsideWindows = it.skipIf(process.platform === 'win32');
const DATA = '/terminal/config/arcli';

vi.mock('env-paths', () => ({ default: () => ({ config: DATA }) }));
vi.mock('../../lib/test-run', () => ({ isTestRun: () => false }));
vi.mock('../../services/process/installed-arcli', () => ({ installedArcli: () => ({ cliPath: '/opt/arcli.js' }) }));
vi.mock('../../services/process/task-system', () => ({ openTaskSystem: vi.fn() }));

let system: FakeTaskSystem;

beforeEach(() => {
  vi.stubEnv('ARCLI_CONFIG_DIR', undefined);
  system = createFakeTaskSystem('linux');
  system.programs.add('/opt/arcli.js');
  vi.mocked(openTaskSystem).mockReturnValue(system);
});

itOutsideWindows('lleva la carpeta de siempre ya resuelta, sin cambiar de nombre', async () => {
  const task = currentScheduledTask();

  await task.activate();
  expect(task.status().path).toMatch(/\/arcli-programadas\.timer$/);
  expect([...system.files.values()].join('\n')).toContain(`Environment="ARCLI_CONFIG_DIR=${resolve(DATA)}"`);
});

itOutsideWindows('sin systemd, la línea de cron también', async () => {
  system.fails = /systemctl/;

  await expect(currentScheduledTask().activate()).rejects.toMatchObject({
    suggestion: expect.stringContaining(`ARCLI_CONFIG_DIR=${resolve(DATA)} `) as string,
  });
});
