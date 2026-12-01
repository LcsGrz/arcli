import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  CLIENT_CUIT,
  CLIENT_CUIT_DASHED,
  type ClientData,
  type ClientStore,
  companyClient,
  foreignClient,
  OTHER_CLIENT_CUIT,
  personClient,
  type SqliteClientStoreOptions,
} from '../../../modules/clients/__tests__/client-store.fixtures';
import * as data from '../index';

import {
  APPLICATION_ID,
  clientsFile,
  CUIT,
  inspect,
  movableClock,
  NOW,
  scalar,
  SCHEMA_V1,
  temporaryDataDirectory,
  VERSION,
} from './local-data.fixtures';

/*
 * CLIENTES-1 PR 1 (diseño, secciones 2 y 6, y lo decidido el 1/12): el store de clientes.db sobre SQLite, con bases
 * reales en una carpeta temporal. Firmas supuestas en src/modules/clients/__tests__/client-store.fixtures.ts.
 */

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;
const LATER = '2026-11-26T16:00:00.000Z';

/** El store desde el index del paquete de datos, como lo va a usar el CLI. */
function openClients(
  dataDirectory: string,
  options: Partial<Omit<SqliteClientStoreOptions, 'dataDirectory'>> = {},
): ClientStore {
  const open = (data as Record<string, unknown>).openSqliteClientStore;

  expect(open, 'openSqliteClientStore todavía no está en src/services/data/index.ts (CLIENTES-1 PR 1)').toBeTypeOf(
    'function',
  );

  return (open as (options: SqliteClientStoreOptions) => ClientStore)({
    clock: movableClock(),
    cuit: CUIT,
    version: VERSION,
    ...options,
    dataDirectory,
  });
}

/** Todo el texto que quedó en las filas de `clientes` y `contactos`, mirando el archivo sin pasar por el store. */
function storedText(dataDirectory: string): string {
  return inspect(clientsFile(dataDirectory), (database) =>
    JSON.stringify([
      database.prepare('SELECT * FROM clientes').all(),
      database.prepare('SELECT * FROM contactos').all(),
    ]),
  );
}

/** `datos/<CUIT>/copias/`: las copias de clientes.db. */
function clientBackups(dataDirectory: string): string[] {
  const folder = join(dataDirectory, 'datos', CUIT, 'copias');

  return existsSync(folder) ? readdirSync(folder).sort() : [];
}

const DAILY_CLIENTS_BACKUP = /^clientes-2026-11-26(?!.*antes-de).*\.db$/;
const MIGRATION_CLIENTS_BACKUP = /^clientes-2026-11-26.*antes-de.*\.db$/;

describe('SqliteClientStore: sin base (CLIENTES-1)', () => {
  // Leer no crea nada: un comando que solo busca no deja una base vacía.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('list, findById, findByAlias y findByDocument sin base no encuentran nada y no crean datos/', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openClients(dataDirectory);

    await expect(store.list()).resolves.toEqual([]);
    await expect(store.findById('3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b')).resolves.toBeUndefined();
    await expect(store.findByAlias('loro')).resolves.toBeUndefined();
    await expect(store.findByDocument(CLIENT_CUIT)).resolves.toBeUndefined();
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('resolve sin base da CLIENT_NOT_FOUND y no crea nada', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(openClients(dataDirectory).resolve('loro')).rejects.toMatchObject({ code: 'CLIENT_NOT_FOUND' });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  // `../x` llevaría la base afuera de datos/.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('con un CUIT emisor inválido, create lanza y no crea nada', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(openClients(dataDirectory, { cuit: '../x' }).create(companyClient())).rejects.toThrow(/CUIT/);
    expect(readdirSync(dataDirectory)).toEqual([]);
  });
});

