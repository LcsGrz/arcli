import { chmodSync, copyFileSync, mkdirSync, readdirSync, statSync, truncateSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import { describeVoucherDatabase, type DescribeVoucherDatabaseOptions } from '../index';

import {
  CUIT,
  fingerprint,
  movableClock,
  openStore,
  OTHER_CUIT,
  temporaryDataDirectory,
  VERSION,
  voucherRecord,
  vouchersFile,
  withPermissions,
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
  // Las `danada-…` son de antes del 9/12/2026: se siguen listando junto a las `rota-…` nuevas.
  it('lista las bases apartadas de la carpeta, y no las copias', async () => {
    const dataDirectory = temporaryDataDirectory();

    await openStore(dataDirectory).save(voucherRecord());

    const file = vouchersFile(dataDirectory);
    const damaged = join(dirname(file), 'comprobantes.danada-2026-11-20-100000.db');
    const broken = join(dirname(file), 'comprobantes.rota-2026-11-22-100000.db');
    const replaced = join(dirname(file), 'comprobantes.reemplazada-2026-11-21-110000.db');

    copyFileSync(file, damaged);
    copyFileSync(file, broken);
    copyFileSync(file, replaced);

    const { setAside } = await describeVoucherDatabase(options(dataDirectory));

    expect(setAside.map((path) => basename(path))).toEqual([basename(damaged), basename(replaced), basename(broken)]);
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

  // DATOS-1 (decidido el 2/12): una base que no se puede leer no corta `arcli datos`.
  it('una base dañada no corta: problem damaged, con lo que se sabe sin abrirla, sin apartarla ni tocarla', async () => {
    const dataDirectory = temporaryDataDirectory();

    await openStore(dataDirectory).save(voucherRecord());

    const file = vouchersFile(dataDirectory);

    truncateSync(file, 100);

    const before = fingerprint(file);
    const described = await describeVoucherDatabase(options(dataDirectory, '2026-01-01T00:00:00.000Z'));

    expect(described).toEqual({ exists: true, problem: 'damaged', setAside: [], sizeBytes: 100, vouchers: 0 });
    expect(fingerprint(file)).toEqual(before);
  });

  it('la base de otro CUIT en su lugar: problem mismatch', async () => {
    const dataDirectory = temporaryDataDirectory();

    await openStore(dataDirectory, { cuit: OTHER_CUIT }).save(voucherRecord());
    mkdirSync(dirname(vouchersFile(dataDirectory)), { recursive: true });
    copyFileSync(vouchersFile(dataDirectory, OTHER_CUIT), vouchersFile(dataDirectory));

    await expect(describeVoucherDatabase(options(dataDirectory))).resolves.toMatchObject({
      exists: true,
      problem: 'mismatch',
    });
  });

  it('una carpeta en el lugar de la base: existe, sin tamaño, con su problema', async () => {
    const dataDirectory = temporaryDataDirectory();

    mkdirSync(vouchersFile(dataDirectory), { recursive: true });

    const described = await describeVoucherDatabase(options(dataDirectory));

    expect(described).toMatchObject({ exists: true, problem: expect.any(String), vouchers: 0 });
    expect(described).not.toHaveProperty('sizeBytes');
  });

  // Sin permiso para entrar a la carpeta del entorno no se sabe si la base está: se dice que hay algo, con su problema.
  it.runIf(withPermissions)('sin permiso sobre la carpeta: existe, con su problema y sin tamaño', async () => {
    const dataDirectory = temporaryDataDirectory();

    await openStore(dataDirectory).save(voucherRecord());

    const folder = dirname(vouchersFile(dataDirectory));

    chmodSync(folder, 0o000);

    try {
      const described = await describeVoucherDatabase(options(dataDirectory));

      expect(described).toMatchObject({ exists: true, problem: 'unavailable', vouchers: 0 });
      expect(described).not.toHaveProperty('sizeBytes');
    } finally {
      chmodSync(folder, 0o700);
    }
  });

  // Un error que no es de la base (un bug) no se disfraza de problema de la base.
  it('un error que no es de la base sale como vino', async () => {
    const dataDirectory = temporaryDataDirectory();
    const bug = new Error('el reloj se rompió');

    await openStore(dataDirectory).save(voucherRecord());

    await expect(
      describeVoucherDatabase({
        ...options(dataDirectory),
        clock: {
          now: () => {
            throw bug;
          },
        },
      }),
    ).rejects.toBe(bug);
  });

  // DATOS-1, revisión de #356: con la base tomada, describir reintenta como toda lectura y avisa con `onWaiting`
  // antes de cada pausa, así `arcli datos` y el asistente muestran que esperan.
  it('con la base tomada avisa con onWaiting y, cuando se suelta, la describe', async () => {
    const dataDirectory = temporaryDataDirectory();

    await openStore(dataDirectory).save(voucherRecord());

    const holder = new DatabaseSync(vouchersFile(dataDirectory));
    let waits = 0;

    holder.exec('BEGIN EXCLUSIVE');

    try {
      const described = await describeVoucherDatabase({
        ...options(dataDirectory),
        busyTimeoutMs: 20,
        onWaiting: () => {
          waits += 1;

          if (holder.isTransaction) {
            holder.exec('ROLLBACK');
          }
        },
      });

      expect(waits).toBeGreaterThanOrEqual(1);
      expect(described).toMatchObject({ exists: true, vouchers: 1 });
      expect(described).not.toHaveProperty('problem');
    } finally {
      holder.close();
    }
  });
});
