import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

import { isStandaloneProgram } from '../../lib/standalone-program';

export interface InstalledArcli {
  /** El ARCLI que corre; sin definir si es el código fuente, que necesita un cargador (tsx) para correr. */
  readonly cliPath?: string;
  /** Corre desde el caché de npx, que npm borra cuando quiere. */
  readonly isTemporary?: boolean;
  /** Sin definir en el programa armado, que no lo necesita. */
  readonly nodePath?: string;
}

/**
 * El Node que corre. Su ruta puede llevar la versión (`/opt/homebrew/Cellar/node/22.1.0/bin/node`) y dejar de existir al
 * actualizarlo: si el `node` del PATH es un enlace a este mismo, va el enlace, que sigue estando.
 */
function lastingNodePath(): string {
  const name = process.platform === 'win32' ? 'node.exe' : 'node';
  const found = (process.env.PATH ?? '')
    .split(delimiter)
    .filter((folder) => isAbsolute(folder))
    .map((folder) => join(folder, name))
    .find((path) => existsSync(path));

  try {
    return found && lstatSync(found).isSymbolicLink() && realpathSync(found) === realpathSync(process.execPath)
      ? found
      : process.execPath;
  } catch {
    return process.execPath;
  }
}

/** Con qué rutas se abre este mismo ARCLI, para lo que lo abre sin terminal: el acceso directo y la tarea del sistema. */
export function installedArcli(): InstalledArcli {
  const isProgram = isStandaloneProgram();
  const cliPath = realpathSync((isProgram ? process.execPath : process.argv[1]) ?? '');

  return {
    cliPath: cliPath.endsWith('.ts') ? undefined : cliPath,
    ...(/[\\/]_npx[\\/]/.test(cliPath) ? { isTemporary: true } : {}),
    nodePath: isProgram ? undefined : lastingNodePath(),
  };
}
