import { existsSync, truncateSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { StoredVoucherRecord, VoucherRecordStore } from '../../../modules/vouchers/voucher-record-store';

import {
  expectLocalDataError,
  makeOld,
  movableClock,
  openStore,
  temporaryDataDirectory,
  voucherRecord,
  vouchersFile,
} from './local-data.fixtures';

/**
 * Tests primero de CLIENTES-1 PR 2 (docs/backlog/diseno-clientes-1-2.md, P3 decidida el 3/12): `clientes ver` muestra
 * los últimos comprobantes guardados de un cliente, buscando por su documento en comprobantes.db. Es un método nuevo
 * del puerto de comprobantes, con este nombre y firma (los eligieron estos tests):
 *
 *     findByReceiver(numeroDocumento: string, limit: number): Promise<readonly StoredVoucherRecord[]>
 *
 * Los vigentes (no reemplazados) con ese número de documento del receptor (solo dígitos), del más nuevo al más viejo
 * por fecha del comprobante y, en la misma fecha, por número; hasta `limit`. Sin base, `[]` sin crearla.
 */

type WithReceiverLookup = VoucherRecordStore & {
  findByReceiver?: (numeroDocumento: string, limit: number) => Promise<readonly StoredVoucherRecord[]>;
};

const RECEIVER = '30711111111';
const OTHER_RECEIVER = '27222222228';

/** Una Factura C al receptor, con un CAE por número. */
const toReceiver = (numero: number, fecha: string, receptorNumeroDocumento = RECEIVER) =>
  voucherRecord({
    cae: String(76_200_000_000_000 + numero),
    fecha,
    numero,
    receptorNumeroDocumento,
    receptorTipoDocumento: 80,
  });

/** El método del store, o falla diciendo que no está. */
function lookupOf(store: VoucherRecordStore) {
  expect(store).toHaveProperty('findByReceiver');

  const { findByReceiver } = store as WithReceiverLookup;

  return (numeroDocumento: string, limit: number) => findByReceiver!.call(store, numeroDocumento, limit);
}

describe('findByReceiver (CLIENTES-1 PR 2, P3)', () => {
  it('los de ese receptor, del más nuevo al más viejo, hasta el límite', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      toReceiver(1, '2026-11-21'),
      toReceiver(5, '2026-11-25'),
      toReceiver(2, '2026-11-22'),
      toReceiver(9, '2026-11-29', OTHER_RECEIVER),
      toReceiver(4, '2026-11-24'),
      toReceiver(3, '2026-11-23'),
    ]);

    const found = await lookupOf(store)(RECEIVER, 3);

    expect(found.map(({ numero }) => numero)).toEqual([5, 4, 3]);
    expect(found[0]).toMatchObject({
      cae: '76200000000005',
      fecha: '2026-11-25',
      receptorNumeroDocumento: RECEIVER,
      savedAt: expect.any(String),
      tipo: 11,
    });
  });

  it('la fecha del comprobante manda, no cuándo se guardó; en la misma fecha, el número más alto', async () => {
    const clock = movableClock('2026-11-20T15:00:00.000Z');
    const store = openStore(temporaryDataDirectory(), { clock });

    await store.save(toReceiver(7, '2026-11-27'));
    clock.set('2026-11-28T15:00:00.000Z');
    // Guardado después, pero de antes (lo trajo `ultimos` de ARCA).
    await store.save(toReceiver(2, '2026-11-02'));
    await store.save(toReceiver(6, '2026-11-27'));

    expect((await lookupOf(store)(RECEIVER, 5)).map(({ numero }) => numero)).toEqual([7, 6, 2]);
  });

  it('uno reemplazado no viene: solo el CAE vigente de ese número', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(toReceiver(1, '2026-11-21'));
    await store.save({ ...toReceiver(1, '2026-11-21'), cae: '76299999999999' });

    expect((await lookupOf(store)(RECEIVER, 5)).map(({ cae }) => cae)).toEqual(['76299999999999']);
  });

  it('un receptor sin comprobantes: lista vacía', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(toReceiver(1, '2026-11-21', OTHER_RECEIVER));

    expect(await lookupOf(store)(RECEIVER, 5)).toEqual([]);
  });

  it('sin base: lista vacía, y no la crea', async () => {
    const dataDirectory = temporaryDataDirectory();

    expect(await lookupOf(openStore(dataDirectory))(RECEIVER, 5)).toEqual([]);
    expect(existsSync(vouchersFile(dataDirectory))).toBe(false);
  });

  it('con la base dañada: LocalDataError damaged', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(toReceiver(1, '2026-11-21'));
    truncateSync(vouchersFile(dataDirectory), 100);
    makeOld(vouchersFile(dataDirectory));

    await expectLocalDataError(lookupOf(store)(RECEIVER, 5), 'damaged');
  });
});

describe('findByReceiver por el cliente guardado (CLIENTES-1 PR 3)', () => {
  const CLIENT_ID = '6f1c1d6e-6d0b-4c4f-9a57-1d3c4b5a6e7f';

  it('cliente_id se guarda y se lee', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save({ ...toReceiver(1, '2026-11-21'), clienteId: CLIENT_ID });

    expect(await store.findByCae('76200000000001')).toMatchObject({ clienteId: CLIENT_ID });
  });

  it('por documento y por vínculo, cada uno una vez, del más nuevo al más viejo', async () => {
    const store = openStore(temporaryDataDirectory());
    // Una E, sin documento, facturada al cliente.
    const withoutDocument = {
      ...toReceiver(2, '2026-11-22'),
      receptorNumeroDocumento: undefined,
      receptorTipoDocumento: undefined,
    };

    await store.saveAll([
      toReceiver(1, '2026-11-21'),
      { ...withoutDocument, clienteId: CLIENT_ID },
      // Con su documento y su vínculo: una sola vez.
      { ...toReceiver(3, '2026-11-23'), clienteId: CLIENT_ID },
      toReceiver(4, '2026-11-24', OTHER_RECEIVER),
    ]);

    expect((await store.findByReceiver(RECEIVER, 5, CLIENT_ID)).map(({ numero }) => numero)).toEqual([3, 2, 1]);
    expect((await store.findByReceiver(undefined, 5, CLIENT_ID)).map(({ numero }) => numero)).toEqual([3, 2]);
    expect(await store.findByReceiver(undefined, 5)).toEqual([]);
  });
});
