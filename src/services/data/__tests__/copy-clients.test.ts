import { expect, it } from 'vitest';

import { companyClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import { itemData } from '../../../modules/items/__tests__/items.fixtures';
import { COPIED_COLUMNS } from '../copy-clients';
import { type ClientsDatabaseOptions, copyClientsAndItems, openSqliteClientStore, openSqliteItemStore } from '../index';

import {
  clientsFile,
  CUIT,
  inspect,
  movableClock,
  OTHER_CUIT,
  temporaryDataDirectory,
  VERSION,
} from './local-data.fixtures';

/** Copiar los clientes y los ítems de un CUIT a otro, sobre bases reales. */
const setUp = async () => {
  const dataDirectory = temporaryDataDirectory();
  const optionsOf = (cuit: string): ClientsDatabaseOptions => ({
    clock: movableClock(),
    cuit,
    dataDirectory,
    version: VERSION,
  });
  const [from, to] = [optionsOf(CUIT), optionsOf(OTHER_CUIT)];
  const client = await openSqliteClientStore(from).create({
    ...companyClient(),
    valoresPorDefecto: { abc: { concepto: 'servicios', cuenta: 'banco' } },
  });

  await openSqliteItemStore(from).create(itemData());

  return { client, dataDirectory, from, to };
};

it('copia todo lo del cliente menos la cuenta bancaria, que es de la config del otro', async () => {
  const { client, from, to } = await setUp();

  expect(await copyClientsAndItems(from, to)).toEqual({
    clients: 1,
    items: 1,
    kind: 'copiado',
    withoutAccount: 1,
  });
  expect(await openSqliteClientStore(to).list()).toEqual([
    { ...client, valoresPorDefecto: { abc: { concepto: 'servicios' } } },
  ]);
  expect(await openSqliteItemStore(to).list()).toEqual(await openSqliteItemStore(from).list());
  expect(await openSqliteClientStore(from).list(), 'el original no cambia').toEqual([client]);
});

it('si falla en el medio no queda nada, y repetido copia todo', async () => {
  const { dataDirectory, from, to } = await setUp();
  const file = clientsFile(dataDirectory, OTHER_CUIT);

  // Una base ya creada y vacía, que no deja guardar ítems: van al final.
  await openSqliteItemStore(to).remove((await openSqliteItemStore(to).create(itemData())).id);
  inspect(file, (database) =>
    database.exec("CREATE TRIGGER corte BEFORE INSERT ON items BEGIN SELECT RAISE(ABORT, 'corte'); END"),
  );

  await expect(copyClientsAndItems(from, to)).rejects.toThrow('corte');
  expect(await openSqliteClientStore(to).list()).toEqual([]);

  inspect(file, (database) => database.exec('DROP TRIGGER corte'));
  expect(await copyClientsAndItems(from, to)).toMatchObject({ kind: 'copiado' });
  expect(await copyClientsAndItems(from, to), 'ya estaba').toMatchObject({ kind: 'copiado' });
  expect(await openSqliteClientStore(to).list()).toHaveLength(1);
});

it('después de eliminar lo copiado se puede copiar de nuevo', async () => {
  const { client, from, to } = await setUp();

  await copyClientsAndItems(from, to);
  await openSqliteClientStore(to).remove(client.id);
  expect(await copyClientsAndItems(from, to), 'queda el ítem').toEqual({ kind: 'ya-tiene' });

  for (const { id } of await openSqliteItemStore(to).list()) {
    await openSqliteItemStore(to).remove(id);
  }

  expect(await copyClientsAndItems(from, to)).toMatchObject({ clients: 1, items: 1, kind: 'copiado' });
  expect(await openSqliteClientStore(to).list()).toMatchObject([{ emails: client.emails, id: client.id }]);
});

it('copia todas las columnas: una nueva del esquema no se pierde sin aviso', async () => {
  const { dataDirectory } = await setUp();

  for (const [table, copied] of Object.entries(COPIED_COLUMNS)) {
    const columns = inspect(clientsFile(dataDirectory), (database) =>
      database.prepare(`PRAGMA table_info(${table})`).all(),
    ).map(({ name }) => String(name));
    const own = table === 'contactos' ? ['borrado_el', 'id'] : ['borrado_el'];

    expect([...copied, ...own].sort(), table).toEqual(columns.sort());
  }
});
