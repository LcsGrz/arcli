import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import type { SqliteMigration } from '../migrations';

import {
  companions,
  CUIT,
  expectLocalDataError,
  fingerprint,
  inspect,
  openStore,
  OTHER_CUIT,
  scalar,
  SCHEMA_LATEST,
  temporaryDataDirectory,
  voucherRecord,
  vouchersFile,
} from './local-data.fixtures';

const NUMBER = { numero: 1, puntoVenta: 2, tipo: 11 };
const NEXT = voucherRecord({ cae: '76999999999999', numero: 2 });

/** Una carpeta de datos con una base en la última versión creada por el adaptador y un comprobante guardado. */
async function savedBase(): Promise<{ dataDirectory: string; file: string }> {
  const dataDirectory = temporaryDataDirectory();

  await openStore(dataDirectory).save(voucherRecord());

  return { dataDirectory, file: vouchersFile(dataDirectory) };
}

/** Ninguna operación toca la base: mismo contenido y fecha, sin -journal ni copia al lado. */
async function expectUntouched(file: string, attempt: () => Promise<void>): Promise<void> {
  const before = fingerprint(file);

  await attempt();

  expect(fingerprint(file)).toEqual(before);
  expect(companions(file)).toEqual([]);
  expect(readdirSync(dirname(file))).toEqual(['comprobantes.db']);
}

const addColumn = (version: number, column = 'prueba'): SqliteMigration => ({
  version,
  up: (exec) => exec(`ALTER TABLE comprobantes ADD COLUMN ${column} TEXT`),
});

const columns = (file: string) =>
  inspect(file, (database) =>
    database
      .prepare("SELECT name FROM pragma_table_info('comprobantes')")
      .all()
      .map(({ name }) => name),
  );

describe('versión del esquema: mayor desconocida (ARQ-12)', () => {
  // La escribió un ARCLI con otro esquema mayor: no se lee ni se escribe, ni con pragmas.
  it('2000: save, findByCae y findByNumber dan newer-version y el archivo queda igual', async () => {
    const { dataDirectory, file } = await savedBase();

    inspect(file, (database) => database.exec('PRAGMA user_version = 2000'));

    const store = openStore(dataDirectory);

    await expectUntouched(file, async () => {
      await expectLocalDataError(store.save(NEXT), 'newer-version');
      await expectLocalDataError(store.findByCae('76123456789012'), 'newer-version');
      await expectLocalDataError(store.findByNumber(NUMBER), 'newer-version');
    });
    expect(inspect(file, (database) => scalar(database, 'PRAGMA user_version'))).toBe(2000);
  });
});

describe('versión del esquema: menor desconocida (ARQ-12)', () => {
  // Una menor solo suma (columna nullable, tabla, índice): el ARCLI que no la conoce lee y escribe igual, sin bajarla.
  it('1002 con una columna y una tabla nuevas: lee, guarda y la deja en 1002', async () => {
    const { dataDirectory, file } = await savedBase();

    inspect(file, (database) =>
      database.exec(
        'BEGIN IMMEDIATE; ALTER TABLE comprobantes ADD COLUMN futura TEXT; CREATE TABLE futura (id INTEGER PRIMARY KEY) STRICT; PRAGMA user_version = 1002; COMMIT',
      ),
    );

    const store = openStore(dataDirectory);

    await expect(store.findByCae('76123456789012')).resolves.toMatchObject({ numero: 1 });
    await expect(store.save(NEXT)).resolves.toEqual({ kind: 'saved' });
    await expect(store.findByNumber({ ...NUMBER, numero: 2 })).resolves.toMatchObject({ cae: NEXT.cae });
    expect(inspect(file, (database) => scalar(database, 'PRAGMA user_version'))).toBe(1002);
    expect(columns(file)).toContain('futura');
  });
});

