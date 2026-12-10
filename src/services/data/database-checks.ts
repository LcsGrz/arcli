import { closeSync, openSync, readSync } from 'node:fs';

import { LocalDataError } from '../../modules/local-data/local-data-error';

import { latestVersion, readUserVersion, schemaMajor, type SqliteMigration } from './migrations';
import type { SqliteConnection } from './sqlite-driver';
import { hasColumns, presentTables } from './sqlite-schema';

/*
 * Lo que se mira de una base al abrirla, antes de migrar (database-file.ts): de quién es, su versión, si está sana y
 * si sus `metadatos` son los de la ruta.
 */

/** `'arcl'`: el `application_id` de las bases de ARCLI. Otro valor es la base de otro programa. */
export const ARCLI_APPLICATION_ID = 1634886508;

/** La base que se mira: su archivo (para los mensajes) y sus pasos (la última versión que conoce este ARCLI). */
interface CheckedDatabase {
  readonly file: string;
  readonly migrations: readonly SqliteMigration[];
}

/**
 * El `application_id` y `user_version` escritos en la cabecera del archivo (bytes 68 y 60, big-endian), leídos sin
 * SQLite. `undefined` si no se pueden leer.
 */
function rawHeaderIdentity(file: string): { readonly applicationId: number; readonly userVersion: number } | undefined {
  try {
    const descriptor = openSync(file, 'r');

    try {
      const header = Buffer.alloc(100);

      return readSync(descriptor, header, 0, header.length, 0) < header.length
        ? undefined
        : { applicationId: header.readUInt32BE(68), userVersion: header.readUInt32BE(60) };
    } finally {
      closeSync(descriptor);
    }
  } catch {
    return undefined;
  }
}

/**
 * Lo que SQLite dice que no es de ARCLI, pero la cabecera del archivo sí: SQLite no la pudo leer entera (una base
 * cortada a la mitad dio `application_id` 0 en el CI de Linux con Node 22.22.1, PR #318), así que es `damaged`, no
 * `mismatch`. Una base de otro programa no tiene `'arcl'` en la cabecera y sigue siendo `mismatch`.
 */
function notArcli(spec: Pick<CheckedDatabase, 'file'>, message: string): LocalDataError {
  const raw = rawHeaderIdentity(spec.file);

  return raw !== undefined && raw.applicationId === ARCLI_APPLICATION_ID && schemaMajor(raw.userVersion) >= 1
    ? new LocalDataError('damaged', `${spec.file} está dañada: SQLite no lee su cabecera.`)
    : new LocalDataError('mismatch', message);
}

/**
 * El dueño y la versión, antes de escribir nada (ni un pragma). Primero el `application_id`: otro (o una versión de 0 a
 * 999) es la base de otro programa, `mismatch`, aunque su versión sea alta. Si es de ARCLI, una mayor desconocida es
 * `newer-version`. `metadatos` de otro CUIT o entorno se miran después (`checkHealthAndIdentity`).
 */
export function checkVersionAndOwner(connection: SqliteConnection, spec: CheckedDatabase): void {
  const applicationId = Number(connection.get('PRAGMA application_id')?.application_id ?? 0);
  const userVersion = readUserVersion(connection);

  if (applicationId !== ARCLI_APPLICATION_ID) {
    throw notArcli(spec, `${spec.file} no es una base de ARCLI.`);
  }

  if (schemaMajor(userVersion) > schemaMajor(latestVersion(spec.migrations))) {
    throw new LocalDataError(
      'newer-version',
      `${spec.file} es del esquema ${userVersion}: la escribió un ARCLI más nuevo y no se toca.`,
    );
  }

  if (schemaMajor(userVersion) < 1) {
    throw notArcli(spec, `${spec.file} tiene la versión ${userVersion}: no es una base de ARCLI.`);
  }
}

/** Las columnas de `metadatos` que se leen al abrir. */
const METADATA_COLUMNS = ['clave', 'valor'] as const;

/**
 * `metadatos` sin una de sus columnas (alguien la cambió a mano): no se puede saber de quién es la base. En la última
 * versión, o en una anterior, es `damaged` (`save` la aparta y la repone desde una copia); en una menor más nueva,
 * `newer-version`, sin apartarla (perdería lo de la versión nueva). Sin la tabla entera sigue siendo `mismatch`.
 */
function assertMetadataColumns(connection: SqliteConnection, spec: CheckedDatabase): void {
  if (hasColumns(connection, 'metadatos', METADATA_COLUMNS)) {
    return;
  }

  const version = readUserVersion(connection);

  throw version > latestVersion(spec.migrations)
    ? new LocalDataError(
        'newer-version',
        `${spec.file} es del esquema ${version}, de un ARCLI más nuevo, y a metadatos le falta una columna: actualizá ARCLI o volvé a una copia.`,
      )
    : new LocalDataError('damaged', `${spec.file} está dañada: a metadatos le falta una columna.`);
}

/**
 * `quick_check` y de quién es: `metadatos` (si está, con sus columnas) tiene que decir lo mismo que `identity`. Si no,
 * `damaged` o `mismatch`.
 */
export function checkHealthAndIdentity(
  connection: SqliteConnection,
  spec: CheckedDatabase & { readonly identity: Readonly<Record<string, string>> },
): void {
  const check = connection.get('PRAGMA quick_check')?.quick_check;

  if (check !== 'ok') {
    throw new LocalDataError('damaged', `${spec.file} está dañada: ${String(check)}.`);
  }

  const hasMetadata = presentTables(connection).has('metadatos');

  if (hasMetadata) {
    assertMetadataColumns(connection, spec);
  }

  const stored = new Map(
    (hasMetadata ? connection.all('SELECT clave, valor FROM metadatos') : []).map((row) => [row.clave, row.valor]),
  );
  const different = Object.entries(spec.identity).filter(([key, value]) => stored.get(key) !== value);

  if (different.length > 0) {
    throw new LocalDataError(
      'mismatch',
      `${spec.file} es de otra base (${different.map(([key]) => `${key}: ${String(stored.get(key) ?? 'sin dato')}`).join(', ')}).`,
    );
  }
}
