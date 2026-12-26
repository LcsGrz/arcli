import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, truncateSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Clock } from '../../../lib/time/clock';
import { companyClient, personClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import type { ClientBackupsOptions } from '../index';
import * as data from '../index';

import {
  clientsFile,
  CUIT,
  expectLocalDataError,
  fingerprint,
  inspect,
  movableClock,
  NOW,
  openStore,
  OTHER_CUIT,
  scalar,
  SCHEMA_V1,
  temporaryDataDirectory,
  VERSION,
  voucherRecord,
} from './local-data.fixtures';

/**
 * DATOS-1 (docs/backlog/diseno-libro-1-4.md, "Qué ya existe" y P3): listar, restaurar y describir clientes.db,
 * simétricos a los de comprobantes.db (`listVoucherBackups`, `restoreVoucherBackup`, `describeVoucherDatabase`).
 * clientes.db es una por CUIT para los dos entornos (`datos/<CUIT>/clientes.db`) y sus copias van en
 * `datos/<CUIT>/copias/clientes-….db`.
 */

const { describeClientDatabase, listClientBackups, restoreClientBackup } = data;

/** 16:00 del 26/11 (13:00 en Argentina): una hora después de la copia diaria de `NOW`. */
const LATER = '2026-11-26T16:00:00.000Z';

const options = (dataDirectory: string, clock: Clock = movableClock()): ClientBackupsOptions => ({
  clock,
  cuit: CUIT,
  dataDirectory,
  version: VERSION,
});

const clientBackupsFolder = (dataDirectory: string) => join(dataDirectory, 'datos', CUIT, 'copias');

const clientCount = (file: string) =>
  Number(inspect(file, (database) => scalar(database, 'SELECT count(*) FROM clientes WHERE borrado_el IS NULL')));

/**
 * clientes.db con la empresa en la copia diaria del 26/11 (`clientes-2026-11-26-120000.db`) y la persona creada una
 * hora después (no está en la copia).
 */
async function withClientCopy() {
  const dataDirectory = temporaryDataDirectory();
  const clock = movableClock(NOW);
  const open = () =>
    data.openSqliteClientStore({ backups: { enabled: true }, clock, cuit: CUIT, dataDirectory, version: VERSION });
  const company = await open().create(companyClient());

  clock.set(LATER);
  await open().create(personClient());

  const copies = readdirSync(clientBackupsFolder(dataDirectory));

  expect(copies).toEqual(['clientes-2026-11-26-120000.db']);

  return {
    clock,
    company,
    copy: join(clientBackupsFolder(dataDirectory), 'clientes-2026-11-26-120000.db'),
    dataDirectory,
    file: clientsFile(dataDirectory),
    open,
  };
}

describe('la base de clientes del fixture (guarda de los tests de DATOS-1)', () => {
  // Vale hoy: fija que el fixture deja la copia y la base que suponen los tests de abajo.
  it('deja una copia diaria con un cliente y la base con dos', async () => {
    const { copy, file } = await withClientCopy();

    expect(clientCount(copy)).toBe(1);
    expect(clientCount(file)).toBe(2);
  });
});

describe('listClientBackups (DATOS-1)', () => {
  it('sin base ni copias, ninguna, y no crea nada', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(listClientBackups(options(dataDirectory))).resolves.toEqual([]);
    expect(existsSync(join(dataDirectory, 'datos'))).toBe(false);
  });

  it('cada copia de clientes.db con su ruta, fecha, tamaño y tipo, de la más nueva a la más vieja', async () => {
    const { copy, dataDirectory } = await withClientCopy();
    const older = join(clientBackupsFolder(dataDirectory), 'clientes-2026-11-20-090000-antes-de-1001.db');

    copyFileSync(copy, older);

    await expect(listClientBackups(options(dataDirectory))).resolves.toEqual([
      { createdAt: NOW, kind: 'daily', path: copy, sizeBytes: statSync(copy).size },
      { createdAt: '2026-11-20T12:00:00.000Z', kind: 'migration', path: older, sizeBytes: statSync(older).size },
    ]);
  });

  it('no lista las copias de comprobantes.db ni las de otro CUIT', async () => {
    const { copy, dataDirectory } = await withClientCopy();

    // Una copia diaria de comprobantes de testing, en datos/<CUIT>/testing/copias.
    await openStore(dataDirectory, { backups: { enabled: true } }).save(voucherRecord());

    const otherCuitFolder = join(dataDirectory, 'datos', OTHER_CUIT, 'copias');

    mkdirSync(otherCuitFolder, { recursive: true });
    copyFileSync(copy, join(otherCuitFolder, 'clientes-2026-11-25-120000.db'));

    const listed = await listClientBackups(options(dataDirectory));

    expect(listed.map(({ path }) => basename(path))).toEqual(['clientes-2026-11-26-120000.db']);
  });
});

