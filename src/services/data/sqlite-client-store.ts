import { clientAlreadyExistsError, clientChangedError, clientNotFoundError } from '../../modules/clients/client-errors';
import { clientMatchesSearch, normalizeClientAlias, parseClientRef } from '../../modules/clients/client-rules';
import type { ClientData, ClientStore, StoredClient } from '../../modules/clients/client-store';

import { clearAllContacts, CLIENTS_TABLE, decodeClient, readContacts, writeContacts } from './client-rows';
import { validateClient, validateClientChanges } from './client-validation';
import { clientsDatabaseAccess, type ClientsDatabaseOptions } from './clients-database-access';
import { applyChanges } from './saved-table';
import type { SqliteConnection } from './sqlite-driver';

/** Uno vigente por id, con sus contactos. */
function findActive(connection: SqliteConnection, id: string): StoredClient | undefined {
  const row = CLIENTS_TABLE.find(connection, id);

  return row === undefined ? undefined : decodeClient(row, readContacts(connection, id).get(id));
}

/** El primero vigente que cumple `where` (una columna única entre los vigentes), con sus contactos. */
function findActiveBy(connection: SqliteConnection, where: string, parameters: Record<string, string>) {
  const row = connection.get(
    `SELECT id FROM clientes WHERE ${where} AND borrado_el IS NULL ORDER BY tipo_documento LIMIT 1`,
    parameters,
  );

  return row === undefined ? undefined : findActive(connection, String(row.id));
}

/**
 * El documento o el alias ya los tiene otro vigente: `CLIENT_ALREADY_EXISTS` con el campo. Se mira con un SELECT
 * adentro del `BEGIN IMMEDIATE` (nadie escribe en el medio), antes de escribir, para decir cuál de los dos es; los
 * índices únicos parciales lo garantizan igual.
 */
function checkUnique(connection: SqliteConnection, client: ClientData, ownId: string | null): void {
  // Solo el número, sin el tipo: un CUIT y un CUIL con el mismo número son la misma persona, y `<cliente>` busca por
  // número (el índice de la v1 es por tipo y número, así que esto lo controla el código).
  if (
    client.numeroDocumento !== undefined &&
    CLIENTS_TABLE.hasOther(
      connection,
      'numero_documento = :numero_documento',
      { numero_documento: client.numeroDocumento },
      ownId,
    )
  ) {
    throw clientAlreadyExistsError('documento');
  }

  if (
    client.alias !== undefined &&
    CLIENTS_TABLE.hasOther(connection, 'alias = :alias', { alias: client.alias }, ownId)
  ) {
    throw clientAlreadyExistsError('alias');
  }
}

/**
 * Los clientes de un CUIT en SQLite, en clientes.db (`clientsDatabaseAccess`). `create` crea la base; leer, `update`,
 * `remove` y `touch` sin base no crean nada. Los cambios no borran filas: eliminar marca `borrado_el` y vacía los datos,
 * con `secure_delete` (clients-database.ts).
 */
export function openSqliteClientStore(options: ClientsDatabaseOptions): ClientStore {
  const { read, write } = clientsDatabaseAccess(options);

  /** Uno vigente por id, o `CLIENT_NOT_FOUND` (también sin base). */
  const existing = (connection: SqliteConnection, id: string) => {
    const found = findActive(connection, id);

    if (found === undefined) {
      throw clientNotFoundError(id);
    }

    return found;
  };
  const notFound = (id: string) => () => {
    throw clientNotFoundError(id);
  };

  const findById = (id: string) => read((connection) => findActive(connection, id.toLowerCase()));

  const findByAlias = async (alias: string) => {
    const normalized = normalizeClientAlias(alias);

    return normalized.ok
      ? read((connection) => findActiveBy(connection, 'alias = :alias', { alias: normalized.value }))
      : undefined;
  };

  const findByDocument = (numeroDocumento: string) =>
    read((connection) =>
      findActiveBy(connection, 'numero_documento = :numero_documento', { numero_documento: numeroDocumento }),
    );

  return {
    async create(data) {
      const client = validateClient(data);

      return write((connection, writeContext) => {
        checkUnique(connection, client, null);

        const id = CLIENTS_TABLE.insert(connection, client, writeContext);

        writeContacts(connection, id, client, writeContext);

        return existing(connection, id);
      });
    },

    findByAlias,
    findByDocument,
    findById,

    async list(filter = '') {
      const clients = await read((connection) => {
        const contacts = readContacts(connection);

        return CLIENTS_TABLE.list(connection).map((row) => decodeClient(row, contacts.get(String(row.id))));
      });

      return (clients ?? []).filter((client) => clientMatchesSearch(client, filter));
    },

    async remove(rawId) {
      const id = rawId.toLowerCase();

      await write((connection, writeContext) => {
        existing(connection, id);
        clearAllContacts(connection, id, writeContext);
        CLIENTS_TABLE.remove(connection, id, writeContext);
      }, notFound(id));
    },

    async resolve(ref) {
      const parsed = parseClientRef(ref);
      const found =
        parsed.kind === 'id'
          ? await findById(parsed.value)
          : parsed.kind === 'document'
            ? await findByDocument(parsed.value)
            : await findByAlias(parsed.value);

      if (found === undefined) {
        throw clientNotFoundError(ref.trim());
      }

      return found;
    },

    // Se anota después del CAE, dentro de la emisión: con la base tomada falla enseguida (y se avisa), no espera.
    async touch(rawId) {
      const id = rawId.toLowerCase();

      await write(
        (connection, writeContext) => {
          const { changes } = connection.run(
            'UPDATE clientes SET ultimo_uso_el = :ahora WHERE id = :id AND borrado_el IS NULL',
            { ahora: writeContext.now, id },
          );

          if (changes === 0) {
            throw clientNotFoundError(id);
          }
        },
        notFound(id),
        { quick: true },
      );
    },

    async update(rawId, changes, { expectedUpdatedAt }) {
      const id = rawId.toLowerCase();

      validateClientChanges(changes);

      return write((connection, writeContext) => {
        const stored = existing(connection, id);

        if (stored.updatedAt !== expectedUpdatedAt) {
          throw clientChangedError();
        }

        const client = validateClient(applyChanges<ClientData>(stored, changes));

        checkUnique(connection, client, id);
        CLIENTS_TABLE.update(connection, stored, client, writeContext);
        writeContacts(connection, id, client, writeContext);

        return existing(connection, id);
      }, notFound(id));
    },
  };
}
