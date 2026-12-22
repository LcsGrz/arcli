import { describe, expect, it } from 'vitest';

import type { RetryOptions } from '../pending-retry';
import type { StoredPending } from '../pending-store';

import {
  arca,
  deliver,
  EMISSIONS,
  expectIssuedOnce,
  expire,
  hookedQueue,
  ledger,
  nextDay,
  outcomeOf,
  queue,
  retry,
  retryOne,
  type Sale,
  SERVICES,
  STARTS,
  stateOf,
  useRetries,
  vouchers,
} from './pending-retry.fixture';

/**
 * El reintento que se muere entre dos pasos y los que corren a la vez: después de cualquiera, otro reintento termina con
 * una sola autorización en ARCA y su CAE en la fila y en los comprobantes. Con procesos de verdad, en pending-retry.e2e.ts.
 */
useRetries();

/** Dónde se muere. `arca`: con la solicitud en ARCA y sin su respuesta. */
type Death = 'arca' | 'cerrado' | 'comprobante' | 'emitido' | 'tomado' | 'tomar';

/** Reintenta en un proceso que se muere en ese paso: desde ahí no vuelve nada ni toca la cola o los comprobantes. */
async function dieAt(death: Death, sale: Sale, pending: StoredPending): Promise<void> {
  let isDead = false;
  let died: () => void = () => undefined;
  const dead = new Promise<void>((resolve) => {
    died = resolve;
  });
  const reach = (step: Death): Promise<void> | void => {
    if (step === death) {
      isDead = true;
      died();
    }

    return isDead ? new Promise<void>(() => undefined) : undefined;
  };
  const local = vouchers();
  const records: RetryOptions['records'] = {
    ...local,
    async save(...args) {
      await reach('comprobante');

      return local.save(...args);
    },
  };
  const store = hookedQueue({
    afterRecord: ({ hecho }) => (hecho === 'emitido' ? reach('cerrado') : undefined),
    afterTake: () => reach('tomado'),
    // Cualquier otro hecho solo frena si ya se murió.
    beforeRecord: ({ hecho }) => (hecho === 'emitido' || isDead ? reach('emitido') : undefined),
    beforeTake: () => reach('tomar'),
  });

  arca().respond((operation) => {
    if (death !== 'arca' || operation !== EMISSIONS[sale.servicio]) {
      return undefined;
    }

    void reach('arca');

    return 'cuelga';
  });

  const alive = retryOne(pending, { records, store }).then((result) => {
    throw new Error(`Terminó sin pasar por «${death}»: ${outcomeOf(result)}`);
  });

  await Promise.race([dead, alive]);
  arca().respond(() => undefined);
}

const stored = async ({ id }: StoredPending) => (await queue().find(id))!;

describe.each(SERVICES)('$name: el proceso muere al reintentar', (sale) => {
  describe.each(STARTS)('$name', ({ start }) => {
    // Tests primero: pasa a it() al implementarlo.
    it.fails.each([
      { authorized: 0, death: 'tomar', name: 'antes de tomarlo' },
      { authorized: 0, death: 'tomado', name: 'entre tomarlo y mandarlo' },
      { authorized: 0, death: 'arca', name: 'esperando a ARCA, que no la recibió' },
      { authorized: 1, death: 'comprobante', name: 'entre recibir el CAE y guardar el comprobante' },
      { authorized: 1, death: 'emitido', name: 'entre guardar el comprobante y cerrarlo' },
      { authorized: 1, death: 'cerrado', name: 'después de cerrarlo' },
    ] as const)('$name: el próximo reintento termina con uno solo', async ({ authorized, death }) => {
      const pending = await start(sale);

      nextDay();
      await dieAt(death, sale, pending);
      expect(ledger().authorizations, 'al morir').toHaveLength(authorized);
      expire();

      expect(outcomeOf(await retryOne(pending))).toBe(authorized ? 'ya-emitido' : 'emitido');
      await expectIssuedOnce(pending);
    });

    // Tests primero: pasa a it() al implementarlo.
    it.fails('esperando a ARCA, que la autorizó: el próximo la reconoce', async () => {
      const pending = await start(sale);

      nextDay();
      await dieAt('arca', sale, pending);
      await deliver(await stored(pending));
      expire();

      expect(outcomeOf(await retryOne(pending))).toBe('ya-emitido');
      await expectIssuedOnce(pending);
    });

    // Tests primero: pasa a it() al implementarlo.
    it.fails('esperando a ARCA, que la procesa recién cuando el próximo ya consultó', async () => {
      const pending = await start(sale);

      nextDay();
      await dieAt('arca', sale, pending);

      const sent = await stored(pending);

      expire();

      const result = await retryOne(pending, {
        confirm: async () => {
          await deliver(sent);

          return true;
        },
      });

      await expectIssuedOnce(pending);
      expect(outcomeOf(result)).toBe('ya-emitido');
    });

    // Tests primero: pasa a it() al implementarlo.
    it.fails('esperando a ARCA: hasta que venza ese envío, el próximo no lo toca', async () => {
      const pending = await start(sale);

      nextDay();
      await dieAt('arca', sale, pending);

      const emissions = arca().count(EMISSIONS[sale.servicio]);

      expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: otro-arcli-lo-emite');
      expect(arca().count(EMISSIONS[sale.servicio])).toBe(emissions);
      expect(stateOf(pending)[0]).toBe('enviando');
    });
  });
});

describe.each(SERVICES)('$name: dos reintentos a la vez', (sale) => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(STARTS)('$name: los dos lo consultaron y confirmaron, y lo manda uno', async ({ start }) => {
    const pending = await start(sale);
    const emission = EMISSIONS[sale.servicio];
    let waiting = 0;
    let bothConfirmed: () => void = () => undefined;
    const confirmed = new Promise<void>((resolve) => {
      bothConfirmed = resolve;
    });
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });

    nextDay();

    const first = arca().count(emission) + 1;

    // ARCA contesta recién cuando el otro terminó o también mandó.
    arca().respond((operation, call) => {
      if (operation !== emission) {
        return undefined;
      }

      if (call > first) {
        release();
      }

      return { demora: released };
    });

    const run = async () => {
      const { results } = await retry([pending], {
        confirm: async () => {
          waiting += 1;

          if (waiting === 2) {
            bothConfirmed();
          }

          await confirmed;

          return true;
        },
      });

      release();

      return results.map(outcomeOf);
    };
    const outcomes = await Promise.all([run(), run()]);

    expect(ledger().received, 'lo que recibió ARCA').toHaveLength(1);
    expect(outcomes.flat().toSorted()).toEqual(['emitido', 'sin-emitir: otro-arcli-lo-emite']);
    await expectIssuedOnce(pending);
  });
});
