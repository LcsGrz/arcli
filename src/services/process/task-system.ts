import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import { withFilePath } from '../../lib/files/file-error';
import { windowsProgram } from '../../lib/paths/windows-program';
import type { TaskSystem } from '../../modules/scheduled-task/task-system';

import { runCommand } from './run-command';
import { assertSystemAllowed } from './system-guard';

/** El sistema de verdad. Leer se puede siempre; lo que cambia algo o corre un programa, no desde un test. */
export function openTaskSystem(): TaskSystem {
  return {
    configHome: process.env.XDG_CONFIG_HOME || undefined,
    exists: existsSync,
    home: homedir(),
    pause: (ms) => pause(ms),
    platform: process.platform,
    read: (path) => (existsSync(path) ? withFilePath(path, () => readFileSync(path, 'utf8')) : undefined),
    remove(path) {
      assertSystemAllowed(`borrar ${path}`);
      withFilePath(path, () => rmSync(path, { force: true }));
    },
    run(command, args) {
      assertSystemAllowed(`correr ${command}`);

      return runCommand(command, args);
    },
    userId: process.getuid?.(),
    windowsProgram: (...path) => windowsProgram(process.env, ...path),
    write(path, content) {
      assertSystemAllowed(`escribir ${path}`);
      withFilePath(path, () => {
        mkdirSync(dirname(path), { recursive: true });

        // Entero o como estaba: el sistema lo lee por su cuenta.
        const temporary = `${path}.tmp-${process.pid}`;

        writeFileSync(temporary, content, { mode: 0o600 });
        renameSync(temporary, path);
      });
    },
  };
}
