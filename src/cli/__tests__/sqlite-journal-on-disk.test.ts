// arcli-tests: journal en disco
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { openSqliteVoucherRecordStore } from '../../services/data';
import { findSavedByCae } from '../../testing/voucher-record-stores';

import { vouchersFileOf, voucherTo } from './clients-seed.fixture';

/**
 * Fuera de src/services/data el setup lleva el `-journal` de SQLite a memoria (src/__tests__/sqlite-without-disk-flush.ts),
 * salvo con la línea de arriba de todo. Sin ella, el segundo save no necesita crear el journal en la carpeta de solo
 * lectura, guarda, y este test falla con "promise resolved { kind: 'saved' } instead of rejecting": producción da
 * `read-only`. Es el caso de sqlite-voucher-record-store.disk.test.ts, desde afuera: fija que la línea devuelve lo de
 * producción. Datos ficticios.
 */
const CUIT = '20111111112';
const withPermissions = process.platform !== 'win32' && process.getuid?.() !== 0;

let dataDirectory = '';

afterEach(() => {
  rmSync(dataDirectory, { force: true, recursive: true });
});

describe.skipIf(!withPermissions)('con la línea del journal en disco', () => {
  it('carpeta de solo lectura con la base creada: save da read-only, no toca la base y se sigue leyendo', async () => {
    dataDirectory = mkdtempSync(join(tmpdir(), 'arcli-journal-'));

    const file = vouchersFileOf(dataDirectory, CUIT, 'testing');
    const store = openSqliteVoucherRecordStore({
      clock: { now: () => new Date('2026-11-20T15:00:00.000Z') },
      cuit: CUIT,
      dataDirectory,
      environment: 'testing',
      version: '0.0.0-test',
    });
    const first = voucherTo('20222222223', 1, '2026-11-20');

    await store.save(first);

    const before = readFileSync(file);

    chmodSync(dirname(file), 0o500);

    try {
      await expect(store.save(voucherTo('20222222223', 2, '2026-11-20'))).rejects.toMatchObject({
        name: 'LocalDataError',
        reason: 'read-only',
      });
      await expect(findSavedByCae(store, first.cae)).resolves.toMatchObject({ numero: 1 });
      expect(readFileSync(file).equals(before)).toBe(true);
      expect(readdirSync(dirname(file))).toEqual(['comprobantes.db']);
    } finally {
      chmodSync(dirname(file), 0o700);
    }
  });
});