describe('migraciones (ARQ-12, con una menor de prueba)', () => {
  it('una base en la última versión con datos pasa a 1002 al abrirla, con los datos', async () => {
    const { dataDirectory, file } = await savedBase();
    const store = openStore(dataDirectory, { extraMigrations: [addColumn(1002)] });

    await expect(store.save(NEXT)).resolves.toEqual({ kind: 'saved' });
    await expect(store.findByCae('76123456789012')).resolves.toMatchObject({ numero: 1 });
    expect(inspect(file, (database) => scalar(database, 'PRAGMA user_version'))).toBe(1002);
    expect(columns(file)).toContain('prueba');
  });

  it('una base nueva sale directo en la última versión', async () => {
    const dataDirectory = temporaryDataDirectory();

    await openStore(dataDirectory, { extraMigrations: [addColumn(1002)] }).save(voucherRecord());

    expect(inspect(vouchersFile(dataDirectory), (database) => scalar(database, 'PRAGMA user_version'))).toBe(1002);
  });

  // La migración va entera en una transacción: si falla a la mitad, no queda la columna con la versión vieja.
  it('si un paso falla, queda en la versión de antes con sus datos y sin la mitad del cambio', async () => {
    const { dataDirectory, file } = await savedBase();
    const broken: SqliteMigration = {
      version: 1002,
      up(exec) {
        exec('ALTER TABLE comprobantes ADD COLUMN prueba TEXT');
        exec('ESTO NO ES SQL');
      },
    };

    await expect(openStore(dataDirectory, { extraMigrations: [broken] }).save(NEXT)).rejects.toThrow();

    expect(inspect(file, (database) => scalar(database, 'PRAGMA user_version'))).toBe(SCHEMA_LATEST);
    expect(columns(file)).not.toContain('prueba');
    await expect(openStore(dataDirectory).findByCae('76123456789012')).resolves.toMatchObject({ numero: 1 });
    await expect(openStore(dataDirectory).findByCae(NEXT.cae)).resolves.toBeUndefined();
  });
});

describe('base de otro CUIT, entorno o programa (ARQ-12)', () => {
  /** Copia la base creada para CUIT/testing a la carpeta de otro y la abre ahí. */
  async function movedTo(cuit: string, environment: ArcliEnvironment) {
    const { dataDirectory, file } = await savedBase();
    const target = vouchersFile(dataDirectory, cuit, environment);

    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);

    return { store: openStore(dataDirectory, { cuit, environment }), target };
  }

  it.each([
    [OTHER_CUIT, 'testing'],
    [CUIT, 'produccion'],
  ] as const)('en la carpeta de %s/%s da mismatch y no se toca', async (cuit, environment) => {
    const { store, target } = await movedTo(cuit, environment);

    await expectUntouched(target, async () => {
      await expectLocalDataError(store.save(NEXT), 'mismatch');
      await expectLocalDataError(store.findByCae('76123456789012'), 'mismatch');
    });
  });

  // El aviso es lo único que le dice a la persona de quién es la base: qué dato es distinto y cuál tiene.
  it('el aviso dice qué dato es distinto y su valor', async () => {
    const { store } = await movedTo(OTHER_CUIT, 'testing');

    await expect(store.save(NEXT)).rejects.toThrow(`es de otra base (emisor_cuit: ${CUIT}).`);
  });

  it('un dato que la base no tiene aparece como "sin dato"', async () => {
    const { store, target } = await movedTo(CUIT, 'produccion');

    inspect(target, (database) => database.exec("DELETE FROM metadatos WHERE clave = 'entorno'"));

    await expect(store.save(NEXT)).rejects.toThrow('es de otra base (entorno: sin dato).');
  });

  it('una base de SQLite de otro programa (otro application_id) da mismatch y no se toca', async () => {
    const { dataDirectory, file } = await savedBase();

    inspect(file, (database) => database.exec('PRAGMA application_id = 12345'));

    await expectUntouched(file, () => expectLocalDataError(openStore(dataDirectory).save(NEXT), 'mismatch'));
  });
});