describe('restoreClientBackup (DATOS-1)', () => {
  it('repone clientes.db desde la copia y aparta la actual como reemplazada, sin borrar nada', async () => {
    const { copy, dataDirectory, file } = await withClientCopy();
    const current = fingerprint(file);
    const copyBefore = fingerprint(copy);

    const restored = await restoreClientBackup(options(dataDirectory), copy);

    expect(restored.restoredFrom).toBe(copy);
    expect(dirname(restored.replaced ?? '')).toBe(dirname(file));
    expect(basename(restored.replaced ?? '')).toMatch(/^clientes\.reemplazada-\d{4}-\d{2}-\d{2}-\d{6}(-\d+)?\.db$/);
    expect(fingerprint(restored.replaced ?? '').hash).toBe(current.hash);
    expect(fingerprint(copy)).toEqual(copyBefore);
    expect(clientCount(file)).toBe(1);
  });

  it('la base restaurada se sigue usando: se puede crear un cliente', async () => {
    const { copy, dataDirectory, open } = await withClientCopy();

    await restoreClientBackup(options(dataDirectory), copy);

    await expect(open().create(companyClient({ alias: 'otro', numeroDocumento: '27222222228' }))).resolves.toEqual(
      expect.objectContaining({ alias: 'otro' }),
    );
  });

  it('una copia dañada da damaged y no toca la base', async () => {
    const { copy, dataDirectory, file } = await withClientCopy();

    truncateSync(copy, 100);

    const before = fingerprint(file);

    await expectLocalDataError(restoreClientBackup(options(dataDirectory), copy), 'damaged');
    expect(fingerprint(file)).toEqual(before);
    expect(readdirSync(dirname(file)).filter((name) => name.includes('reemplazada'))).toEqual([]);
  });

  // Una copia sin una columna repondría una base que guardar trata como dañada: no sirve para restaurar.
  it('una copia sin una columna da damaged y no toca la base ni la copia', async () => {
    const { copy, dataDirectory, file } = await withClientCopy();

    inspect(copy, (database) => database.exec('ALTER TABLE clientes DROP COLUMN contacto'));

    const before = fingerprint(file);
    const copyBefore = fingerprint(copy);

    await expectLocalDataError(restoreClientBackup(options(dataDirectory), copy), 'damaged');
    expect(fingerprint(file)).toEqual(before);
    expect(fingerprint(copy)).toEqual(copyBefore);
    expect(readdirSync(dirname(file)).filter((name) => name.includes('reemplazada'))).toEqual([]);
  });

  // Una copia de antes de migrar es de la versión anterior: se compara con lo que armaban los pasos hasta ahí, no con el
  // esquema de ahora (al que le faltan columnas de la 1001, pero no le falta nada de lo suyo).
  it('una copia de la versión anterior sirve: la repone, la migra y la base se sigue usando', async () => {
    const { copy, dataDirectory, file, open } = await withClientCopy();

    // Como la dejaba la 2.7: sin las columnas de la 1001 ni su índice, y sin los ítems de la 1002, en la v1.
    inspect(copy, (database) =>
      database.exec(`DROP TABLE items; DROP INDEX clientes_por_uso; ALTER TABLE clientes DROP COLUMN nombre_fantasia;
        ALTER TABLE clientes DROP COLUMN contacto; ALTER TABLE clientes DROP COLUMN ultimo_uso_el;
        DELETE FROM migraciones WHERE esquema > ${SCHEMA_V1}; PRAGMA user_version = ${SCHEMA_V1}`),
    );

    const restored = await restoreClientBackup(options(dataDirectory), copy);

    expect(restored.restoredFrom).toBe(copy);
    expect(clientCount(file)).toBe(1);
    await expect(open().create(companyClient({ alias: 'otro', numeroDocumento: '27222222228' }))).resolves.toEqual(
      expect.objectContaining({ alias: 'otro' }),
    );
  });

  it('una copia de comprobantes.db puesta entre las de clientes da mismatch y no toca la base', async () => {
    const { dataDirectory, file } = await withClientCopy();
    const other = temporaryDataDirectory();

    await openStore(other, { backups: { enabled: false } }).save(voucherRecord());

    const foreign = join(clientBackupsFolder(dataDirectory), 'clientes-2026-11-25-120000.db');

    copyFileSync(join(other, 'datos', CUIT, 'testing', 'comprobantes.db'), foreign);

    const before = fingerprint(file);

    await expectLocalDataError(restoreClientBackup(options(dataDirectory), foreign), 'mismatch');
    expect(fingerprint(file)).toEqual(before);
  });

  it('sin base, la crea desde la copia y no hay reemplazada', async () => {
    const { copy } = await withClientCopy();
    const fresh = temporaryDataDirectory();

    await expect(restoreClientBackup(options(fresh), copy)).resolves.toEqual({ restoredFrom: copy });
    expect(clientCount(clientsFile(fresh))).toBe(1);
  });
});

