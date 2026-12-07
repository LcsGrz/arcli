import { readdirSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { describe, expect, it } from 'vitest';

import { companyClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import { detailedExportRecord } from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import { openSqliteClientStore } from '../index';

import {
  clientsFile,
  CUIT,
  expectLocalDataError,
  inspect,
  makeOld,
  movableClock,
  openStore,
  recoveryOf,
  scalar,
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

    expect(outcome).toEqual({ kind: 'saved' });
    await expect(openStore(dataDirectory).findByCae(SECOND.cae)).resolves.toMatchObject({
      permisos: SECOND.permisos,
    });
    // Lo que estaba sigue: el comprobante anterior no se tocó.
    await expect(openStore(dataDirectory).findByCae(FIRST.cae)).resolves.toMatchObject({ cae: FIRST.cae });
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
    expect(basename(recoveryOf(outcome)?.setAside ?? '')).toMatch(/^comprobantes\.danada-/);
    expect(tables(file)).toContain('comprobantes');
    expect(schemaEvents(file)).toEqual([]);
  });
});

describe('clientes.db: una tabla hija que falta se repone al guardar', () => {
  const openClients = (dataDirectory: string) =>
    openSqliteClientStore({ clock: movableClock(), cuit: CUIT, dataDirectory, version: VERSION });

  it('sin contactos, guardar un cliente con email repone la tabla y guarda', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = clientsFile(dataDirectory);

    await openClients(dataDirectory).create(companyClient({ alias: 'uno', numeroDocumento: '20111111112' }));
    inspect(file, (database) => database.exec('DROP TABLE contactos'));

    const created = await openClients(dataDirectory).create(companyClient());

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
});
