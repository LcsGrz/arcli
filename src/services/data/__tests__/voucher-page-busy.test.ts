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

/** Cuánto la tiene el otro: varias veces el bloqueo que se tolera, para que esperarlo no pase de casualidad. */
const HOLD_MS = 2000;
/**
 * El peor bloqueo del event loop que se acepta: el criterio, 200 ms (medido en macOS: a lo sumo unos 100). En Windows
 * cada pausa del driver dura al menos el tic del reloj (unos 15,6 ms) y una vuelta de `BUSY_SLICE_MS` puede llegar a
 * unos 60 ms (sqlite-driver.ts), así que un intento de 50 ms puede pasar de 100: ahí, el doble. A eso se le suma el
 * retraso que el timer ya tiene sin SQLite (`timerNoise`): con la máquina cargada (la suite en paralelo) el timer se
 * atrasa solo, y eso no es de la base. En los runners de Windows del CI, con dos suites a la vez, llegó a 825 ms sin que
 * nada esperara a la base: ahí el límite es la mitad de lo que el otro la tiene tomada (`HOLD_MS`), que sigue atrapando
 * lo que importa, que guardar espere a que el otro suelte.
 */
const MAX_BLOCK_MS = process.platform === 'win32' ? HOLD_MS / 2 : 200;

/** El peor retraso del timer en 300 ms sin hacer nada: el ruido de la máquina. */
const timerNoise = async () => (await worstBlock(() => new Promise((resolve) => setTimeout(resolve, 300)))).blockedMs;

/** El peor retraso de un timer de 10 ms mientras corre `run`: cuánto estuvo bloqueado el proceso. */
async function worstBlock<T>(run: () => Promise<T>): Promise<{ readonly blockedMs: number; readonly value: T }> {
  let worst = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();

    worst = Math.max(worst, now - last - 10);
    last = now;
  }, 10);

  try {
    const value = await run();

    // El timer atrasado corre recién ahora: sin esta pausa, el último bloqueo no se mide.
    await new Promise((resolve) => setTimeout(resolve, 30));

    return { blockedMs: worst, value };
  } finally {
    clearInterval(timer);
  }
}

describe('"Cargar más" con la base tomada por otro proceso', () => {
  it(
    'la página llega con la base todavía tomada y guardar después no bloquea el proceso',
    { timeout: 60_000 },
    async () => {
      const dataDirectory = temporaryDataDirectory();
      const setup = openStore(dataDirectory, { environment: 'produccion' });

      // Que la base exista: sin ella, guardar la crea con el turno (otro camino).
      await setup.recordLastNumber(11, 3, 10);

      const records = openStore(dataDirectory, { environment: 'produccion', responsive: true });
      const gateway = { getLastNumber: async () => 10, getVoucher: async (number: number) => issued(number) };
      const source = { ...resolveQueryableVoucher('fc'), gateway } as VoucherSource;
      const other = await holdInWorker(
        vouchersFile(dataDirectory, undefined, 'produccion'),
        'BEGIN IMMEDIATE',
        HOLD_MS,
      );
      const request = { environment: 'produccion', fromNumber: 9, limit: 3, pointOfSale: 3 } as const;
      const limit = MAX_BLOCK_MS + (await timerNoise());

      const { blockedMs, value: page } = await worstBlock(() =>
        lookupVoucherPage(source, request, { arcaOnly: false, records }),
      );

      // La página no esperó a que el otro soltara.
      expect(other.held()).toBe(true);
      expect(page.vouchers.map((voucher) => voucher.number)).toEqual([9, 8, 7]);
      expect(blockedMs).toBeLessThan(limit);

      // El guardado espera al otro sin bloquear el proceso, y lo traído queda.
      const saved = await worstBlock(() => page.save());

      await other.done;
      expect(saved.blockedMs).toBeLessThan(limit);
      expect(saved.value).toEqual({ local: {}, savedFromArca: 3 });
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
      await other.done;
    },
  );
});