describe('describeClientDatabase (DATOS-1)', () => {
  it('sin base dice que no existe, con cero clientes, y no crea datos/', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(describeClientDatabase(options(dataDirectory))).resolves.toEqual({
      clients: 0,
      exists: false,
      setAside: [],
    });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  it('con base: el tamaño del archivo y los clientes sin eliminar', async () => {
    const { clock, company, dataDirectory, file, open } = await withClientCopy();

    clock.set('2026-11-26T17:00:00.000Z');
    await open().remove(company.id);

    await expect(describeClientDatabase(options(dataDirectory))).resolves.toMatchObject({
      clients: 1,
      exists: true,
      sizeBytes: statSync(file).size,
    });
  });

  it('lista las apartadas de clientes.db (dañadas y reemplazadas), y no las copias ni las de comprobantes', async () => {
    const { dataDirectory, file } = await withClientCopy();
    const damaged = join(dirname(file), 'clientes.danada-2026-11-20-100000.db');
    const replaced = join(dirname(file), 'clientes.reemplazada-2026-11-21-110000.db');

    copyFileSync(file, damaged);
    copyFileSync(file, replaced);
    mkdirSync(join(dirname(file), 'testing'), { recursive: true });
    copyFileSync(file, join(dirname(file), 'testing', 'comprobantes.danada-2026-11-22-100000.db'));

    const { setAside } = await describeClientDatabase(options(dataDirectory));

    expect(setAside).toEqual([damaged, replaced]);
  });

  // Lo que queda solo en la apartada al restaurar la copia: lo creado y lo cambiado después.
  it('cuenta los creados o cambiados después de una fecha', async () => {
    const { clock, company, dataDirectory, open } = await withClientCopy();

    await expect(describeClientDatabase({ ...options(dataDirectory), since: NOW })).resolves.toMatchObject({
      savedSince: 1,
    });

    clock.set('2026-11-26T17:00:00.000Z');
    await open().update(company.id, { domicilio: 'Av. Siempre Viva 742' }, { expectedUpdatedAt: company.updatedAt });

    await expect(describeClientDatabase({ ...options(dataDirectory), since: NOW })).resolves.toMatchObject({
      savedSince: 2,
    });
  });

  // Los ítems están en la misma base: restaurar una copia también los vuelve atrás.
  it('cuenta los ítems aparte y los suma a lo guardado después de una fecha', async () => {
    const { clock, dataDirectory } = await withClientCopy();
    const items = data.openSqliteItemStore({ clock, cuit: CUIT, dataDirectory, version: VERSION });
    const before = await describeClientDatabase({ ...options(dataDirectory), since: NOW });

    clock.set('2026-11-26T17:00:00.000Z');

    const removed = await items.create({ descripcion: 'Gorra', moneda: 'PES', precio: 1, unidad: 'unidad' });

    await items.create({ descripcion: 'Remera lisa', moneda: 'PES', precio: 15000, unidad: 'unidad' });
    await items.remove(removed.id);

    await expect(describeClientDatabase({ ...options(dataDirectory), since: NOW })).resolves.toMatchObject({
      clients: before.clients,
      items: 1,
      savedSince: (before.savedSince ?? 0) + 2,
    });
  });

  // DATOS-1 (decidido el 2/12): una base que no se puede leer no corta `arcli datos`.
  it('una clientes.db dañada no corta: problem damaged, el tamaño del archivo y sin tocarla', async () => {
    const { dataDirectory, file } = await withClientCopy();

    truncateSync(file, 100);

    const before = fingerprint(file);

    await expect(describeClientDatabase({ ...options(dataDirectory), since: NOW })).resolves.toEqual({
      clients: 0,
      exists: true,
      problem: 'damaged',
      setAside: [],
      sizeBytes: 100,
    });
    expect(fingerprint(file)).toEqual(before);
  });

  it('sin since, no trae savedSince', async () => {
    const { dataDirectory } = await withClientCopy();

    expect(await describeClientDatabase(options(dataDirectory))).not.toHaveProperty('savedSince');
  });

  // Mirar abre la base como cualquier lectura: una de un ARCLI más viejo se migra, con su copia de antes de migrar
  // fechada con el reloj de quien mira.
  it('una clientes.db de un ARCLI más viejo se migra al describirla, con su copia de antes de migrar', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = clientsFile(dataDirectory);

    mkdirSync(dirname(file), { recursive: true });
    inspect(file, (database) => {
      database.exec(readFileSync(new URL('fixtures/clientes-v1.sql', import.meta.url), 'utf8'));
      database.exec(`INSERT INTO metadatos (clave, valor) VALUES ('base', 'clientes'), ('emisor_cuit', '${CUIT}'),
        ('creada_el', '${NOW}'), ('creada_por_version', '${VERSION}')`);
    });

    await expect(describeClientDatabase(options(dataDirectory))).resolves.toMatchObject({ clients: 0, exists: true });
    expect(inspect(file, (database) => scalar(database, 'PRAGMA user_version'))).toBe(1002);
    expect(readdirSync(clientBackupsFolder(dataDirectory))).toEqual([
      expect.stringMatching(/^clientes-2026-11-26-120000-antes-de-1002\.db$/),
    ]);
  });
});

describe('el index de src/services/data (DATOS-1)', () => {
  // index.test.ts fija la lista exacta: al sumar estas tres, se actualiza allá también.
  it('exporta listar, restaurar y describir clientes.db', () => {
    expect(Object.keys(data)).toEqual(
      expect.arrayContaining(['describeClientDatabase', 'listClientBackups', 'restoreClientBackup']),
    );
  });
});
