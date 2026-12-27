import { createFakeTaskSystem, type FakeTaskSystem } from '../../../testing/fake-task-system';
import { openScheduledTask, type ScheduledTaskOptions } from '../scheduled-task';

/** Una carpeta con todo lo que hay que escapar en algún sistema. */
const ODD = `José "Pepe" & Cía's 100% $HOME`;

/** Las rutas de ARCLI en cada sistema; en Windows no puede haber comillas dobles en una ruta. */
export const PATHS = {
  darwin: { cliPath: `/Users/${ODD}/arcli/dist/cli/index.js`, nodePath: '/opt/homebrew/bin/node' },
  linux: { cliPath: `/home/${ODD}/arcli/dist/cli/index.js`, nodePath: '/usr/bin/node' },
  win32: {
    cliPath: `C:\\Users\\${ODD.replaceAll('"', '')}\\arcli\\dist\\cli\\index.js`,
    nodePath: 'C:\\Program Files\\nodejs\\node.exe',
  },
} as const;

export type Platform = keyof typeof PATHS;

/** La tarea sobre un sistema en memoria, con ARCLI instalado en `PATHS`. */
export function taskOn(
  platform: Platform,
  changes: Partial<ScheduledTaskOptions> = {},
  system: FakeTaskSystem = createFakeTaskSystem(platform),
) {
  const arcli = changes.arcli ?? PATHS[platform];

  [arcli.cliPath, arcli.nodePath].forEach((path) => path && system.programs.add(path));

  const task = openScheduledTask({
    environment: {},
    folder: platform === 'win32' ? 'C:\\datos\\programadas' : '/datos/programadas',
    suffix: '',
    system,
    ...changes,
    arcli,
  });

  return { system, task };
}

/** El script que se le pasó a PowerShell. */
export const decodeScript = (command: string): string =>
  Buffer.from(command.split(' ').at(-1) ?? '', 'base64').toString('utf16le');
