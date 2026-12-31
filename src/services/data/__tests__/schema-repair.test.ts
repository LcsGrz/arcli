import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { companyClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import { detailedExportRecord, detailedRecord } from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import { CLIENTS_MIGRATIONS } from '../clients-schema';
import { openSqliteClientStore } from '../index';
import { latestVersion, migrate, type SqliteMigration } from '../migrations';
import { createdTableNames, restoreMissingTables } from '../schema-repair';
import { loadSqliteDriver, type SqliteConnection } from '../sqlite-driver';
import { VOUCHERS_MIGRATIONS } from '../vouchers-schema';

import {
  backupNames,
  backupsFolder,
  clientsFile,
  CUIT,
  DAILY_BACKUP,
  expectLocalDataError,
  inMemory,
  inspect,
  makeOld,
  MIGRATION_BACKUP,
  movableClock,
  NOW,
  openStore,
  recoveryOf,
  scalar,
  SCHEMA_LATEST,
  SCHEMA_V1,
  temporaryDataDirectory,
  VERSION,
  voucherRecord,
  vouchersFile,
} from './local-data.fixtures';

/*
 * Una tabla que falta en una base que por lo demás está sana (alguien la borró a mano): `quick_check` no lo ve y abrir
 * la encuentra bien. Leerla da `damaged` (ARQ-38), pero guardar no puede fallar para siempre: al abrir para escribir se
 * crean vacías las tablas que faltan (con sus índices), sin tocar las filas de las demás. Si falta una tabla de la que
 * dependen otras (`comprobantes`, `clientes`), no se crea vacía: es una base dañada.
 */

const FIRST = detailedExportRecord();
const SECOND = detailedExportRecord({ cae: '76111111111112', numero: 13 });
/** Una copia de antes de migrar de octubre, que `migraciones` no anota. */
const OLD_MIGRATION_COPY = 'comprobantes-2026-10-01-120000-antes-de-1000.db';

const tables = (file: string): string[] =>
  inspect(file, (database) =>
    database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map(({ name }) => String(name)),
  );

const schemaEvents = (file: string): unknown[] =>
  inspect(file, (database) =>
    database
      .prepare("SELECT cae, datos FROM eventos WHERE tipo = 'esquema-repuesto'")
      .all()
      .map((row) => ({ cae: row.cae, datos: JSON.parse(String(row.datos)) as unknown })),
  );

describe('comprobantes.db: una tabla hija que falta se repone al guardar', () => {
  it('sin permisos, guardar una E con permisos repone la tabla, guarda y no aparta nada', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) => database.exec('DROP TABLE permisos'));

    // Leer, antes de guardar, la sigue viendo dañada: leer no cambia la base.
    await expectLocalDataError(openStore(dataDirectory).findByCae(FIRST.cae), 'damaged');

    const outcome = await openStore(dataDirectory).save(SECOND);

    expect(outcome).toEqual({ kind: 'saved', restoredTables: ['permisos'] });
    await expect(openStore(dataDirectory).findByCae(SECOND.cae)).resolves.toMatchObject({
      detalleCompleto: true,
      permisos: SECOND.permisos,
    });
    // Lo que estaba sigue, pero sin el detalle completo: sus permisos se perdieron y la próxima consulta va a ARCA.
    const first = await openStore(dataDirectory).findByCae(FIRST.cae);

    expect(first).toMatchObject({ cae: FIRST.cae, items: FIRST.items });
    expect(first?.detalleCompleto).toBeUndefined();
    expect(readdirSync(dirname(file))).toEqual(['comprobantes.db']);
    expect(schemaEvents(file)).toEqual([{ cae: null, datos: { tablas: ['permisos'] } }]);
  });

  it('el próximo guardado ya la encuentra entera: no repone de nuevo ni anota otro evento', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) => database.exec('DROP TABLE permisos'));
    await openStore(dataDirectory).save(SECOND);
    await openStore(dataDirectory).save(detailedExportRecord({ cae: '76111111111113', numero: 14 }));

    expect(schemaEvents(file)).toHaveLength(1);
  });

  it('repone también los índices de la tabla que faltaba, y varias a la vez', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) => database.exec('DROP TABLE asociados; DROP TABLE permisos; DROP TABLE eventos'));

    await openStore(dataDirectory).save(SECOND);

    inspect(file, (database) => {
      expect(
        scalar(database, "SELECT count(*) FROM sqlite_master WHERE type = 'index' AND name = 'asociados_por_asociado'"),
      ).toBe(1);
      expect(
        scalar(
          database,
          "SELECT count(*) FROM sqlite_master WHERE type = 'index' AND name = 'eventos_por_comprobante'",
        ),
      ).toBe(1);
      expect(scalar(database, 'PRAGMA foreign_key_check')).toBeUndefined();
    });
    expect(schemaEvents(file)).toEqual([{ cae: null, datos: { tablas: ['asociados', 'permisos', 'eventos'] } }]);
  });

  // Una tabla hija de un servicio (los permisos, de la E) solo deja sin el detalle completo a los de ese servicio.
  it('sin permisos, los A/B/C guardados siguen con el detalle completo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);
    const abc = detailedRecord();

    await openStore(dataDirectory).save(abc);
    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) => database.exec('DROP TABLE permisos'));
    await openStore(dataDirectory).save(SECOND);

    await expect(openStore(dataDirectory).findByCae(abc.cae)).resolves.toMatchObject({ detalleCompleto: true });
  });

  // Una hija de todos los servicios (asociados) junto con una solo de la E: la de todos manda.
  it('sin asociados y sin permisos, todos quedan sin el detalle completo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);
    const abc = detailedRecord();

    await openStore(dataDirectory).save(abc);
    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) => database.exec('DROP TABLE asociados; DROP TABLE permisos'));
    await openStore(dataDirectory).save(SECOND);

    expect((await openStore(dataDirectory).findByCae(abc.cae))?.detalleCompleto).toBeUndefined();
    expect((await openStore(dataDirectory).findByCae(FIRST.cae))?.detalleCompleto).toBeUndefined();
  });

  it('una tabla que no es hija (eventos) no cambia el detalle de ninguno', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) => database.exec('DROP TABLE eventos'));

    await expect(openStore(dataDirectory).save(SECOND)).resolves.toMatchObject({ restoredTables: ['eventos'] });
    await expect(openStore(dataDirectory).findByCae(FIRST.cae)).resolves.toMatchObject({ detalleCompleto: true });
  });

  // Una base de una menor más nueva puede tener la tabla con columnas que este ARCLI no conoce: no se crea con las de
  // acá ni se aparta (perdería lo de la versión nueva). Es `newer-version`: el aviso dice que actualice ARCLI, que la
  // repone con su esquema, en vez de prometer que se guarda en la próxima consulta (que fallaría igual).
  it('en una base de una menor más nueva no repone nada ni la aparta: es newer-version', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) => database.exec('DROP TABLE permisos; PRAGMA user_version = 1002'));
    makeOld(file);

    await expectLocalDataError(openStore(dataDirectory).save(SECOND), 'newer-version');
    expect(tables(file)).not.toContain('permisos');
    expect(schemaEvents(file)).toEqual([]);
    expect(readdirSync(dirname(file))).toEqual(['comprobantes.db']);
  });

  // Entre que se vio que faltaba y el BEGIN IMMEDIATE, otro proceso la repuso: adentro se vuelve a mirar y no se hace
  // nada (ni se crea dos veces ni se anota otro evento).
  it('si otro proceso ya la repuso, adentro de la transacción no hace nada', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);

    const ddl = inspect(file, (database) =>
      String(scalar(database, "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'permisos'")),
    );

    inspect(file, (database) => database.exec('DROP TABLE permisos'));

    const driver = await loadSqliteDriver();
    const connection = driver.open(file, { mustExist: true, timeoutMs: 5000 });
    const otherFirst: SqliteConnection = {
      ...connection,
      all: (sql, parameters) => connection.all(sql, parameters),
      close: () => connection.close(),
      exec(sql) {
        if (sql === 'BEGIN IMMEDIATE') {
          inspect(file, (database) => database.exec(ddl));
        }

        connection.exec(sql);
      },
      get: (sql, parameters) => connection.get(sql, parameters),
      run: (sql, parameters) => connection.run(sql, parameters),
    };

    try {
      expect(
        restoreMissingTables(
          driver,
          otherFirst,
          { eventLog: true, file, migrations: VOUCHERS_MIGRATIONS },
          { now: NOW, version: VERSION },
        ),
      ).toEqual([]);
    } finally {
      connection.close();
    }

    expect(tables(file)).toContain('permisos');
    expect(schemaEvents(file)).toEqual([]);
  });

  // Sin `comprobantes` lo guardado se perdió: crearla vacía escondería eso. Es una base dañada, y guardar la aparta y la
  // repone (desde la última copia o vacía) como cualquier otra.
  it('sin comprobantes, la tabla de la que dependen las demás, guardar la trata como dañada', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(voucherRecord());
    inspect(file, (database) => database.exec('PRAGMA foreign_keys = OFF; DROP TABLE comprobantes'));
    makeOld(file);

    const outcome = await openStore(dataDirectory).save(SECOND);

    expect(outcome.kind).toBe('saved');
    expect(basename(recoveryOf(outcome)?.setAside ?? '')).toMatch(/^comprobantes\.rota-/);
    expect(tables(file)).toContain('comprobantes');
    expect(schemaEvents(file)).toEqual([]);
  });

  // Con un paso pendiente que toca `comprobantes`, migrar sin ella fallaría con el error crudo de SQLite: se ve antes de
  // migrar, y guardar la trata como dañada igual, sin una copia de antes de un paso que no se aplicó.
  it('sin comprobantes y con un paso pendiente que la toca, guardar la trata como dañada antes de migrar', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);
    const step: SqliteMigration = {
      up: (exec) => exec('CREATE INDEX comprobantes_prueba ON comprobantes (numero)'),
      version: SCHEMA_LATEST + 1,
    };

    await openStore(dataDirectory).save(voucherRecord());
    inspect(file, (database) => database.exec('PRAGMA foreign_keys = OFF; DROP TABLE comprobantes'));
    makeOld(file);

    const outcome = await openStore(dataDirectory, { extraMigrations: [step] }).save(SECOND);

    expect(outcome.kind).toBe('saved');
    expect(basename(recoveryOf(outcome)?.setAside ?? '')).toMatch(/^comprobantes\.rota-/);
    expect(backupNames(dataDirectory).filter((name) => MIGRATION_BACKUP.test(name))).toEqual([]);
    await expect(openStore(dataDirectory, { extraMigrations: [step] }).findByCae(SECOND.cae)).resolves.toMatchObject({
      cae: SECOND.cae,
    });
  });

  // El aviso de una menor más nueva es lo único que le dice a la persona qué le falta a la base.
  it.each([
    ['una tabla', 'DROP TABLE permisos', 'le falta la tabla permisos:'],
    [
      'una columna',
      'ALTER TABLE comprobantes DROP COLUMN condicion_venta',
      'le falta la columna comprobantes.condicion_venta:',
    ],
    [
      'dos columnas',
      'ALTER TABLE comprobantes DROP COLUMN condicion_venta; ALTER TABLE comprobantes DROP COLUMN descripcion',
      'le falta las columnas comprobantes.descripcion, comprobantes.condicion_venta:',
    ],
    [
      'una tabla y una columna',
      'DROP TABLE permisos; ALTER TABLE comprobantes DROP COLUMN condicion_venta',
      'le falta la tabla permisos y la columna comprobantes.condicion_venta:',
    ],
  ])('en una menor más nueva sin %s, el aviso dice qué falta', async (_name, damage, missing) => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) => database.exec(`${damage}; PRAGMA user_version = 1002`));

    await expect(openStore(dataDirectory).save(SECOND)).rejects.toThrow(
      `es del esquema 1002, de un ARCLI más nuevo, y ${missing} actualizá ARCLI o volvé a una copia.`,
    );
  });
});

