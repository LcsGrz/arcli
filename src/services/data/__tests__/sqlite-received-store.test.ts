import { copyFileSync, mkdirSync, readdirSync, readFileSync, truncateSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import type { ReceivedVoucher } from '../../../modules/vouchers/received-store';
import { openSqliteReceivedStore, type SqliteReceivedStoreOptions } from '../sqlite-received-store';

import {
  APPLICATION_ID,
  backupNames,
  CUIT,
  expectLocalDataError,
  fingerprint,
  health,
  inMemory,
  inspect,
  movableClock,
  OTHER_CUIT,
  permissions,
  SCHEMA_V1,
  temporaryDataDirectory,
  VERSION,
  withPermissions,
} from './local-data.fixtures';

/* Lo propio de recibidos.db: el archivo, de quién es, la dañada y lo que se completa. Todos los datos son ficticios. */

const receivedFile = (dataDirectory: string, cuit = CUIT, environment: ArcliEnvironment = 'testing') =>
  join(dataDirectory, 'datos', cuit, environment, 'recibidos.db');

const open = (dataDirectory: string, options: Partial<SqliteReceivedStoreOptions> = {}) =>
  openSqliteReceivedStore({
    backups: { enabled: true },
    clock: movableClock(),
    cuit: CUIT,
    environment: 'testing',
    version: VERSION,
    ...options,
    dataDirectory,
  });

const received = (changes: Partial<ReceivedVoucher> = {}): ReceivedVoucher => ({
  alicuotasIva: [{ alicuotaId: 5, baseCentavos: 100_000, importeCentavos: 21_000 }],
  cae: '86400000000001',
  cotizacion: '1450.500000',
  emisorNombre: 'PROVEEDOR DE PRUEBA SA',
  emisorNumeroDocumento: '30712345671',
  emisorTipoDocumento: 80,
  exentoCentavos: 0,
  fecha: '2026-11-10',
  ivaCentavos: 21_000,
  monedaOriginal: 'USD',
  netoCentavos: 100_000,
  noGravadoCentavos: 0,
  numero: 1,
  puntoVenta: 3,
  tipo: 1,
  totalCentavos: 121_000,
  tributosCentavos: 0,
  ...changes,
});

/** Lo que trae el archivo de uno sin informar. */
const bare = (): ReceivedVoucher => ({
  cae: '86400000000001',
  emisorNumeroDocumento: '30712345671',
  emisorTipoDocumento: 80,
  fecha: '2026-11-10',
  numero: 1,
  puntoVenta: 3,
  tipo: 1,
  totalCentavos: 121_000,
});

const everything = (dataDirectory: string) => open(dataDirectory).readPeriod('2026-01-01', '2026-12-31');

async function withReceived(...vouchers: readonly ReceivedVoucher[]) {
  const dataDirectory = temporaryDataDirectory();

  await open(dataDirectory).importAll(vouchers.length > 0 ? vouchers : [received()]);

  return { dataDirectory, file: receivedFile(dataDirectory) };
}

describe('recibidos.db: el archivo', () => {
  it('es una base sana con el esquema de referencia, y su copia diaria', async () => {
    const { dataDirectory, file } = await withReceived();
    const objects = (database: DatabaseSync) =>
      database
        .prepare('SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name')
        .all()
        .map(({ name, sql }) => [name, String(sql).replace(/\s+/g, ' ')]);
    const reference = readFileSync(new URL('fixtures/recibidos-v1.sql', import.meta.url), 'utf8');

    expect(health(file)).toEqual({ applicationId: APPLICATION_ID, check: 'ok', version: SCHEMA_V1 });
    expect(inspect(file, objects)).toEqual(inMemory(reference, objects));
    expect(backupNames(dataDirectory)).toEqual(['recibidos-2026-11-26-120000.db']);
    expect(readdirSync(dirname(file)).toSorted()).toEqual(['copias', 'recibidos.db']);
  });

  it.runIf(withPermissions)('solo la puede leer su dueño', async () => {
    const { file } = await withReceived();

    expect(permissions(file)).toBe(0o600);
    expect(permissions(dirname(file))).toBe(0o700);
  });

  it('leer o mirar qué se importaría no la crea', async () => {
    const dataDirectory = temporaryDataDirectory();

    expect(await everything(dataDirectory)).toEqual({ records: [] });
    expect(await open(dataDirectory).previewImport([received()])).toEqual([{ kind: 'nuevo' }]);
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  it.each([
    [OTHER_CUIT, 'testing'],
    [CUIT, 'produccion'],
  ] as const)('copiada a la carpeta de %s/%s no se usa ni se toca', async (cuit, environment) => {
    const { dataDirectory, file } = await withReceived();
    const target = receivedFile(dataDirectory, cuit, environment);

    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);

    const before = fingerprint(target);

    await expectLocalDataError(open(dataDirectory, { cuit, environment }).importAll([received()]), 'mismatch');
    expect(fingerprint(target)).toEqual(before);
  });

  it('dañada, leer lo dice sin tocarla; importar la aparta y la repone desde su copia', async () => {
    const { dataDirectory, file } = await withReceived();

    truncateSync(file, 100);

    const before = fingerprint(file);

    await expectLocalDataError(everything(dataDirectory), 'damaged');
    expect(fingerprint(file)).toEqual(before);

    const { outcomes, recovered } = await open(dataDirectory).importAll([received({ numero: 2 })]);

    expect(outcomes).toEqual([{ kind: 'nuevo' }]);
    expect(recovered).toMatchObject({
      restoredFrom: expect.stringContaining('recibidos-2026-11-26'),
      setAside: expect.stringContaining('recibidos.rota-'),
    });
    expect((await everything(dataDirectory)).records.map(({ numero }) => numero)).toEqual([1, 2]);
  });
});

describe('recibidos.db: lo guardado', () => {
  it('vuelve entero, y lo que no se informó no aparece', async () => {
    const other = { ...bare(), emisorNumeroDocumento: '30711111111', fecha: '2026-12-01' };
    const { dataDirectory } = await withReceived(other, received());

    expect(await everything(dataDirectory)).toEqual({ lastDate: '2026-12-01', records: [received(), other] });
    // El último es de toda la base, no del período.
    expect(await open(dataDirectory).readPeriod('2026-11-10', '2026-11-10')).toEqual({
      lastDate: '2026-12-01',
      records: [received()],
    });
  });

  it('llena todo lo que faltaba y no cambia nada de lo que ya estaba', async () => {
    const { dataDirectory } = await withReceived(bare());

    expect((await open(dataDirectory).importAll([received()])).outcomes).toEqual([{ kind: 'completado' }]);
    expect((await everything(dataDirectory)).records).toEqual([received()]);

    const { outcomes } = await open(dataDirectory).importAll([
      received({ cae: '86400000000009', emisorNombre: 'OTRO NOMBRE' }),
      bare(),
    ]);

    expect(outcomes).toEqual([
      { differs: false, kind: 'igual' },
      { differs: false, kind: 'igual' },
    ]);
    expect((await everything(dataDirectory)).records).toEqual([received()]);
  });

  it.each([
    ['guardado', true],
    ['más arriba en el archivo', false],
  ])('con otro total u otra fecha que el %s, avisa y no se usa', async (_name, isSaved) => {
    const dataDirectory = temporaryDataDirectory();
    const vouchers = [received(), received({ totalCentavos: 1 }), received({ fecha: '2026-11-11' }), received()];

    if (isSaved) {
      await open(dataDirectory).importAll([received()]);
    }

    const { outcomes } = await open(dataDirectory).importAll(vouchers);
    const same = { differs: false, kind: 'igual' };
    const differs = { differs: true, kind: 'igual' };

    expect(outcomes).toEqual([isSaved ? same : { kind: 'nuevo' }, differs, differs, same]);
    expect((await everything(dataDirectory)).records).toEqual([received()]);
  });

  it('uno inválido no deja ninguno', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(
      open(dataDirectory).importAll([received(), received({ emisorNumeroDocumento: '' })]),
    ).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });
});