describe('SqliteClientStore: crear y leer (CLIENTES-1)', () => {
  // Todos los datos decididos el 1/12, ida y vuelta.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('guarda y devuelve todos los datos, con un id UUID y las fechas del reloj', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openClients(dataDirectory);
    const client: ClientData = companyClient({
      contacto: 'María Gómez',
      emails: ['compras@example.com', 'pagos@example.com'],
      extras: { 'arcli.padron': { nombre: 'Distribuidora Ñandú SRL' } },
      notas: 'Factura a fin de mes',
      padronConsultadoEl: '2026-11-20T12:00:00.000Z',
      telefono: '+54 11 5555-0000',
      valoresPorDefecto: {
        abc: {
          alicuota: '21',
          concepto: 'servicios',
          condicionVenta: 'transferencia',
          descripcion: 'Soporte',
          moneda: 'PES',
        },
        e: { idioma: 'es', incoterm: 'FOB' },
      },
    });

    const created = await store.create(client);

    expect(created).toEqual({ ...client, createdAt: NOW, id: expect.stringMatching(UUID), updatedAt: NOW });
    await expect(store.findById(created.id)).resolves.toEqual(created);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('un cliente del exterior, sin documento argentino, también se guarda', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(foreignClient());

    await expect(store.findByAlias('acme-us')).resolves.toEqual(created);
    expect(created).toMatchObject({ idImpositivo: 'US-000-TEST', pais: 212 });
  });

  // El índice único distingue mayúsculas: el alias se normaliza antes de guardar y al buscar.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('normaliza el alias al guardar y lo encuentra escrito con mayúsculas y tildes', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(companyClient({ alias: 'Lóro' }));

    expect(created.alias).toBe('loro');
    await expect(store.findByAlias('LORO')).resolves.toMatchObject({ id: created.id });
  });

  // Un texto con la tilde aparte (NFD, como lo pega macOS) se busca y se muestra igual que uno en NFC.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('guarda la razón social en NFC', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(personClient({ nombre: 'Juan Pérez' }));

    expect(created.nombre).toBe('Juan Pérez');
  });

  // El mismo email con otras mayúsculas es el mismo: va una vez, como se escribió primero.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('un email repetido con otras mayúsculas va una sola vez', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(personClient({ emails: ['Juan@Example.org', 'juan@example.org'] }));

    expect(created.emails).toEqual(['Juan@Example.org']);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('findByDocument encuentra por los dígitos del documento', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(companyClient());

    await expect(store.findByDocument(CLIENT_CUIT)).resolves.toEqual(created);
    await expect(store.findByDocument(OTHER_CLIENT_CUIT)).resolves.toBeUndefined();
  });
});