describe('clientes.db: una tabla hija que falta se repone al guardar', () => {
  const openClients = (dataDirectory: string, restored: string[][] = []) =>
    openSqliteClientStore({
      clock: movableClock(),
      cuit: CUIT,
      dataDirectory,
      onTablesRestored: (names) => restored.push([...names]),
      version: VERSION,
    });

  it('sin contactos, guardar un cliente con email repone la tabla y guarda', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = clientsFile(dataDirectory);

    await openClients(dataDirectory).create(companyClient({ alias: 'uno', numeroDocumento: '20111111112' }));
    inspect(file, (database) => database.exec('DROP TABLE contactos'));

    const restored: string[][] = [];
    const created = await openClients(dataDirectory, restored).create(companyClient());

    expect(restored).toEqual([['contactos']]);
    await expect(openClients(dataDirectory).findById(created.id)).resolves.toMatchObject({
      emails: ['compras@example.com'],
    });
    expect(tables(file)).toContain('contactos');
    expect(readdirSync(dirname(file)).filter((name) => name.startsWith('clientes.'))).toEqual(['clientes.db']);
  });

  it('sin clientes, la tabla de la que dependen los contactos, guardar da damaged sin crearla vacía', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = clientsFile(dataDirectory);

    await openClients(dataDirectory).create(companyClient());
    inspect(file, (database) => database.exec('PRAGMA foreign_keys = OFF; DROP TABLE clientes'));

    await expectLocalDataError(
      openClients(dataDirectory).create(companyClient({ alias: 'otro', numeroDocumento: '20111111112' })),
      'damaged',
    );
    expect(tables(file)).not.toContain('clientes');
  });

  // update, remove y touch abren una base que tiene que existir (no la crean): también reponen.
  it.each([
    [
      'update',
      (store: ReturnType<typeof openClients>, id: string, updatedAt: string) =>
        store.update(id, { emails: ['otra@example.com'] }, { expectedUpdatedAt: updatedAt }),
    ],
    ['remove', (store: ReturnType<typeof openClients>, id: string) => store.remove(id)],
    ['touch', (store: ReturnType<typeof openClients>, id: string) => store.touch(id)],
  ] as const)('sin contactos, %s repone la tabla y avisa', async (_name, operation) => {
    const dataDirectory = temporaryDataDirectory();
    const file = clientsFile(dataDirectory);
    const created = await openClients(dataDirectory).create(companyClient());

    inspect(file, (database) => database.exec('DROP TABLE contactos'));

    const restored: string[][] = [];

    await operation(openClients(dataDirectory, restored), created.id, created.updatedAt);

    expect(restored).toEqual([['contactos']]);
    expect(tables(file)).toContain('contactos');
  });
});

