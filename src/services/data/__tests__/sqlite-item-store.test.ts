import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { companyClient, personClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import { itemData } from '../../../modules/items/__tests__/items.fixtures';
import type { ItemStore, StoredItem } from '../../../modules/items/item-store';
import { type ClientsDatabaseOptions, openSqliteClientStore, openSqliteItemStore } from '../index';

import {
  clientsFile,
  CUIT,
  inspect,
  movableClock,
  NOW,
  scalar,
  temporaryDataDirectory,
  VERSION,
} from './local-data.fixtures';

/*
 * Los ítems guardados sobre bases reales: el store, el todo o nada de los precios y la menor 1002 de clientes.db, que
 * solo suma una tabla.
 */

/** Con `last` en 1001, los pasos que conoce un ARCLI 2.9. */
const schema = vi.hoisted(() => ({ last: Infinity }));

vi.mock('../clients-schema', async (original) => {
  const actual = await original<typeof import('../clients-schema')>();

  return {
    ...actual,
    get CLIENTS_MIGRATIONS() {
      return actual.CLIENTS_MIGRATIONS.filter(({ version }) => version <= schema.last);
    },
  };
});

afterEach(() => {
  schema.last = Infinity;
});

type StoreOptions = Partial<Omit<ClientsDatabaseOptions, 'dataDirectory'>>;

const optionsOf = (dataDirectory: string, options: StoreOptions = {}): ClientsDatabaseOptions => ({
  clock: movableClock(),
  cuit: CUIT,
  version: VERSION,
  ...options,
  dataDirectory,
});
const openItems = (dataDirectory: string, options?: StoreOptions) =>
  openSqliteItemStore(optionsOf(dataDirectory, options));
const openClients = (dataDirectory: string, options?: StoreOptions) =>
  openSqliteClientStore(optionsOf(dataDirectory, options));

const pricesOf = async (store: ItemStore) =>
  Object.fromEntries((await store.list()).map(({ descripcion, precio }) => [descripcion, precio]));

const newPrice = ({ id, updatedAt }: StoredItem, precio: number) => ({
  changes: { precio },
  expectedUpdatedAt: updatedAt,
  id,
});

describe('SqliteItemStore', () => {
  it('sin base, leer no crea nada y cambiar o eliminar da ITEM_NOT_FOUND', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openItems(dataDirectory);

    await expect(store.list()).resolves.toEqual([]);
    await expect(store.remove('x')).rejects.toMatchObject({ code: 'ITEM_NOT_FOUND' });
    await expect(store.update([{ changes: { precio: 1 }, expectedUpdatedAt: NOW, id: 'x' }])).rejects.toMatchObject({
      code: 'ITEM_NOT_FOUND',
    });
    expect(existsSync(join(dataDirectory, 'datos'))).toBe(false);
  });

  it('guarda el precio exacto y lo devuelve igual, con todos sus datos', async () => {
    const dataDirectory = temporaryDataDirectory();
    const data = itemData({
      alias: 'yerba',
      codigo: 'YER-1',
      moneda: 'DOL',
      precio: 9_999_999_999_999.99,
      unidad: 'kg',
    });
    const created = await openItems(dataDirectory).create(data);

    expect(created).toEqual({ ...data, createdAt: NOW, id: created.id, updatedAt: NOW });
    await expect(openItems(dataDirectory).list()).resolves.toEqual([created]);
    expect(inspect(clientsFile(dataDirectory), (database) => scalar(database, 'SELECT precio FROM items'))).toBe(
      '9999999999999.99',
    );
  });

  it('cambia solo lo que se pasa, y null vacía', async () => {
    const store = openItems(temporaryDataDirectory());
    const created = await store.create(itemData({ alias: 'remera', codigo: 'REM-1' }));
    const [updated] = await store.update([
      { changes: { alias: null, precio: 16500 }, expectedUpdatedAt: created.updatedAt, id: created.id },
    ]);

    expect(updated).toEqual({
      ...itemData({ codigo: 'REM-1', precio: 16500 }),
      createdAt: NOW,
      id: created.id,
      updatedAt: updated?.updatedAt,
    });
    expect(updated?.updatedAt).not.toBe(created.updatedAt);
  });

  it('el alias es único entre los vigentes; el de uno eliminado se puede volver a usar', async () => {
    const store = openItems(temporaryDataDirectory());
    const first = await store.create(itemData({ alias: 'remera' }));
    const second = await store.create(itemData({ descripcion: 'Remera lisa' }));

    await expect(store.create(itemData({ alias: 'REMERA' }))).rejects.toMatchObject({ code: 'ITEM_ALREADY_EXISTS' });
    await expect(
      store.update([{ changes: { alias: 'remera' }, expectedUpdatedAt: second.updatedAt, id: second.id }]),
    ).rejects.toMatchObject({ code: 'ITEM_ALREADY_EXISTS' });

    await store.remove(first.id);
    await expect(store.create(itemData({ alias: 'remera' }))).resolves.toMatchObject({ alias: 'remera' });
  });

  it('anota el último uso de varios sin cambiar lo demás, y saltea el que ya no está', async () => {
    const store = openItems(temporaryDataDirectory());
    const used = await store.create(itemData());
    const other = await store.create(itemData({ alias: 'otra' }));
    const removed = await store.create(itemData({ alias: 'borrada' }));

    await store.remove(removed.id);
    await store.touch([used.id, removed.id]);

    const items = await store.list();

    expect(items).toHaveLength(2);
    expect(items.find(({ id }) => id === used.id)).toEqual({ ...used, lastUsedAt: expect.any(String) });
    expect(items.find(({ id }) => id === other.id)).toEqual(other);
  });

  it('eliminar vacía los datos de la fila, también en el archivo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openItems(dataDirectory);
    const { id } = await store.create(itemData({ alias: 'secreto', codigo: 'SEC-1', descripcion: 'Producto secreto' }));

    await store.remove(id);

    await expect(store.list()).resolves.toEqual([]);
    await expect(store.remove(id)).rejects.toMatchObject({ code: 'ITEM_NOT_FOUND' });
    expect(
      inspect(clientsFile(dataDirectory), (database) =>
        database.prepare('SELECT alias, borrado_el, codigo, descripcion, precio FROM items').get(),
      ),
    ).toEqual({ alias: null, borrado_el: NOW, codigo: null, descripcion: '', precio: '' });
    expect(readFileSync(clientsFile(dataDirectory)).toString('latin1')).not.toMatch(/Producto secreto|SEC-1/);
  });
});

