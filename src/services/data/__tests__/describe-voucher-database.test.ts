import { copyFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { describeVoucherDatabase, type DescribeVoucherDatabaseOptions } from '../index';

import {
  CUIT,
  movableClock,
  openStore,
  temporaryDataDirectory,
  VERSION,
  voucherRecord,
  vouchersFile,
} from './local-data.fixtures';

/*
 * LIBRO-1 PR 1 (diseño 3.1): `describeVoucherDatabase`, lo que DATOS-1 muestra de comprobantes.db: si existe, cuánto
 * pesa, cuántos comprobantes tiene, las bases apartadas y cuántos se guardaron después de una fecha (lo que se pierde
 * al restaurar una copia de ese día).
 */

function options(dataDirectory: string, since?: string): DescribeVoucherDatabaseOptions {
  return {
    clock: movableClock(),
    cuit: CUIT,
    dataDirectory,
    environment: 'testing',
    version: VERSION,
    ...(since === undefined ? {} : { since }),
  };
}

describe('describeVoucherDatabase (LIBRO-1, para DATOS-1)', () => {
  // Mirar no crea nada, igual que leer.
  it('sin base dice que no existe, con cero comprobantes, y no crea datos/', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(describeVoucherDatabase(options(dataDirectory))).resolves.toMatchObject({
      exists: false,
      setAside: [],
      vouchers: 0,
    });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  it('con base: el tamaño del archivo y la cantidad de comprobantes vigentes', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(voucherRecord({ cae: '76000000000001', numero: 1 }));
    await store.save(voucherRecord({ cae: '76000000000002', numero: 2 }));

    await expect(describeVoucherDatabase(options(dataDirectory))).resolves.toMatchObject({
      exists: true,
      sizeBytes: statSync(vouchersFile(dataDirectory)).size,
      vouchers: 2,
    });
  });

  // Las apartadas nunca se borran: se listan para que quien usa el CLI sepa que están.
  it('lista las bases apartadas de la carpeta, y no las copias', async () => {
    const dataDirectory = temporaryDataDirectory();

    await openStore(dataDirectory).save(voucherRecord());

    const file = vouchersFile(dataDirectory);
    const damaged = join(dirname(file), 'comprobantes.danada-2026-11-20-100000.db');
    const replaced = join(dirname(file), 'comprobantes.reemplazada-2026-11-21-110000.db');

    copyFileSync(file, damaged);
    copyFileSync(file, replaced);

    const { setAside } = await describeVoucherDatabase(options(dataDirectory));

    expect(setAside.map((path) => basename(path)).sort()).toEqual([basename(damaged), basename(replaced)]);
  });

  // Lo que queda solo en la apartada al restaurar una copia de ese momento.
  it('cuenta los guardados después de una fecha', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock('2026-11-20T12:00:00.000Z');
    const store = openStore(dataDirectory, { clock });

    await store.save(voucherRecord({ cae: '76000000000001', numero: 1 }));
    clock.set('2026-11-25T12:00:00.000Z');
    await store.save(voucherRecord({ cae: '76000000000002', numero: 2 }));
    await store.save(voucherRecord({ cae: '76000000000003', numero: 3 }));

    await expect(describeVoucherDatabase(options(dataDirectory, '2026-11-22T00:00:00.000Z'))).resolves.toMatchObject({
      savedSince: 2,
      vouchers: 3,
    });
  });

  // `savedSince` está solo si se pidió `since`: con base o sin ella (sin base, cero).
  it('sin base y con since, cero guardados después; sin since, savedSince no aparece', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(describeVoucherDatabase(options(dataDirectory, '2026-11-22T00:00:00.000Z'))).resolves.toEqual({
      exists: false,
      savedSince: 0,
      setAside: [],
      vouchers: 0,
    });
    await expect(describeVoucherDatabase(options(dataDirectory))).resolves.not.toHaveProperty('savedSince');

    await openStore(dataDirectory).save(voucherRecord());

    await expect(describeVoucherDatabase(options(dataDirectory))).resolves.not.toHaveProperty('savedSince');
  });

  // Los reemplazados siguen en la base, pero no son comprobantes vigentes; para `savedSince` sí cuentan.
  it('no cuenta los reemplazados como vigentes, y sí entre los guardados después', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(voucherRecord({ cae: '76000000000001', numero: 1 }));
    await store.save(voucherRecord({ cae: '76000000000011', numero: 1 }));

    await expect(describeVoucherDatabase(options(dataDirectory, '2026-11-01T00:00:00.000Z'))).resolves.toMatchObject({
      savedSince: 2,
      vouchers: 1,
    });
  });
});