// Una columna que falta (alguien la borró a mano) no se puede reponer (no siempre se puede sumar con ALTER TABLE) y
// guardar en esa tabla fallaría siempre: al abrir para escribir es una base dañada, y `save` la aparta y la repone desde
// una copia que tenga la columna. En una menor más nueva es `newer-version`, sin apartarla.
describe('una columna que falta al guardar', () => {
  const columnsOf = (file: string, table: string): string[] =>
    inspect(file, (database) =>
      database
        .prepare('SELECT name FROM pragma_table_info(?)')
        .all(table)
        .map(({ name }) => String(name)),
    );
  const dropColumn = (file: string) =>
    inspect(file, (database) => database.exec('ALTER TABLE comprobantes DROP COLUMN condicion_venta'));
  const withBackups = (dataDirectory: string) => openStore(dataDirectory, { backups: { enabled: true } });

  it('en la última versión, guardar la aparta, la repone desde la copia y el próximo guardado ya no repone', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await withBackups(dataDirectory).save(FIRST);
    dropColumn(file);
    makeOld(file);

    const outcome = await withBackups(dataDirectory).save(SECOND);
    const recovery = recoveryOf(outcome);

    expect(outcome.kind).toBe('saved');
    expect(basename(recovery?.setAside ?? '')).toMatch(/^comprobantes\.rota-/);
    expect(basename(recovery?.restoredFrom ?? '')).toMatch(DAILY_BACKUP);
    expect(columnsOf(file, 'comprobantes')).toContain('condicion_venta');
    await expect(openStore(dataDirectory).findByCae(FIRST.cae)).resolves.toMatchObject({ cae: FIRST.cae });
    await expect(openStore(dataDirectory).findByCae(SECOND.cae)).resolves.toMatchObject({ cae: SECOND.cae });

    const next = await withBackups(dataDirectory).save(detailedExportRecord({ cae: '76111111111113', numero: 14 }));

    expect(next).toEqual({ kind: 'saved' });
  });

  // Una copia a la que también le falta la columna repondría la misma falla: no sirve, y se sigue con la anterior o vacía.
  it('una copia sin la columna no sirve para reponerla: se repone vacía y la copia queda como estaba', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await withBackups(dataDirectory).save(FIRST);
    dropColumn(file);

    const [copy] = backupNames(dataDirectory);
    const copyPath = join(backupsFolder(dataDirectory), String(copy));

    dropColumn(copyPath);
    makeOld(file);

    const outcome = await openStore(dataDirectory).save(SECOND);

    expect(recoveryOf(outcome)?.restoredFrom).toBeUndefined();
    expect(columnsOf(file, 'comprobantes')).toContain('condicion_venta');
    expect(columnsOf(copyPath, 'comprobantes')).not.toContain('condicion_venta');
  });

  // Una copia sin `comprobantes` repondría una base sin lo guardado: tampoco sirve.
  it('una copia sin comprobantes no sirve para reponer: se repone vacía', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await withBackups(dataDirectory).save(FIRST);
    dropColumn(file);

    const [copy] = backupNames(dataDirectory);
    const copyPath = join(backupsFolder(dataDirectory), String(copy));

    inspect(copyPath, (database) => database.exec('PRAGMA foreign_keys = OFF; DROP TABLE comprobantes'));
    makeOld(file);

    const outcome = await openStore(dataDirectory).save(SECOND);

    expect(recoveryOf(outcome)?.restoredFrom).toBeUndefined();
    expect(basename(recoveryOf(outcome)?.setAside ?? '')).toMatch(/^comprobantes\.rota-/);
    await expect(openStore(dataDirectory).findByCae(FIRST.cae)).resolves.toBeUndefined();
  });

  it('en una menor más nueva es newer-version y no la aparta', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);
    dropColumn(file);
    inspect(file, (database) => database.exec('PRAGMA user_version = 1002'));
    makeOld(file);

    await expectLocalDataError(openStore(dataDirectory).save(SECOND), 'newer-version');
    expect(readdirSync(dirname(file))).toEqual(['comprobantes.db']);
  });

  // Una columna de más es de una menor más nueva (solo suma): no es daño.
  it('una columna de más en una menor más nueva no cambia nada', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) =>
      database.exec('ALTER TABLE comprobantes ADD COLUMN de_la_nueva TEXT; PRAGMA user_version = 1002'),
    );

    await expect(openStore(dataDirectory).save(SECOND)).resolves.toEqual({ kind: 'saved' });
  });

  it('clientes.db: guardar da damaged, sin apartarla ni el SQLITE_ERROR crudo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = clientsFile(dataDirectory);
    const openClients = () =>
      openSqliteClientStore({ clock: movableClock(), cuit: CUIT, dataDirectory, version: VERSION });

    await openClients().create(companyClient({ alias: 'uno', numeroDocumento: '20111111112' }));
    inspect(file, (database) => database.exec('ALTER TABLE clientes DROP COLUMN contacto'));

    await expectLocalDataError(openClients().create(companyClient()), 'damaged');
    expect(columnsOf(file, 'clientes')).not.toContain('contacto');
  });

  it('clientes.db de una menor más nueva: newer-version, sin tocarla', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = clientsFile(dataDirectory);
    const openClients = () =>
      openSqliteClientStore({ clock: movableClock(), cuit: CUIT, dataDirectory, version: VERSION });

    await openClients().create(companyClient({ alias: 'uno', numeroDocumento: '20111111112' }));
    inspect(file, (database) => database.exec('ALTER TABLE clientes DROP COLUMN contacto; PRAGMA user_version = 1003'));

    await expectLocalDataError(openClients().create(companyClient()), 'newer-version');
    expect(readdirSync(dirname(file)).filter((name) => name.startsWith('clientes.'))).toEqual(['clientes.db']);
  });
});

