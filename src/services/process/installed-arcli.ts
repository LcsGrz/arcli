import { realpathSync } from 'node:fs';

import { isStandaloneProgram } from '../../lib/standalone-program';

export interface InstalledArcli {
  /** El ARCLI que corre; sin definir si es el código fuente, que necesita un cargador (tsx) para correr. */
  readonly cliPath?: string;
  /** Sin definir en el programa armado, que no lo necesita. */
  readonly nodePath?: string;
}

/** Con qué rutas se abre este mismo ARCLI, para lo que lo abre sin terminal: el acceso directo y la tarea del sistema. */
export function installedArcli(): InstalledArcli {
  const isProgram = isStandaloneProgram();
  const cliPath = realpathSync((isProgram ? process.execPath : process.argv[1]) ?? '');

  return {
    cliPath: cliPath.endsWith('.ts') ? undefined : cliPath,
    nodePath: isProgram ? undefined : process.execPath,
  };
}
