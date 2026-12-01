import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  CLIENT_CUIT,
  CLIENT_CUIT_DASHED,
  companyClient,
  foreignClient,
  personClient,
} from '../../../modules/clients/__tests__/client-store.fixtures';
import type { ClientStore } from '../../../modules/clients/client-store';
import type { SqliteMigration } from '../migrations';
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

const TOUCHED_AT = '2026-11-20T08:07:06.000Z';
const LATER = '2026-11-26T16:00:00.000Z';

/** Una menor 1002 de prueba: una columna nullable más en `clientes`. */
const EXTRA_COLUMN: SqliteMigration = {
  up: (exec) => exec('ALTER TABLE clientes ADD COLUMN whatsapp TEXT'),
  version: 1002,
};

describe('SqliteClientStore: privacidad (CLIENTES-1, decidido el 1/12)', () => {
  // Con `secure_delete`, SQLite pone en cero lo que se borra de una página en vez de dejarlo como espacio libre.
  // También el alias, el último uso y la razón social de búsqueda (en minúsculas y sin tildes), con el id en mayúsculas.
  it('después de eliminar, ni las filas ni el archivo tienen en ningún byte los datos personales', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = openClients(dataDirectory, { clock });
    const created = await store.create(
      companyClient({ contacto: 'María Gómez', notas: 'Prefiere transferencia', telefono: '+54 11 5555-0000' }),
    );

    clock.set(TOUCHED_AT);
    await store.touch(created.id);
    clock.set(LATER);
    await store.remove(created.id.toUpperCase());

    const raw = rawFile(dataDirectory);
    const rows = inspect(clientsFile(dataDirectory), (database) =>
      JSON.stringify([
        database.prepare('SELECT * FROM clientes').all(),
        database.prepare('SELECT * FROM contactos').all(),
      ]),
    );

    for (const personal of [
      'Distribuidora',
      'distribuidora nandu srl',
      'Pájaro Azul',
      'loro',
      TOUCHED_AT,
      CLIENT_CUIT,
      'Calle Falsa',
      'compras@example.com',
      '5555-0000',
      'María Gómez',
      'Prefiere transferencia',
    ]) {
      expect(rows.includes(personal), `quedó "${personal}" en las filas`).toBe(false);
      expect(raw.includes(asStored(personal)), `quedó "${personal}" en el archivo`).toBe(false);
    }
  });

  // Una menor futura suma una columna personal: un ARCLI que no la conoce también la vacía al eliminar.
  it('eliminar vacía también las columnas de una menor que no conoce', async () => {
    const dataDirectory = temporaryDataDirectory();
    const created = await openClients(dataDirectory, { extraMigrations: [EXTRA_COLUMN] }).create(companyClient());

    inspect(clientsFile(dataDirectory), (database) =>
      database.prepare(`UPDATE clientes SET whatsapp = 'Whatsapp Secreto' WHERE id = '${created.id}'`).run(),
    );

    await openClients(dataDirectory).remove(created.id);

    expect(
      inspect(clientsFile(dataDirectory), (database) =>
        database.prepare(`SELECT whatsapp, borrado_el FROM clientes WHERE id = '${created.id}'`).get(),
      ),
    ).toEqual({ borrado_el: NOW, whatsapp: null });
    expect(rawFile(dataDirectory).includes('Whatsapp Secreto')).toBe(false);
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

describe('SqliteClientStore: arreglos de la revisión (CLIENTES-1 PR 1)', () => {
  // Un CUIT y un CUIL con el mismo número son la misma persona: `resolve` por número no puede elegir uno.
  it('el mismo número como CUIT y como CUIL: CLIENT_ALREADY_EXISTS con el campo documento', async () => {
    const store = openClients(temporaryDataDirectory());

    await store.create(companyClient());

    await expect(store.create(personClient({ numeroDocumento: CLIENT_CUIT, tipoDocumento: 86 }))).rejects.toMatchObject(
      { code: 'CLIENT_ALREADY_EXISTS', details: { campo: 'documento' } },
    );
  });

  // Una menor que este ARCLI no conoce se lee y se escribe igual, sin bajarla.
  it('una base con una menor desconocida se lee, se cambia y se crea igual', async () => {
    const dataDirectory = temporaryDataDirectory();
    const created = await openClients(dataDirectory, { extraMigrations: [EXTRA_COLUMN] }).create(companyClient());
    const store = openClients(dataDirectory);

    await expect(store.resolve('loro')).resolves.toEqual(created);
    await expect(store.list()).resolves.toEqual([created]);
    await store.touch(created.id);
    await expect(
      store.update(created.id, { notas: 'Sigue' }, { expectedUpdatedAt: created.updatedAt }),
    ).resolves.toMatchObject({ notas: 'Sigue' });
    await expect(store.create(personClient())).resolves.toMatchObject({ nombre: 'Juan Pérez' });
    expect(inspect(clientsFile(dataDirectory), (database) => database.prepare('PRAGMA user_version').get())).toEqual({
      user_version: 1002,
    });
  });

  it('list encuentra por el documento escrito con guiones o puntos', async () => {
    const store = openClients(temporaryDataDirectory());
    const company = await store.create(companyClient());
    const person = await store.create(personClient());

    await expect(store.list(CLIENT_CUIT_DASHED)).resolves.toEqual([company]);
    await expect(store.list('12.345.678')).resolves.toEqual([person]);
  });

  it('update, remove y touch aceptan el id en mayúsculas, como findById', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(companyClient());
    const upper = created.id.toUpperCase();

    await store.touch(upper);
    await expect(store.update(upper, { notas: 'x' }, { expectedUpdatedAt: created.updatedAt })).resolves.toMatchObject({
      id: created.id,
      notas: 'x',
    });
    await store.remove(upper);
    await expect(store.findById(created.id)).resolves.toBeUndefined();
  });

  // Los nunca usados van por razón social; uno sin razón social (solo documento) va al final.
  it('list pone al final, entre los nunca usados, los que no tienen razón social', async () => {
    const store = openClients(temporaryDataDirectory());
    const unnamed = await store.create(personClient({ nombre: undefined }));
    const foreign = await store.create(foreignClient());
    const company = await store.create(companyClient());

    expect((await store.list()).map(({ id }) => id)).toEqual([foreign.id, company.id, unnamed.id]);
  });

  it('si la copia diaria falla, lo guardado vale y se avisa con onBackupFailed', async () => {
    const dataDirectory = temporaryDataDirectory();
    const failures: unknown[] = [];

    await openClients(dataDirectory).create(personClient());
    // Un archivo en el lugar de la carpeta de copias: la copia no se puede hacer.
    writeFileSync(join(dataDirectory, 'datos', CUIT, 'copias'), '');

    const store = openClients(dataDirectory, {
      backups: { enabled: true },
      onBackupFailed: (failure) => failures.push(failure),
    });
    const created = await store.create(companyClient());

    expect(failures).toEqual([{ reason: expect.any(String) }]);
    await expect(store.findById(created.id)).resolves.toEqual(created);
  });

  it('update con una clave en undefined no la toca', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(companyClient());

    await expect(
      store.update(created.id, { domicilio: undefined, notas: 'x' }, { expectedUpdatedAt: created.updatedAt }),
    ).resolves.toMatchObject({ domicilio: created.domicilio, notas: 'x' });
  });
});