describe('SqliteItemStore: update cambia todos o ninguno', () => {
  async function threeItems() {
    const dataDirectory = temporaryDataDirectory();
    const store = openItems(dataDirectory);
    const saved = [
      await store.create(itemData({ descripcion: 'Uno', precio: 100 })),
      await store.create(itemData({ descripcion: 'Dos', precio: 200 })),
      await store.create(itemData({ descripcion: 'Tres', precio: 300 })),
    ] as const;

    return { dataDirectory, saved, store };
  }

  it('cambia varios y los devuelve en el orden pedido', async () => {
    const { saved, store } = await threeItems();
    const updated = await store.update([newPrice(saved[2], 330), newPrice(saved[0], 110)]);

    expect(updated.map(({ descripcion, precio }) => [descripcion, precio])).toEqual([
      ['Tres', 330],
      ['Uno', 110],
    ]);
    await expect(pricesOf(store)).resolves.toEqual({ Dos: 200, Tres: 330, Uno: 110 });
  });

  it('sin cambios, controla que siga igual pero no lo escribe', async () => {
    const { saved, store } = await threeItems();
    const [first, second] = saved;
    const unchanged = { changes: {}, expectedUpdatedAt: second.updatedAt, id: second.id };

    await expect(store.update([newPrice(first, 110), unchanged])).resolves.toEqual([
      expect.objectContaining({ precio: 110 }),
      second,
    ]);

    const [changed] = await store.update([newPrice(second, 999)]);

    await expect(store.update([unchanged])).rejects.toMatchObject({ code: 'ITEM_CHANGED' });
    expect(changed?.updatedAt).not.toBe(second.updatedAt);
  });

  it.each<[string, string, (store: ItemStore, last: StoredItem) => Promise<number>]>([
    [
      'lo cambió otro ARCLI',
      'ITEM_CHANGED',
      async (store, last) => (await store.update([newPrice(last, 999)])).length && 330,
    ],
    ['lo eliminó otro ARCLI', 'ITEM_NOT_FOUND', async (store, last) => store.remove(last.id).then(() => 330)],
    ['queda con un precio inválido', 'INPUT_VALIDATION_ERROR', () => Promise.resolve(-1)],
  ])('si el último %s, no cambia ninguno', async (_name, code, before) => {
    const { dataDirectory, saved, store } = await threeItems();
    const price = await before(store, saved[2]);
    const untouched = await store.list();

    await expect(
      openItems(dataDirectory).update([newPrice(saved[0], 110), newPrice(saved[1], 220), newPrice(saved[2], price)]),
    ).rejects.toMatchObject({ code });
    await expect(store.list()).resolves.toEqual(untouched);
  });
});

