import { describe, expect, it } from 'vitest';

import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { lookupVoucherPage } from '../../../modules/vouchers/voucher-lookup';
import { resolveQueryableVoucher, type VoucherSource } from '../../../modules/vouchers/voucher-query';

import { holdInWorker, openStore, temporaryDataDirectory, vouchersFile } from './local-data.fixtures';

/*
 * "Cargar más" con la base tomada por otro proceso, con SQLite de verdad: la página (lo leído y lo de ARCA) llega
 * mientras el otro todavía la tiene, y el guardado de después no bloquea el proceso más que un intento corto. Antes,
 * la página esperaba al `saveAll`, que bloqueaba el event loop todo lo que el otro la tuviera (hasta 5 s por intento).
 */

const cae = (number: number) => `7600000000${String(number).padStart(4, '0')}`;

const issued = (number: number): IssuedVoucher => ({
  cae: cae(number),
  date: '20261105',
  documentNumber: 0,
  documentTypeCode: 99,
  emissionType: 'CAE',
  ivaAmount: 0,
  netAmount: 100,
  number,
  total: 100,
});

/**
 * Cuánto la tiene el otro si nadie le pide que la suelte: menos que la espera de un intento sin `responsive` (5 s,
 * `DEFAULT_BUSY_TIMEOUT_MS`), así un guardado que la esperara bloqueado la consigue sin que el proceso atienda nada, y
 * mucho más que un intento corto (50 ms), así uno que no bloquea alcanza a pedirle que la suelte aunque la máquina esté
 * cargada. Antes se medía el peor bloqueo del event loop con el reloj, y en el CI de Windows el ruido de la máquina
 * (hasta 2,7 s sin que nada esperara a la base) lo pasaba de cualquier límite.
 */
const HOLD_MS = 4000;

describe('"Cargar más" con la base tomada por otro proceso', () => {
  it(
    'la página llega con la base todavía tomada y guardar después no bloquea el proceso',
    { timeout: 60_000 },
    async () => {
      const dataDirectory = temporaryDataDirectory();
      const setup = openStore(dataDirectory, { environment: 'produccion' });

      // Que la base exista: sin ella, guardar la crea con el turno (otro camino).
      await setup.recordLastNumber(11, 3, 10);

      const other = await holdInWorker(
        vouchersFile(dataDirectory, undefined, 'produccion'),
        'BEGIN IMMEDIATE',
        HOLD_MS,
      );
      /** Si el otro todavía la tenía cuando el proceso atendió algo mientras se guardaba. */
      let heldWhenAttended: boolean | undefined;
      // Con la base tomada, el guardado avisa que espera. Que el event loop atienda algo después del aviso (acá, pedirle
      // al otro que la suelte) prueba que el proceso no quedó bloqueado esperándola: si lo estuviera, el otro la
      // soltaría solo, a los `HOLD_MS`, sin que nadie se lo pidiera.
      const records = openStore(dataDirectory, {
        environment: 'produccion',
        onWaiting: () =>
          setImmediate(() => {
            heldWhenAttended ??= other.held();
            other.release();
          }),
        responsive: true,
      });
      const gateway = { getLastNumber: async () => 10, getVoucher: async (number: number) => issued(number) };
      const source = { ...resolveQueryableVoucher('fc'), gateway } as VoucherSource;

      const page = await lookupVoucherPage(
        source,
        { environment: 'produccion', fromNumber: 9, limit: 3, pointOfSale: 3 },
        { arcaOnly: false, records },
      );

      // La página no esperó a que el otro soltara.
      expect(other.held()).toBe(true);
      expect(page.vouchers.map((voucher) => voucher.number)).toEqual([9, 8, 7]);

      // El guardado espera al otro sin bloquear el proceso, y lo traído queda.
      const saved = await page.save();

      await other.done;
      expect(heldWhenAttended).toBe(true);
      expect(other.releasedOnRequest()).toBe(true);
      expect(saved).toEqual({ local: {}, savedFromArca: 3 });
      expect((await records.findByNumbers(11, 3, [7, 8, 9])).map((record) => record.numero).sort()).toEqual([7, 8, 9]);
    },
  );

  // La página siguiente a una que ya dio `locked` (page-saves.ts): un solo intento, y si sigue tomada, `locked` sin
  // esperar los 30 s de reintentos.
  it(
    'con singleAttempt, la base tomada da locked enseguida, sin esperar a que el otro suelte',
    { timeout: 60_000 },
    async () => {
      const dataDirectory = temporaryDataDirectory();

      await openStore(dataDirectory, { environment: 'produccion' }).recordLastNumber(11, 3, 10);

      const records = openStore(dataDirectory, { environment: 'produccion', responsive: true, singleAttempt: true });
      const other = await holdInWorker(
        vouchersFile(dataDirectory, undefined, 'produccion'),
        'BEGIN IMMEDIATE',
        HOLD_MS,
      );
      const gateway = { getLastNumber: async () => 10, getVoucher: async (number: number) => issued(number) };
      const source = { ...resolveQueryableVoucher('fc'), gateway } as VoucherSource;
      const page = await lookupVoucherPage(
        source,
        { environment: 'produccion', fromNumber: 9, limit: 3, pointOfSale: 3 },
        { arcaOnly: false, records },
      );

      expect(await page.save()).toEqual({ local: { saveFailed: 'locked' }, savedFromArca: 0 });
      expect(other.held()).toBe(true);
      other.release();
      await other.done;
    },
  );
});