describe('SqliteClientStore: datos inválidos (CLIENTES-1)', () => {
  // Validado en el borde, antes de abrir la base: un error claro y nada creado.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('sin razón social ni documento no se guarda, y no crea la base', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openClients(dataDirectory);

    await expect(store.create({ alias: 'sin-datos', domicilio: 'Calle Falsa 123' })).rejects.toMatchObject({
      code: 'INPUT_VALIDATION_ERROR',
    });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('uno del exterior sin país no se guarda', async () => {
    const store = openClients(temporaryDataDirectory());

    await expect(store.create(foreignClient({ pais: undefined }))).rejects.toMatchObject({
      code: 'INPUT_VALIDATION_ERROR',
    });
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails.each(['12345678', '3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b'])(
    'un alias %j (documento o id) no se guarda',
    async (alias) => {
      const store = openClients(temporaryDataDirectory());

      await expect(store.create(companyClient({ alias }))).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    },
  );
});

describe('SqliteClientStore: únicos entre los vigentes (CLIENTES-1)', () => {
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('el mismo documento otra vez: CLIENT_ALREADY_EXISTS con el campo documento', async () => {
    const store = openClients(temporaryDataDirectory());

    await store.create(companyClient());

    await expect(store.create(companyClient({ alias: 'otro', nombre: 'Otra SA' }))).rejects.toMatchObject({
      code: 'CLIENT_ALREADY_EXISTS',
      details: { campo: 'documento' },
    });
    await expect(store.list()).resolves.toHaveLength(1);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('el mismo alias con otras mayúsculas: CLIENT_ALREADY_EXISTS con el campo alias', async () => {
    const store = openClients(temporaryDataDirectory());

    await store.create(companyClient());

    await expect(
      store.create(companyClient({ alias: 'LORO', numeroDocumento: OTHER_CLIENT_CUIT })),
    ).rejects.toMatchObject({ code: 'CLIENT_ALREADY_EXISTS', details: { campo: 'alias' } });
  });

  // Uno eliminado ya no ocupa el documento ni el alias.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('después de eliminarlo, se puede volver a crear con el mismo documento y alias', async () => {
    const store = openClients(temporaryDataDirectory());
    const first = await store.create(companyClient());

    await store.remove(first.id);

    const second = await store.create(companyClient());

    expect(second.id).not.toBe(first.id);
    await expect(store.resolve('loro')).resolves.toMatchObject({ id: second.id });
  });
});

describe('SqliteClientStore: resolve (CLIENTES-1)', () => {
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('encuentra por id, por alias y por documento con o sin guiones', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(companyClient());

    await expect(store.resolve(created.id)).resolves.toEqual(created);
    await expect(store.resolve('Loro')).resolves.toEqual(created);
    await expect(store.resolve(CLIENT_CUIT)).resolves.toEqual(created);
    await expect(store.resolve(CLIENT_CUIT_DASHED)).resolves.toEqual(created);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('lo que no está da CLIENT_NOT_FOUND, también un eliminado', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(companyClient());

    await expect(store.resolve('otro')).rejects.toMatchObject({ code: 'CLIENT_NOT_FOUND' });
    await expect(store.resolve(OTHER_CLIENT_CUIT)).rejects.toMatchObject({ code: 'CLIENT_NOT_FOUND' });

    await store.remove(created.id);

    await expect(store.resolve(created.id)).rejects.toMatchObject({ code: 'CLIENT_NOT_FOUND' });
    await expect(store.resolve('loro')).rejects.toMatchObject({ code: 'CLIENT_NOT_FOUND' });
  });
});

describe('SqliteClientStore: list (CLIENTES-1)', () => {
  /** Los tres de ejemplo, cada uno con un dato que solo él tiene. */
  async function threeClients(store: ClientStore) {
    return {
      company: await store.create(companyClient()),
      foreign: await store.create(foreignClient()),
      person: await store.create(personClient()),
    };
  }

  const ids = (clients: readonly { readonly id: string }[]) => clients.map(({ id }) => id).sort();

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails.each([
    ['ñandu', 'company', 'la razón social, sin tildes'],
    ['PAJARO', 'company', 'el nombre de fantasía, sin mayúsculas'],
    ['acme-us', 'foreign', 'el alias'],
    ['3456', 'person', 'parte del documento'],
    ['EXAMPLE.ORG', 'person', 'un email'],
  ] as const)('con %j encuentra a %s, por %s', async (filter, expected, _field) => {
    const store = openClients(temporaryDataDirectory());
    const clients = await threeClients(store);

    expect(ids(await store.list(filter))).toEqual([clients[expected].id]);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('sin texto, todos; con un texto que no está en ninguno, ninguno', async () => {
    const store = openClients(temporaryDataDirectory());
    const clients = await threeClients(store);

    expect(ids(await store.list())).toEqual(ids(Object.values(clients)));
    await expect(store.list('zzz')).resolves.toEqual([]);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('no lista los eliminados', async () => {
    const store = openClients(temporaryDataDirectory());
    const clients = await threeClients(store);

    await store.remove(clients.company.id);

    expect(ids(await store.list())).toEqual(ids([clients.foreign, clients.person]));
  });

  // El último usado primero; los que nunca se usaron, después.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('ordena por último uso, del más nuevo al más viejo, y touch lo anota con el reloj', async () => {
    const clock = movableClock();
    const store = openClients(temporaryDataDirectory(), { clock });
    const clients = await threeClients(store);

    await store.touch(clients.foreign.id);
    clock.set(LATER);
    await store.touch(clients.company.id);

    const listed = await store.list();

    expect(listed.map(({ id }) => id)).toEqual([clients.company.id, clients.foreign.id, clients.person.id]);
    expect(listed.map(({ lastUsedAt }) => lastUsedAt)).toEqual([LATER, NOW, undefined]);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('touch de uno que no está da CLIENT_NOT_FOUND', async () => {
    const store = openClients(temporaryDataDirectory());

    await store.create(companyClient());

    await expect(store.touch('3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b')).rejects.toMatchObject({
      code: 'CLIENT_NOT_FOUND',
    });
  });
});

describe('SqliteClientStore: update (CLIENTES-1)', () => {
  // Cambia solo lo que se pasa; `null` vacía (lo que hace `--sin-<campo>`).
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('cambia lo que se pasa, vacía lo que viene en null y deja el resto', async () => {
    const clock = movableClock();
    const store = openClients(temporaryDataDirectory(), { clock });
    const created = await store.create(companyClient({ notas: 'Llamar antes' }));

    clock.set(LATER);

    const updated = await store.update(
      created.id,
      { domicilio: 'Av. Siempre Viva 742', emails: ['nuevo@example.com'], nombreFantasia: null },
      { expectedUpdatedAt: created.updatedAt },
    );

    expect(updated).toEqual({
      ...created,
      nombreFantasia: undefined,
      domicilio: 'Av. Siempre Viva 742',
      emails: ['nuevo@example.com'],
      updatedAt: LATER,
    });
    await expect(store.findById(created.id)).resolves.toEqual(updated);
    await expect(store.list('pajaro')).resolves.toEqual([]);
  });

  // Dos ARCLI con la misma ficha abierta: el segundo no pisa lo que guardó el primero.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('con un updatedAt viejo (otro lo cambió) lanza y no cambia nada', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const created = await openClients(dataDirectory, { clock }).create(companyClient());

    clock.set(LATER);

    const first = await openClients(dataDirectory, { clock }).update(
      created.id,
      { domicilio: 'Primero 1' },
      { expectedUpdatedAt: created.updatedAt },
    );
    const second = openClients(dataDirectory, { clock }).update(
      created.id,
      { domicilio: 'Segundo 2' },
      { expectedUpdatedAt: created.updatedAt },
    );

    await expect(second).rejects.toThrow();
    await expect(openClients(dataDirectory).findById(created.id)).resolves.toEqual(first);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('a un alias o documento de otro: CLIENT_ALREADY_EXISTS y no cambia nada', async () => {
    const store = openClients(temporaryDataDirectory());
    const company = await store.create(companyClient());
    const person = await store.create(personClient());

    await expect(
      store.update(person.id, { alias: 'loro' }, { expectedUpdatedAt: person.updatedAt }),
    ).rejects.toMatchObject({ code: 'CLIENT_ALREADY_EXISTS', details: { campo: 'alias' } });
    await expect(
      store.update(
        person.id,
        { numeroDocumento: CLIENT_CUIT, tipoDocumento: 80 },
        { expectedUpdatedAt: person.updatedAt },
      ),
    ).rejects.toMatchObject({ code: 'CLIENT_ALREADY_EXISTS', details: { campo: 'documento' } });
    await expect(store.findById(person.id)).resolves.toEqual(person);
    await expect(store.findById(company.id)).resolves.toEqual(company);
  });

  // Las mismas reglas que al crear: no puede quedar sin razón social ni documento.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('vaciar la razón social y el documento juntos no se acepta', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(personClient());

    await expect(
      store.update(
        created.id,
        { nombre: null, numeroDocumento: null, tipoDocumento: null },
        { expectedUpdatedAt: created.updatedAt },
      ),
    ).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    await expect(store.findById(created.id)).resolves.toEqual(created);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('uno que no está da CLIENT_NOT_FOUND', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(companyClient());

    await store.remove(created.id);

    await expect(
      store.update(created.id, { notas: 'x' }, { expectedUpdatedAt: created.updatedAt }),
    ).rejects.toMatchObject({ code: 'CLIENT_NOT_FOUND' });
  });
});

describe('SqliteClientStore: remove (CLIENTES-1, P7: marcar y vaciar)', () => {
  // Datos personales de terceros: eliminar no deja en la base nada de lo que identifica al cliente.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('marca borrado_el y no deja en clientes ni contactos ningún dato personal', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = openClients(dataDirectory, { clock });
    const created = await store.create(
      companyClient({
        contacto: 'María Gómez',
        extras: { 'arcli.padron': { domicilio: 'Calle Falsa 123, CABA' } },
        notas: 'Prefiere transferencia',
        telefono: '+54 11 5555-0000',
      }),
    );

    clock.set(LATER);
    await store.remove(created.id);

    await expect(store.findById(created.id)).resolves.toBeUndefined();

    const text = storedText(dataDirectory);

    for (const personal of [
      'Ñandú',
      'nandu',
      'Pájaro',
      'pajaro',
      CLIENT_CUIT,
      'Calle Falsa',
      'compras@example.com',
      '5555-0000',
      'María Gómez',
      'Prefiere transferencia',
    ]) {
      expect(text, `quedó "${personal}" después de eliminar`).not.toContain(personal);
    }

    expect(
      inspect(clientsFile(dataDirectory), (database) =>
        scalar(database, `SELECT borrado_el FROM clientes WHERE id = '${created.id}'`),
      ),
    ).toBe(LATER);
  });

  // Nunca DELETE: la fila queda (con su id) para que un comprobante que la apunte no quede colgado.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('la fila del cliente queda en la base', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openClients(dataDirectory);
    const created = await store.create(personClient());

    await store.remove(created.id);

    expect(inspect(clientsFile(dataDirectory), (database) => scalar(database, 'SELECT count(*) FROM clientes'))).toBe(
      1,
    );
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('uno que no está, o ya eliminado, da CLIENT_NOT_FOUND', async () => {
    const store = openClients(temporaryDataDirectory());
    const created = await store.create(personClient());

    await store.remove(created.id);

    await expect(store.remove(created.id)).rejects.toMatchObject({ code: 'CLIENT_NOT_FOUND' });
    await expect(store.remove('3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b')).rejects.toMatchObject({
      code: 'CLIENT_NOT_FOUND',
    });
  });
});

describe('SqliteClientStore: copias de clientes.db (CLIENTES-1)', () => {
  // La primera escritura del día argentino deja una copia en datos/<CUIT>/copias/clientes-….db.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('con las copias prendidas, una por día en datos/<CUIT>/copias', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openClients(dataDirectory, { backups: { enabled: true } });

    await store.create(companyClient());
    await store.create(personClient());

    const names = clientBackups(dataDirectory);

    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(DAILY_CLIENTS_BACKUP);
  });

  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('con las copias apagadas, ninguna', async () => {
    const dataDirectory = temporaryDataDirectory();

    await openClients(dataDirectory, { backups: { enabled: false } }).create(companyClient());

    expect(existsSync(clientsFile(dataDirectory))).toBe(true);
    expect(clientBackups(dataDirectory)).toEqual([]);
  });

  // Leer no escribe: tampoco copia.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('leer no hace la copia diaria', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();

    await openClients(dataDirectory, { backups: { enabled: false }, clock }).create(companyClient());
    await openClients(dataDirectory, { backups: { enabled: true }, clock }).list();

    expect(clientBackups(dataDirectory)).toEqual([]);
  });
});