describe('clientes.db menor 1002: los ítems', () => {
  const version = (file: string) => inspect(file, (database) => scalar(database, 'PRAGMA user_version'));

  /** Una base como la deja la 2.9.0: en la 1001, con dos clientes y sin tabla de ítems. */
  async function base1001() {
    const dataDirectory = temporaryDataDirectory();

    schema.last = 1001;
    await openClients(dataDirectory).create(companyClient());
    await openClients(dataDirectory).create(personClient());

    const clients = await openClients(dataDirectory).list();

    schema.last = Infinity;

    const file = clientsFile(dataDirectory);

    expect(version(file)).toBe(1001);
    expect(
      inspect(file, (database) => scalar(database, "SELECT count(*) FROM sqlite_master WHERE name = 'items'")),
    ).toBe(0);

    return { clients, dataDirectory, file };
  }

  it('abre una base 1001, la migra con una copia previa y conserva los clientes', async () => {
    const { clients, dataDirectory, file } = await base1001();
    const item = await openItems(dataDirectory, { backups: { enabled: false } }).create(itemData());

    expect(version(file)).toBe(1002);
    await expect(openClients(dataDirectory).list()).resolves.toEqual(clients);
    await expect(openItems(dataDirectory).list()).resolves.toEqual([item]);

    const folder = join(dirname(file), 'copias');
    const copies = readdirSync(folder);

    expect(copies).toEqual([expect.stringMatching(/^clientes-2026-11-26-120000-antes-de-1002\.db$/)]);

    // La copia es la base de antes: en la 1001 y con los mismos clientes.
    const restored = temporaryDataDirectory();

    expect(version(join(folder, copies[0] ?? ''))).toBe(1001);
    await openClients(restored).create(companyClient());
    copyFileSync(join(folder, copies[0] ?? ''), clientsFile(restored));
    schema.last = 1001;
    await expect(openClients(restored).list()).resolves.toEqual(clients);
  });

  it('un ARCLI de la 1001 lee, agrega, cambia y elimina clientes en una base 1002, sin tocar los ítems', async () => {
    const { clients, dataDirectory, file } = await base1001();
    const item = await openItems(dataDirectory).create(itemData({ alias: 'remera' }));

    schema.last = 1001;

    const old = openClients(dataDirectory);
    const [first, second] = clients;

    await expect(old.list()).resolves.toEqual(clients);
    await old.update(first?.id ?? '', { notas: 'Desde la 2.9' }, { expectedUpdatedAt: first?.updatedAt ?? '' });
    await old.remove(second?.id ?? '');

    const added = await old.create(companyClient({ alias: 'nuevo', numeroDocumento: '27222222228' }));

    schema.last = Infinity;

    expect(version(file)).toBe(1002);
    await expect(openItems(dataDirectory).list()).resolves.toEqual([item]);

    const after = await openClients(dataDirectory).list();

    expect(after).toHaveLength(2);
    expect(after).toEqual(
      expect.arrayContaining([added, expect.objectContaining({ id: first?.id, notas: 'Desde la 2.9' })]),
    );
  });

  // Sin la tabla (alguien la borró a mano), se vuelve a crear al guardar y se avisa, como con las de clientes.
  it('si falta la tabla de ítems, guardar uno la repone y avisa', async () => {
    const dataDirectory = temporaryDataDirectory();
    const restored: string[] = [];

    await openItems(dataDirectory).create(itemData());
    inspect(clientsFile(dataDirectory), (database) => database.exec('DROP TABLE items'));
    await openItems(dataDirectory, { onTablesRestored: (tables) => restored.push(...tables) }).create(itemData());

    expect(restored).toEqual(['items']);
  });
});
