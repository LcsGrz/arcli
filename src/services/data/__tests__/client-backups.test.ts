import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, truncateSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Clock } from '../../../lib/time/clock';
import { companyClient, personClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import type { LocalDataBackup, RestoredVoucherBackup } from '../index';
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
  temporaryDataDirectory,
  VERSION,
  voucherRecord,
} from './local-data.fixtures';

/**
 * Tests primero de DATOS-1 (docs/backlog/diseno-libro-1-4.md, "Qué ya existe" y P3): listar, restaurar y describir
 * clientes.db, simétricos a los de comprobantes.db (`listVoucherBackups`, `restoreVoucherBackup`,
 * `describeVoucherDatabase`). clientes.db es una por CUIT para los dos entornos (`datos/<CUIT>/clientes.db`) y sus
 * copias van en `datos/<CUIT>/copias/clientes-….db`.
 *
 * Se supone que salen del index del paquete de datos con estas firmas (las opciones son las de comprobantes sin el
 * entorno):
 *
 *   listClientBackups(options: ClientBackupsOptions): Promise<readonly LocalDataBackup[]>
 *   restoreClientBackup(options: ClientBackupsOptions, backup: string): Promise<RestoredVoucherBackup>
 *   describeClientDatabase(options: ClientBackupsOptions & { since?: string }): Promise<ClientDatabaseDescription>
 */

interface ClientBackupsOptions {
  readonly clock: Clock;
  readonly cuit: string;
  readonly dataDirectory: string;
  readonly version: string;
}

interface ClientDatabaseDescription {
  readonly exists: boolean;
  readonly sizeBytes?: number;
  /** Los clientes sin eliminar. */
  readonly clients: number;
  /** Los creados o cambiados (`actualizado_el`) después de `since`, también los eliminados; sin `since`, no está. */
  readonly savedSince?: number;
  readonly setAside: readonly string[];
}

interface PlannedClientBackups {
  describeClientDatabase(
    options: ClientBackupsOptions & { readonly since?: string },
  ): Promise<ClientDatabaseDescription>;
  listClientBackups(options: ClientBackupsOptions): Promise<readonly LocalDataBackup[]>;
  restoreClientBackup(options: ClientBackupsOptions, backup: string): Promise<RestoredVoucherBackup>;
}

const planned = data as unknown as Partial<PlannedClientBackups>;

/** La función del index, o un error que dice que falta: el test falla en su aserción y no con "is not a function". */
function plannedFunction<K extends keyof PlannedClientBackups>(name: K): PlannedClientBackups[K] {
  return (
    planned[name] ??
    ((() => Promise.reject(new Error(`Falta ${name} en src/services/data/index.ts`))) as PlannedClientBackups[K])
  );
}

