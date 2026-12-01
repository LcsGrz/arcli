import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { CLIENT_CUIT, companyClient, personClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import type { ClientStore } from '../../../modules/clients/client-store';
import { openSqliteClientStore, type SqliteClientStoreOptions } from '../sqlite-client-store';

import { clientsFile, CUIT, inspect, movableClock, NOW, temporaryDataDirectory, VERSION } from './local-data.fixtures';

/*
 * CLIENTES-1 PR 1, lo decidido el 1/12 que no cubren los tests de aceptación: `secure_delete`, el código del conflicto
 * de `update`, vaciar los contactos que se sacan, los documentos inválidos y no crear la base sin necesidad.
 */

function openClients(
  dataDirectory: string,
  options: Partial<Omit<SqliteClientStoreOptions, 'dataDirectory'>> = {},
): ClientStore {
  return openSqliteClientStore({ clock: movableClock(), cuit: CUIT, version: VERSION, ...options, dataDirectory });
}

/** Los bytes del archivo como texto: lo que quedó en el disco, también en páginas libres o celdas viejas. */
const rawFile = (dataDirectory: string) => readFileSync(clientsFile(dataDirectory)).toString('latin1');

/** En latin1, como lo lee `rawFile`: los textos con tildes se buscan por sus bytes UTF-8. */
const asStored = (value: string) => Buffer.from(value, 'utf8').toString('latin1');

describe('SqliteClientStore: privacidad (CLIENTES-1, decidido el 1/12)', () => {
  // Con `secure_delete`, SQLite pone en cero lo que se borra de una página en vez de dejarlo como espacio libre.
  it('después de eliminar, el archivo no tiene en ningún byte los datos personales', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openClients(dataDirectory);
    const created = await store.create(
      companyClient({ contacto: 'María Gómez', notas: 'Prefiere transferencia', telefono: '+54 11 5555-0000' }),
    );

    await store.remove(created.id);

    const raw = rawFile(dataDirectory);

    for (const personal of [
      'Distribuidora',
      'Pájaro Azul',
      CLIENT_CUIT,
      'Calle Falsa',
      'compras@example.com',
      '5555-0000',
      'María Gómez',
      'Prefiere transferencia',
    ]) {
      expect(raw.includes(asStored(personal)), `quedó "${personal}" en el archivo`).toBe(false);
    }
  });

  it('un email que se saca con update queda vacío y borrado, también en el archivo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = openClients(dataDirectory, { clock });
    const created = await store.create(companyClient({ emails: ['viejo@example.com', 'sigue@example.com'] }));

    clock.set('2026-11-26T16:00:00.000Z');

    const updated = await store.update(
      created.id,
      { emails: ['sigue@example.com'] },
      { expectedUpdatedAt: created.updatedAt },
    );

    expect(updated.emails).toEqual(['sigue@example.com']);
    expect(
      inspect(clientsFile(dataDirectory), (database) =>
        database.prepare('SELECT valor, valor_normalizado, borrado_el FROM contactos ORDER BY id').all(),
      ),
    ).toEqual([
      { borrado_el: '2026-11-26T16:00:00.000Z', valor: '', valor_normalizado: '' },
      { borrado_el: null, valor: 'sigue@example.com', valor_normalizado: 'sigue@example.com' },
    ]);
    expect(rawFile(dataDirectory).includes('viejo@example.com')).toBe(false);
  });
});

describe('SqliteClientStore: update concurrente (CLIENTES-1)', () => {
  it('con un updatedAt viejo da CLIENT_CHANGED', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = openClients(dataDirectory, { clock });
    const created = await store.create(companyClient());

    clock.set('2026-11-26T16:00:00.000Z');
    await store.update(created.id, { domicilio: 'Primero 1' }, { expectedUpdatedAt: created.updatedAt });

    await expect(
      store.update(created.id, { domicilio: 'Segundo 2' }, { expectedUpdatedAt: created.updatedAt }),
    ).rejects.toMatchObject({
      code: 'CLIENT_CHANGED',
      message: 'Otro ARCLI cambió este cliente mientras lo editabas: volvé a abrirlo.',
    });
  });

  // Dos cambios en el mismo ms (o con el reloj atrasado) no dejan el mismo `updatedAt`: el segundo editor lo nota.
  it('con el reloj quieto, cada cambio deja un updatedAt distinto y el viejo da CLIENT_CHANGED', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(companyClient());
    const first = await store.update(created.id, { notas: 'Uno' }, { expectedUpdatedAt: created.updatedAt });

    expect(first.updatedAt).not.toBe(created.updatedAt);
    expect(Date.parse(first.updatedAt)).toBeGreaterThan(Date.parse(NOW));
    await expect(
      store.update(created.id, { notas: 'Dos' }, { expectedUpdatedAt: created.updatedAt }),
    ).rejects.toMatchObject({ code: 'CLIENT_CHANGED' });
  });

  it('touch no cambia updatedAt: usar un cliente no frena a quien lo está editando', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(companyClient());

    await store.touch(created.id);

    await expect(
      store.update(created.id, { notas: 'Sigue' }, { expectedUpdatedAt: created.updatedAt }),
    ).resolves.toMatchObject({ notas: 'Sigue' });
  });
});

describe('SqliteClientStore: sin base y datos inválidos (CLIENTES-1)', () => {
  it.each([
    ['remove', (store: ClientStore) => store.remove('3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b')],
    ['touch', (store: ClientStore) => store.touch('3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b')],
    [
      'update',
      (store: ClientStore) =>
        store.update('3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b', { notas: 'x' }, { expectedUpdatedAt: NOW }),
    ],
  ])('%s sin base da CLIENT_NOT_FOUND y no crea nada', async (_name, operation) => {
    const dataDirectory = temporaryDataDirectory();

    await expect(operation(openClients(dataDirectory))).rejects.toMatchObject({ code: 'CLIENT_NOT_FOUND' });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  // Las reglas de siempre de `--cuit` y `--dni` (lib/identity): un CUIT con el dígito verificador mal no se guarda.
  it.each([
    ['un CUIT con el dígito verificador mal', { numeroDocumento: '30711111112', tipoDocumento: 80 }],
    ['un DNI de 5 dígitos', { numeroDocumento: '12345', tipoDocumento: 96 }],
    ['un tipo de documento que no es CUIT, CUIL ni DNI', { numeroDocumento: '12345678', tipoDocumento: 94 }],
    ['un número sin tipo', { tipoDocumento: undefined }],
  ])('%s no se guarda', async (_name, overrides) => {
    const dataDirectory = temporaryDataDirectory();

    await expect(openClients(dataDirectory).create(personClient(overrides))).rejects.toMatchObject({
      code: 'INPUT_VALIDATION_ERROR',
    });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  it('un teléfono y una persona de contacto vuelven como se guardaron', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(personClient({ contacto: 'Ana', telefono: '+54 11 5555-0000' }));

    await expect(store.findById(created.id)).resolves.toMatchObject({
      contacto: 'Ana',
      telefono: '+54 11 5555-0000',
    });
  });
});
