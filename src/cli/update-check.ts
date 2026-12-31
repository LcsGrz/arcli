import { isStandaloneProgram } from '../lib/standalone-program';
import type { UpdateCheckResult } from '../modules/update-check/update-check.service';
import { requestNpmRegistry } from '../services/npm/npm-registry';

import { dataDirectory } from './data-directory';
import { CLI_VERSION } from './version';

/** Si hay una version nueva. `async`: si no se puede resolver la carpeta, rechaza en vez de cortar el comando. */
export async function checkCliUpdate(options: {
  readonly maxAgeMs?: number;
  readonly signal: AbortSignal;
}): Promise<UpdateCheckResult | null> {
  // El programa armado todavía no tiene de dónde bajarse, y quien lo usa puede no tener npm para seguir el aviso.
  if (isStandaloneProgram()) {
    return null;
  }

  // Trae `conf`: el autocompletado no lo carga, y la ayuda y la versión se escriben sin esperarlo (el proceso sí termina
  // de cargarlo antes de salir).
  const { checkForUpdate } = await import('../modules/update-check/update-check.service');

  return checkForUpdate(CLI_VERSION, { ...options, cwd: dataDirectory(), request: requestNpmRegistry });
}
