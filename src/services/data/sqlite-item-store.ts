import { itemAliasTakenError, itemChangedError, itemNotFoundError } from '../../modules/items/item-errors';
import { normalizeItem } from '../../modules/items/item-rules';
import type { ItemData, ItemStore, StoredItem } from '../../modules/items/item-store';
import { applyChanges } from '../../modules/local-data/saved-changes';

import { clientsDatabaseAccess, type ClientsDatabaseOptions } from './clients-database-access';
import { savedTable } from './saved-table';
import type { SqliteConnection } from './sqlite-driver';

const ITEMS_TABLE = savedTable<ItemData>({
  columns: [
    ['alias', 'alias', 'text'],
    ['descripcion', 'descripcion', 'text'],
    ['precio', 'precio', 'decimal'],
    ['moneda', 'moneda', 'text'],
    ['unidad', 'unidad', 'text'],
    ['codigo', 'codigo', 'text'],
  ],
  name: 'items',
  search: { column: 'descripcion_busqueda', field: 'descripcion' },
});

/** Uno vigente por id, o `ITEM_NOT_FOUND`. */
function existing(connection: SqliteConnection, id: string): StoredItem {
  const row = ITEMS_TABLE.find(connection, id);

  if (row === undefined) {
    throw itemNotFoundError(id);
  }

  return ITEMS_TABLE.decode(row);
}

function checkAlias(connection: SqliteConnection, { alias }: ItemData, ownId: string | null): void {
  if (alias !== undefined && ITEMS_TABLE.hasOther(connection, 'alias = :alias', { alias }, ownId)) {
    throw itemAliasTakenError();
  }
}

/**
 * Los ítems guardados de un CUIT en SQLite, en la base de los clientes (`clientsDatabaseAccess`). `create` crea la base;
 * lo demás, sin base, no crea nada. `update` cambia uno o varios en una sola transacción.
 */
export function openSqliteItemStore(options: ClientsDatabaseOptions): ItemStore {
  const { read, write } = clientsDatabaseAccess(options);

  return {
    async create(data) {
      const item = normalizeItem(data);

      return write((connection, context) => {
        checkAlias(connection, item, null);

        return existing(connection, ITEMS_TABLE.insert(connection, item, context));
      });
    },

    async list() {
      return (await read((connection) => ITEMS_TABLE.list(connection).map((row) => ITEMS_TABLE.decode(row)))) ?? [];
    },

    async remove(id) {
      await write(
        (connection, context) => {
          existing(connection, id);
          ITEMS_TABLE.remove(connection, id, context);
        },
        () => {
          throw itemNotFoundError(id);
        },
      );
    },

    // Después del CAE, como el `touch` de clientes: con la base tomada falla enseguida (y se avisa), no espera.
    async touch(ids) {
      await write(
        (connection, context) => ids.forEach((id) => ITEMS_TABLE.touch(connection, id, context)),
        () => undefined,
        { quick: true },
      );
    },

    async update(updates) {
      return write(
        (connection, context) =>
          updates.map(({ changes, expectedUpdatedAt, id }) => {
            const stored = existing(connection, id);

            if (stored.updatedAt !== expectedUpdatedAt) {
              throw itemChangedError();
            }

            if (Object.keys(changes).length === 0) {
              return stored;
            }

            const item = normalizeItem(applyChanges<ItemData>(stored, changes));

            checkAlias(connection, item, id);
            ITEMS_TABLE.update(connection, stored, item, context);

            return existing(connection, id);
          }),
        () => {
          throw itemNotFoundError(updates[0]?.id ?? '');
        },
      );
    },
  };
}
