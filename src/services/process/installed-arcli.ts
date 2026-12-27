import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

import { isStandaloneProgram } from '../../lib/standalone-program';
import { isInPnpmStore, isTemporaryCopy } from '../../modules/update-check/package-manager';

export interface InstalledArcli {
  /** El ARCLI que corre; sin definir si es el código fuente, que necesita un cargador (tsx) para correr. */
  readonly cliPath?: string;
  /** Corre desde una copia que el gestor borra cuando quiere: la de `npx`, `pnpm dlx` o `bunx`. */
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

/**
 * pnpm guarda cada versión en su carpeta y borra la anterior al actualizar: el enlace a este mismo ARCLI, que sigue
 * estando. Con pnpm 9 y 11 es el que se abrió; pnpm 10 abre el archivo, y el enlace está al lado de `.pnpm`.
 */
function lastingPnpmPath(real: string, opened: string): string | undefined {
  const [, root, rest] = /^(.*)[\\/]\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/](.+)$/.exec(real) ?? [];
  const beside = root === undefined || rest === undefined ? [] : [join(root, 'node_modules', rest), join(root, rest)];

  return [opened, ...beside].find((path) => {
    try {
      return isAbsolute(path) && !isInPnpmStore(path) && realpathSync(path) === real;
    } catch {
      return false;
    }
  });
}

/** Con qué rutas se abre este mismo ARCLI, para lo que lo abre sin terminal: el acceso directo y la tarea del sistema. */
export function installedArcli(): InstalledArcli {
  const isProgram = isStandaloneProgram();
  const opened = (isProgram ? process.execPath : process.argv[1]) ?? '';
  const real = realpathSync(opened);
  const isVersioned = !isProgram && isInPnpmStore(real);
  const lasting = isVersioned ? lastingPnpmPath(real, opened) : undefined;
  const cliPath = lasting ?? real;

  return {
    cliPath: cliPath.endsWith('.ts') ? undefined : cliPath,
    // En el almacén de pnpm sin nada que lo enlace es de `pnpm dlx`, o de una versión que ya se reemplazó.
    ...(isTemporaryCopy(real) || (isVersioned && !lasting) ? { isTemporary: true } : {}),
    nodePath: isProgram ? undefined : lastingNodePath(),
  };
}
