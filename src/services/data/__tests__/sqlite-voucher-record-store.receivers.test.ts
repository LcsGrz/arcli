import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';

import { openStore, temporaryDataDirectory, voucherRecord, vouchersFile } from './local-data.fixtures';

/*
 * Tests primero de "Agregar desde tus comprobantes" (Clientes en el asistente): `listReceivers` agrupa los vigentes
 * por receptor, en una sola lectura, con cuántos tiene cada uno y su último.
 */

const ACME = '30711111111';
const PEREZ = '20222222223';

let nextCae = 76_300_000_000_000;

/** Un comprobante con su propio CAE y número. */
function issued(overrides: Partial<VoucherRecord>): VoucherRecord {
  nextCae += 1;

  return voucherRecord({ cae: String(nextCae), numero: nextCae - 76_300_000_000_000, ...overrides });
}

const toAcme = (fecha: string, overrides: Partial<VoucherRecord> = {}) =>
  issued({ fecha, receptorNumeroDocumento: ACME, receptorTipoDocumento: 80, ...overrides });

const toPerez = (fecha: string, overrides: Partial<VoucherRecord> = {}) =>
  issued({ fecha, receptorNumeroDocumento: PEREZ, receptorTipoDocumento: 86, ...overrides });

/** Una E a un cliente del exterior. */
const exported = (fecha: string, overrides: Partial<VoucherRecord> = {}) =>
  issued({ fecha, receptorPais: 212, servicio: 'wsfex', tipo: 19, ...overrides });