// Con `migraciones` borrada y un paso pendiente, el paso no se puede anotar: antes fallaba en cada escritura (antes de
// llegar a reponer tablas) y dejaba una copia -antes-de nueva por intento, porque sin la tabla no se podía ver que la
// copia no estaba anotada. Es la historia de los pasos, sin datos de nadie: se vuelve a crear al migrar.
// Sin una de sus columnas (`copia`) pasa lo mismo: la tabla está, pero no se puede anotar el paso.
describe.each([
  ['borrada', 'DROP TABLE migraciones'],
  ['sin la columna copia', 'ALTER TABLE migraciones DROP COLUMN copia'],
])('migraciones %s con un paso pendiente', (_name, damage) => {
  /** Una base de la 2.7 (en la v1, sin el paso 1001) con `migraciones` rota. */
  async function withoutMigrations(): Promise<{ dataDirectory: string; file: string }> {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) =>
      database.exec(
        `DELETE FROM migraciones WHERE esquema > ${SCHEMA_V1}; ${damage}; PRAGMA user_version = ${SCHEMA_V1}`,
      ),
    );

    return { dataDirectory, file };
  }

  it('la primera escritura la repone, migra y anota el paso con su copia', async () => {
    const { dataDirectory, file } = await withoutMigrations();

    await expect(openStore(dataDirectory).save(SECOND)).resolves.toEqual({ kind: 'saved' });

    const migrationCopies = backupNames(dataDirectory).filter((name) => MIGRATION_BACKUP.test(name));

    expect(migrationCopies).toHaveLength(1);
    inspect(file, (database) => {
      expect(scalar(database, 'PRAGMA user_version')).toBe(SCHEMA_LATEST);
      // Sin la columna, la fila de la v1 queda: se suman columnas, no se borra nada. Sin la tabla, solo la nueva.
      expect(scalar(database, 'SELECT count(*) FROM migraciones')).toBe(damage.startsWith('ALTER') ? 2 : 1);
      expect(database.prepare(`SELECT esquema, copia FROM migraciones WHERE esquema = ${SCHEMA_LATEST}`).all()).toEqual(
        [{ copia: migrationCopies[0], esquema: SCHEMA_LATEST }],
      );
    });

    // Las que siguen ya no migran: ni fallan ni hacen otra copia.
    await openStore(dataDirectory).save(detailedExportRecord({ cae: '76111111111113', numero: 14 }));
    expect(backupNames(dataDirectory).filter((name) => MIGRATION_BACKUP.test(name))).toEqual(migrationCopies);
  });

  // Sin la historia no se sabe qué copias estaban anotadas: la retención podría borrar una que alguien necesita.
  it('migrar no borra las copias -antes-de viejas', async () => {
    const { dataDirectory, file } = await withoutMigrations();
    const old = join(backupsFolder(dataDirectory), OLD_MIGRATION_COPY);

    mkdirSync(backupsFolder(dataDirectory), { recursive: true });
    copyFileSync(file, old);

    await openStore(dataDirectory).save(SECOND);

    expect(existsSync(old)).toBe(true);
  });

  // Si el paso falla igual, la copia de antes no se anotó y la base sigue en `from`: se descarta, también sin la tabla.
  it('si el paso falla, no queda una copia por intento', async () => {
    const { file } = await withoutMigrations();
    const driver = await loadSqliteDriver();
    const connection = driver.open(file, { mustExist: true, timeoutMs: 5000 });
    const discarded: string[] = [];
    const failing: SqliteMigration[] = [
      ...VOUCHERS_MIGRATIONS.filter(({ version }) => version <= SCHEMA_V1),
      {
        up: () => {
          throw new Error('paso roto');
        },
        version: SCHEMA_V1 + 1,
      },
    ];

    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        expect(() =>
          migrate(
            connection,
            failing,
            { now: NOW, version: VERSION },
            {
              discard: (copy) => discarded.push(copy),
              settle: () => undefined,
              take: () => `copia-${attempt}.db`,
            },
          ),
        ).toThrow('paso roto');
      }
    } finally {
      connection.close();
    }

    expect(discarded).toEqual(['copia-0.db', 'copia-1.db']);
  });

  // Por el store, con un paso que falla siempre: cada intento falla, pero no deja su copia de antes de migrar.
  it('guardar con un paso que falla no acumula copias', async () => {
    const { dataDirectory } = await withoutMigrations();
    // Falla al correr en la base, no al juntar el SQL de los pasos (`createdTableNames` llama a `up` sin base).
    const broken: SqliteMigration = { up: (exec) => exec('DELETE FROM no_existe'), version: SCHEMA_LATEST + 1 };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(openStore(dataDirectory, { extraMigrations: [broken] }).save(SECOND)).rejects.toThrow(
        'no such table: no_existe',
      );
    }

    expect(backupNames(dataDirectory).filter((name) => MIGRATION_BACKUP.test(name))).toEqual([]);
  });
});

