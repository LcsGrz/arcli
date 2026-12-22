import { basename, dirname, join } from 'node:path';

import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { resolveLocalDataFiles } from '../../modules/local-data/local-data-files';
import { PENDING_BUSY_TIMEOUT_MS } from '../../modules/pending/pending-times';

import { type DatabaseSpec, RESPONSIVE_BUSY_TIMEOUT_MS } from './database-file';
import type { SqliteMigration } from './migrations';
import { PENDING_MIGRATIONS } from './pending-schema';

/**
 * Lo que distingue a `datos/<CUIT>/<entorno>/pendientes.db`. Va aparte de comprobantes.db para que restaurarla no
 * reviva como pendiente algo ya emitido, que se facturaría dos veces; por lo mismo nunca se repone desde una copia
 * (`rebuildEmpty`), tampoco la de antes de migrar. Con `secure_delete`, como clientes.db: son datos personales de
 * terceros, y lo que se vacía no queda en el archivo.
 *
 * Con `synchronous = EXTRA`: con `journal_mode = DELETE`, FULL no sincroniza la carpeta después de borrar el `-journal`, y un
 * corte de luz lo podría revivir y deshacer lo recién guardado, justo antes de mandarlo a ARCA.
 */
export function pendingDatabaseSpec(
  options: {
    readonly busyTimeoutMs?: number;
    readonly cuit: string;
    readonly dataDirectory: string;
    readonly environment: ArcliEnvironment;
    readonly responsive?: boolean;
  },
  migrations: readonly SqliteMigration[] = PENDING_MIGRATIONS,
): DatabaseSpec {
  const files = resolveLocalDataFiles(options.dataDirectory, options.cuit, options.environment);
  const cuitFolder = dirname(files.folder);
  const cuit = basename(cuitFolder);

  return {
    backups: { folder: files.backups, prefix: 'pendientes' },
    busyTimeoutMs: options.busyTimeoutMs ?? (options.responsive ? RESPONSIVE_BUSY_TIMEOUT_MS : PENDING_BUSY_TIMEOUT_MS),
    connectionPragmas: ['PRAGMA synchronous = EXTRA', 'PRAGMA secure_delete = ON'],
    eventLog: false,
    file: files.pending,
    folders: [join(options.dataDirectory, 'datos'), cuitFolder, files.folder],
    identity: { base: 'pendientes', emisor_cuit: cuit, entorno: options.environment },
    lock: join(options.dataDirectory, 'datos', `.turno-${cuit}-${options.environment}-pendientes.db`),
    migrations,
    rebuildEmpty: true,
  };
}
