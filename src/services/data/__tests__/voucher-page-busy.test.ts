import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';

import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { lookupVoucherPage } from '../../../modules/vouchers/voucher-lookup';
import { resolveQueryableVoucher, type VoucherSource } from '../../../modules/vouchers/voucher-query';

import { openStore, temporaryDataDirectory, vouchersFile } from './local-data.fixtures';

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

/** Cuánto la tiene el otro. Bastante más que el bloqueo que se tolera, para que esperarlo no pase de casualidad. */
const HOLD_MS = 2000;
/** El peor bloqueo del event loop que se acepta: un intento corto, con margen para el CI de Windows. */
const MAX_BLOCK_MS = 1000;

/** Otro hilo toma la base con `BEGIN IMMEDIATE` y la suelta a los `holdMs`. `state[0]`: 1 tomada, 2 suelta. */
async function holdInWorker(file: string, holdMs: number) {
  const state = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(
    `
    const { workerData } = require('node:worker_threads');
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const { file, holdMs, state } = workerData;
    const database = new DatabaseSync(file, { timeout: 1000 });
    database.exec('BEGIN IMMEDIATE');
    Atomics.store(state, 0, 1);
    Atomics.notify(state, 0);
    Atomics.wait(state, 0, 1, holdMs);
    database.exec('ROLLBACK');
    database.close();
    Atomics.store(state, 0, 2);
    `,
    { eval: true, workerData: { file, holdMs, state } },
  );
  const done = new Promise((resolve) => worker.once('exit', resolve));

  while (Atomics.load(state, 0) !== 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  return { done, held: () => Atomics.load(state, 0) === 1 };
}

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
  // Tests primero.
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
      const other = await holdInWorker(vouchersFile(dataDirectory, undefined, 'produccion'), HOLD_MS);
      const request = { environment: 'produccion', fromNumber: 9, limit: 3, pointOfSale: 3 } as const;

      const { blockedMs, value: page } = await worstBlock(() =>
        lookupVoucherPage(source, request, { arcaOnly: false, records }),
      );

      // La página no esperó a que el otro soltara.
      expect(other.held()).toBe(true);
      expect(page.vouchers.map((voucher) => voucher.number)).toEqual([9, 8, 7]);
      expect(blockedMs).toBeLessThan(MAX_BLOCK_MS);

      // El guardado espera al otro sin bloquear el proceso, y lo traído queda.
      const saved = await worstBlock(() => page.save());

      await other.done;
      expect(saved.blockedMs).toBeLessThan(MAX_BLOCK_MS);
      expect(saved.value).toEqual({ local: {}, savedFromArca: 3 });
      expect((await records.findByNumbers(11, 3, [7, 8, 9])).map((record) => record.numero).sort()).toEqual([7, 8, 9]);
    },
  );
});