// Con la historia entera, migrar aplica la retención: una copia -antes-de vieja que no está anotada ya no sirve.
describe('migraciones entera con un paso pendiente', () => {
  it('migrar borra las copias -antes-de viejas que no están anotadas', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(FIRST);
    inspect(file, (database) =>
      database.exec(`DELETE FROM migraciones WHERE esquema > ${SCHEMA_V1}; PRAGMA user_version = ${SCHEMA_V1}`),
    );

    const old = join(backupsFolder(dataDirectory), OLD_MIGRATION_COPY);

    mkdirSync(backupsFolder(dataDirectory), { recursive: true });
    copyFileSync(file, old);

    await openStore(dataDirectory).save(SECOND);

    expect(existsSync(old)).toBe(false);
    expect(backupNames(dataDirectory).filter((name) => MIGRATION_BACKUP.test(name))).toHaveLength(1);
  });
});

describe('clientes.db: migraciones borrada con un paso pendiente', () => {
  it('la primera escritura la vuelve a crear y migra a la última', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = clientsFile(dataDirectory);
    const openClients = () =>
      openSqliteClientStore({ clock: movableClock(), cuit: CUIT, dataDirectory, version: VERSION });

    await openClients().create(companyClient({ alias: 'uno', numeroDocumento: '20111111112' }));
    // Como la dejaba la 2.7: sin las columnas de la 1001 ni su índice, y sin los ítems de la 1002, en la v1.
    inspect(file, (database) =>
      database.exec(`DROP TABLE items; DROP INDEX clientes_por_uso; ALTER TABLE clientes DROP COLUMN nombre_fantasia;
        ALTER TABLE clientes DROP COLUMN contacto; ALTER TABLE clientes DROP COLUMN ultimo_uso_el;
        DROP TABLE migraciones; PRAGMA user_version = ${SCHEMA_V1}`),
    );

    await openClients().create(companyClient());

    inspect(file, (database) => {
      expect(scalar(database, 'PRAGMA user_version')).toBe(latestVersion(CLIENTS_MIGRATIONS));
      // La fila de la v1 se perdió con la tabla: quedan los pasos que se corrieron ahora.
      expect(scalar(database, 'SELECT count(*) FROM migraciones')).toBe(CLIENTS_MIGRATIONS.length - 1);
      expect(scalar(database, 'SELECT count(*) FROM clientes')).toBe(2);
    });
  });
});

// `createdTableNames` saca los nombres con una expresión regular para no abrir una base en memoria en cada escritura.
// Si un paso crea una tabla que la expresión no ve, esa tabla nunca se repondría: tiene que ver las mismas que SQLite.
describe('createdTableNames ve todas las tablas que crean los pasos', () => {
  const realTables = (migrations: readonly SqliteMigration[]): string[] =>
    inMemory('', (database) => {
      migrations.forEach((migration) => migration.up((sql) => database.exec(sql)));

      return database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map(({ name }) => String(name));
    });

  it.each([
    ['comprobantes.db', VOUCHERS_MIGRATIONS],
    ['clientes.db', CLIENTS_MIGRATIONS],
  ] as const)('%s', (_name, migrations) => {
    expect([...createdTableNames(migrations)].sort()).toEqual(realTables(migrations));
  });
});