describe('listReceivers', () => {
  it('agrupa por documento, del que tiene más al que tiene menos, con los datos de su último', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      toPerez('2026-11-02', { receptorNombre: 'Pérez' }),
      toAcme('2026-11-01', { receptorDomicilio: 'Calle 1', receptorNombre: 'ACME viejo' }),
      toAcme('2026-11-20', {
        receptorCondicionIva: 1,
        receptorDomicilio: 'Calle 2',
        receptorNombre: 'ACME SA',
        tipo: 1,
      }),
      // El mismo número como CUIL: el mismo receptor, como en clientes.db.
      toAcme('2026-11-10', { receptorTipoDocumento: 86 }),
    ]);

    const receivers = await store.listReceivers();

    expect(receivers.map(({ cantidad, ultimo }) => [ultimo.receptorNumeroDocumento, cantidad])).toEqual([
      [ACME, 3],
      [PEREZ, 1],
    ]);
    expect(receivers[0]?.ultimo).toEqual({
      cae: expect.any(String),
      fecha: '2026-11-20',
      numero: expect.any(Number),
      puntoVenta: 2,
      receptorCondicionIva: 1,
      receptorDomicilio: 'Calle 2',
      receptorNombre: 'ACME SA',
      receptorNumeroDocumento: ACME,
      receptorTipoDocumento: 80,
      servicio: 'wsfe',
      tipo: 1,
    });
    expect(receivers[0]?.clienteIds).toEqual([]);
  });

  it('con la misma cantidad, primero el del último más nuevo; en la misma fecha, el número más alto es el último', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      toAcme('2026-11-05', { numero: 40, receptorNombre: 'ACME 40' }),
      toAcme('2026-11-05', { numero: 41, receptorNombre: 'ACME 41' }),
      toPerez('2026-11-09'),
      toPerez('2026-11-01'),
    ]);

    const receivers = await store.listReceivers();

    expect(receivers.map(({ ultimo }) => ultimo.receptorNumeroDocumento)).toEqual([PEREZ, ACME]);
    expect(receivers[1]?.ultimo).toMatchObject({ numero: 41, receptorNombre: 'ACME 41' });
  });

  it('los reemplazados no cuentan ni son el último', async () => {
    const store = openStore(temporaryDataDirectory());
    const first = toAcme('2026-11-20', { receptorNombre: 'Reemplazado' });

    await store.save(first);
    await store.save({ ...toAcme('2026-11-19', { receptorNombre: 'Vigente' }), numero: first.numero });
    await store.save(toAcme('2026-11-01'));

    const [acme, ...rest] = await store.listReceivers();

    expect(rest).toEqual([]);
    expect(acme).toMatchObject({ cantidad: 2, ultimo: { fecha: '2026-11-19', receptorNombre: 'Vigente' } });
  });

  it('el consumidor final sin identificar no es un receptor', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      issued({ receptorCondicionIva: 5, receptorNumeroDocumento: '0', receptorTipoDocumento: 99 }),
      issued({ receptorCondicionIva: 5, receptorNumeroDocumento: '0', receptorTipoDocumento: 99 }),
      issued({ receptorNumeroDocumento: '12345678', receptorTipoDocumento: 99 }),
      toPerez('2026-11-02'),
    ]);

    expect((await store.listReceivers()).map(({ ultimo }) => ultimo.receptorNumeroDocumento)).toEqual([PEREZ]);
  });

  it('la E: por país e ID impositivo (sin espacios ni guiones, sin mayúsculas) o, sin ID, por país, nombre y CUIT del país', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      exported('2026-11-01', { receptorIdImpositivo: 'ab-12 3', receptorNombre: 'Acme Inc' }),
      exported('2026-11-03', { receptorIdImpositivo: 'AB123', receptorNombre: 'Acme Inc.' }),
      // Otro país con el mismo ID: otro receptor.
      exported('2026-11-02', { receptorIdImpositivo: 'AB123', receptorNombre: 'Acme SA', receptorPais: 203 }),
      exported('2026-11-04', { receptorCuitPais: '55000002206', receptorNombre: 'Globex' }),
      exported('2026-11-05', { receptorCuitPais: '55000002206', receptorNombre: 'GLOBEX' }),
      // Otro CUIT del país: otro receptor con el mismo nombre.
      exported('2026-11-06', { receptorCuitPais: '55000002214', receptorNombre: 'Globex' }),
      // Sin país, o sin nombre (aunque tenga ID): no se puede guardar como cliente.
      exported('2026-11-07', { receptorNombre: 'Sin país', receptorPais: undefined }),
      exported('2026-11-08', { receptorDomicilio: 'Solo domicilio' }),
      exported('2026-11-09', { receptorIdImpositivo: 'SOLO-ID' }),
    ]);

    const receivers = await store.listReceivers();

    expect(
      receivers.map(({ cantidad, ultimo }) => [
        cantidad,
        ultimo.receptorPais,
        ultimo.receptorIdImpositivo ?? ultimo.receptorNombre,
      ]),
    ).toEqual([
      [2, 212, 'GLOBEX'],
      [2, 212, 'AB123'],
      [1, 212, 'Globex'],
      [1, 203, 'AB123'],
    ]);
  });

  it('dice con qué clientes guardados se le facturó, cada uno una vez', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      exported('2026-11-01', { clienteId: 'cliente-1', receptorIdImpositivo: 'X1', receptorNombre: 'X' }),
      exported('2026-11-02', { clienteId: 'cliente-1', receptorIdImpositivo: 'X1', receptorNombre: 'X' }),
      exported('2026-11-03', { clienteId: 'cliente-2', receptorIdImpositivo: 'X1', receptorNombre: 'X' }),
      exported('2026-11-04', { receptorIdImpositivo: 'X1', receptorNombre: 'X' }),
    ]);

    const [receiver] = await store.listReceivers();

    expect(receiver?.cantidad).toBe(4);
    expect([...(receiver?.clienteIds ?? [])].sort()).toEqual(['cliente-1', 'cliente-2']);
  });

  it('sin base, ninguno, y no la crea', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(openStore(dataDirectory).listReceivers()).resolves.toEqual([]);
    expect(existsSync(vouchersFile(dataDirectory))).toBe(false);
  });
});