const listClientBackups = plannedFunction('listClientBackups');
const restoreClientBackup = plannedFunction('restoreClientBackup');
const describeClientDatabase = plannedFunction('describeClientDatabase');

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
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('sin base ni copias, ninguna, y no crea nada', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(listClientBackups(options(dataDirectory))).resolves.toEqual([]);
    expect(existsSync(join(dataDirectory, 'datos'))).toBe(false);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('cada copia de clientes.db con su ruta, fecha, tamaño y tipo, de la más nueva a la más vieja', async () => {
    const { copy, dataDirectory } = await withClientCopy();
    const older = join(clientBackupsFolder(dataDirectory), 'clientes-2026-11-20-090000-antes-de-1001.db');

    copyFileSync(copy, older);

    await expect(listClientBackups(options(dataDirectory))).resolves.toEqual([
      { createdAt: NOW, kind: 'daily', path: copy, sizeBytes: statSync(copy).size },
      { createdAt: '2026-11-20T12:00:00.000Z', kind: 'migration', path: older, sizeBytes: statSync(older).size },
    ]);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('no lista las copias de comprobantes.db ni las de otro CUIT', async () => {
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
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('repone clientes.db desde la copia y aparta la actual como reemplazada, sin borrar nada', async () => {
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

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('la base restaurada se sigue usando: se puede crear un cliente', async () => {
    const { copy, dataDirectory, open } = await withClientCopy();

    await restoreClientBackup(options(dataDirectory), copy);

    await expect(open().create(companyClient({ alias: 'otro', numeroDocumento: '27222222228' }))).resolves.toEqual(
      expect.objectContaining({ alias: 'otro' }),
    );
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('una copia dañada da damaged y no toca la base', async () => {
    const { copy, dataDirectory, file } = await withClientCopy();

    truncateSync(copy, 100);

    const before = fingerprint(file);

    await expectLocalDataError(restoreClientBackup(options(dataDirectory), copy), 'damaged');
    expect(fingerprint(file)).toEqual(before);
    expect(readdirSync(dirname(file)).filter((name) => name.includes('reemplazada'))).toEqual([]);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('una copia de comprobantes.db puesta entre las de clientes da mismatch y no toca la base', async () => {
    const { dataDirectory, file } = await withClientCopy();
    const other = temporaryDataDirectory();

    await openStore(other, { backups: { enabled: false } }).save(voucherRecord());

    const foreign = join(clientBackupsFolder(dataDirectory), 'clientes-2026-11-25-120000.db');

    copyFileSync(join(other, 'datos', CUIT, 'testing', 'comprobantes.db'), foreign);

    const before = fingerprint(file);

    await expectLocalDataError(restoreClientBackup(options(dataDirectory), foreign), 'mismatch');
    expect(fingerprint(file)).toEqual(before);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('sin base, la crea desde la copia y no hay reemplazada', async () => {
    const { copy } = await withClientCopy();
    const fresh = temporaryDataDirectory();

    await expect(restoreClientBackup(options(fresh), copy)).resolves.toEqual({ restoredFrom: copy });
    expect(clientCount(clientsFile(fresh))).toBe(1);
  });
});

describe('describeClientDatabase (DATOS-1)', () => {
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('sin base dice que no existe, con cero clientes, y no crea datos/', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(describeClientDatabase(options(dataDirectory))).resolves.toEqual({
      clients: 0,
      exists: false,
      setAside: [],
    });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('con base: el tamaño del archivo y los clientes sin eliminar', async () => {
    const { clock, company, dataDirectory, file, open } = await withClientCopy();

    clock.set('2026-11-26T17:00:00.000Z');
    await open().remove(company.id);

    await expect(describeClientDatabase(options(dataDirectory))).resolves.toMatchObject({
      clients: 1,
      exists: true,
      sizeBytes: statSync(file).size,
    });
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails(
    'lista las apartadas de clientes.db (dañadas y reemplazadas), y no las copias ni las de comprobantes',
    async () => {
      const { dataDirectory, file } = await withClientCopy();
      const damaged = join(dirname(file), 'clientes.danada-2026-11-20-100000.db');
      const replaced = join(dirname(file), 'clientes.reemplazada-2026-11-21-110000.db');

      copyFileSync(file, damaged);
      copyFileSync(file, replaced);
      mkdirSync(join(dirname(file), 'testing'), { recursive: true });
      copyFileSync(file, join(dirname(file), 'testing', 'comprobantes.danada-2026-11-22-100000.db'));

      const { setAside } = await describeClientDatabase(options(dataDirectory));

      expect(setAside).toEqual([damaged, replaced]);
    },
  );

  // Lo que queda solo en la apartada al restaurar la copia: lo creado y lo cambiado después.
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('cuenta los creados o cambiados después de una fecha', async () => {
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

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('sin since, no trae savedSince', async () => {
    const { dataDirectory } = await withClientCopy();

    expect(await describeClientDatabase(options(dataDirectory))).not.toHaveProperty('savedSince');
  });
});

describe('el index de src/services/data (DATOS-1)', () => {
  // index.test.ts fija la lista exacta: al sumar estas tres, se actualiza allá también.
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('exporta listar, restaurar y describir clientes.db', () => {
    expect(Object.keys(data)).toEqual(
      expect.arrayContaining(['describeClientDatabase', 'listClientBackups', 'restoreClientBackup']),
    );
  });
});
