import { basename, dirname, join } from 'node:path';

import { DEFAULT_BUSY_TIMEOUT_MS } from '../../lib/time/times';
import { resolveClientsDatabaseFile } from '../../modules/local-data/local-data-files';

import { CLIENTS_MIGRATIONS } from './clients-schema';
import type { DatabaseSpec } from './database-file';
import type { SqliteMigration } from './migrations';

/**
 * Lo que distingue a `datos/<CUIT>/clientes.db` (una por CUIT, compartida entre entornos): ruta, carpetas, dueño,
 * pasos del esquema, copias (`datos/<CUIT>/copias/clientes-….db`) y su turno en `datos/`. Valida el CUIT antes de
 * armar una ruta.
 *
 * Con `secure_delete` (CLIENTES-1, decidido el 1/12): son datos personales de terceros, y lo que se vacía al eliminar
 * un cliente (o al cambiar un dato) SQLite lo sobrescribe con ceros en vez de dejarlo en las páginas libres del
 * archivo. No alcanza a las copias ya hechas (las diarias, hasta 7 días, y las de antes de migrar, las 2 más nuevas sin
 * límite de tiempo) ni a lo que el `-journal` de cada escritura (las páginas de antes, borrado sin sobrescribir) o el
 * sistema hayan dejado en el disco.
 */
export function clientsDatabaseSpec(
  options: { readonly busyTimeoutMs?: number; readonly cuit: string; readonly dataDirectory: string },
  migrations: readonly SqliteMigration[] = CLIENTS_MIGRATIONS,
): DatabaseSpec {
  const file = resolveClientsDatabaseFile(options.dataDirectory, options.cuit);
  const cuitFolder = dirname(file);

  return {
    backups: { folder: join(cuitFolder, 'copias'), prefix: 'clientes' },
    busyTimeoutMs: options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS,
    connectionPragmas: ['PRAGMA secure_delete = ON'],
    eventLog: false,
    file,
    folders: [join(options.dataDirectory, 'datos'), cuitFolder],
    identity: { base: 'clientes', emisor_cuit: basename(cuitFolder) },
    lock: join(options.dataDirectory, 'datos', `.turno-${basename(cuitFolder)}-clientes.db`),
    migrations,
  };
}