describe('clientes.db menor 1001 (CLIENTES-1)', () => {
  const CLIENTS_V1_DDL = readFileSync(new URL('fixtures/clientes-v1.sql', import.meta.url), 'utf8');
  const V1_ID = '0b7f5e2a-1c3d-4e5f-9a8b-7c6d5e4f3a2b';

  /** Una clientes.db v1 como la del esquema aprobado, con un cliente cargado a mano. */
  function v1Base(dataDirectory: string): string {
    const file = clientsFile(dataDirectory);

    mkdirSync(join(dataDirectory, 'datos', CUIT), { recursive: true });
    inspect(file, (database) => {
      database.exec(CLIENTS_V1_DDL);
      database.exec(`INSERT INTO metadatos (clave, valor) VALUES ('base', 'clientes'), ('emisor_cuit', '${CUIT}'),
        ('creada_el', '${NOW}'), ('creada_por_version', '${VERSION}')`);
      database.exec(`INSERT INTO clientes (id, tipo_documento, numero_documento, nombre, nombre_busqueda, alias,
          creado_el, actualizado_el, version_arcli_guardado, version_arcli_actualizado, esquema_guardado, esquema_actualizado)
        VALUES ('${V1_ID}', 80, '${CLIENT_CUIT}', 'Cliente Viejo SA', 'cliente viejo sa', 'viejo',
          '${NOW}', '${NOW}', '${VERSION}', '${VERSION}', 1000, 1000)`);
    });

    return file;
  }

  const columns = (file: string) =>
    inspect(file, (database) =>
      database
        .prepare('SELECT name, "notnull" FROM pragma_table_info(\'clientes\')')
        .all()
        .map(({ name, notnull }) => ({ name: String(name), notnull: Number(notnull) })),
    );

  // La primera migración real de clientes.db: columnas nullable para lo que se busca o se ordena, y lo de v1 intacto.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('abre una v1, la lleva a 1001 con nombre_fantasia y ultimo_uso_el, y lee lo que había', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = v1Base(dataDirectory);

    await expect(openClients(dataDirectory).resolve('viejo')).resolves.toMatchObject({
      id: V1_ID,
      nombre: 'Cliente Viejo SA',
      numeroDocumento: CLIENT_CUIT,
    });
    await openClients(dataDirectory).touch(V1_ID);

    expect(inspect(file, (database) => scalar(database, 'PRAGMA user_version'))).toBe(1001);
    expect(inspect(file, (database) => scalar(database, 'PRAGMA application_id'))).toBe(APPLICATION_ID);
    expect(columns(file)).toEqual(
      expect.arrayContaining([
        { name: 'nombre_fantasia', notnull: 0 },
        { name: 'ultimo_uso_el', notnull: 0 },
      ]),
    );
    await expect(openClients(dataDirectory).findById(V1_ID)).resolves.toMatchObject({ lastUsedAt: NOW });
  });

  // Antes de migrar queda una copia de la v1, aunque las diarias estén apagadas.
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails('deja la copia de antes de migrar en datos/<CUIT>/copias, en v1', async () => {
    const dataDirectory = temporaryDataDirectory();

    v1Base(dataDirectory);
    await openClients(dataDirectory, { backups: { enabled: false } }).touch(V1_ID);

    const names = clientBackups(dataDirectory);

    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(MIGRATION_CLIENTS_BACKUP);
    expect(
      inspect(join(dataDirectory, 'datos', CUIT, 'copias', names[0] ?? ''), (database) =>
        scalar(database, 'PRAGMA user_version'),
      ),
    ).toBe(SCHEMA_V1);
  });
});
