import { win32 } from 'node:path';

import type { TaskSystem } from '../modules/scheduled-task/task-system';

/** Lo que carga y saca la tarea en cada sistema, por lo que dice su línea de comandos. */
const LOADS = /bootstrap |--user restart |-EncodedCommand/;
const UNLOADS = /bootout |--user stop |\/delete /;
const ASKS = /launchctl print |is-active|\/query /;

export interface FakeTaskSystem extends TaskSystem {
  /** Lo que se corrió, con sus argumentos. */
  readonly commands: string[];
  /** Windows: la tarea está, pero la deshabilitaron. */
  disabled: boolean;
  /** Los programas que fallan: los que coinciden contestan con código 1. */
  fails?: RegExp;
  /** Lo escrito, por ruta. Se puede sacar o cambiar, como lo haría la persona. */
  readonly files: Map<string, string>;
  /** Si el sistema tiene la tarea. */
  loaded: boolean;
  /** Los programas que están en el disco. */
  readonly programs: Set<string>;
}

/** El sistema operativo, en memoria: no corre nada ni toca el disco. */
export function createFakeTaskSystem(
  platform: NodeJS.Platform = 'darwin',
  { home = platform === 'win32' ? 'C:\\Users\\Ana' : '/home/ana' }: { readonly home?: string } = {},
): FakeTaskSystem {
  const files = new Map<string, string>();
  const programs = new Set<string>();

  return {
    commands: [],
    disabled: false,
    exists: (path) => files.has(path) || programs.has(path),
    files,
    home,
    loaded: false,
    pause: () => Promise.resolve(),
    platform,
    programs,
    read: (path) => files.get(path),
    remove: (path) => void files.delete(path),
    run(command, args) {
      const line = [command, ...args].join(' ');

      this.commands.push(line);

      if (this.fails?.test(line)) {
        return { status: 1, stderr: 'Input/output error', stdout: '' };
      }

      if (ASKS.test(line)) {
        // El horario va antes que las opciones, y cada uno dice si está habilitado.
        const stdout = `<Triggers><TimeTrigger><Enabled>true</Enabled></TimeTrigger></Triggers><Settings><Enabled>${!this.disabled}</Enabled></Settings>`;

        return { status: this.loaded ? 0 : 1, stderr: '', stdout };
      }

      if (LOADS.test(line)) {
        this.loaded = true;
        this.disabled = false;
      } else if (UNLOADS.test(line)) {
        this.loaded = false;
      }

      return { status: 0, stderr: '', stdout: '' };
    },
    userId: platform === 'win32' ? undefined : 501,
    windowsProgram: (...path) => win32.join('C:\\Windows', ...path),
    write: (path, content) => void files.set(path, content),
  };
}
