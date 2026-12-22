import { describe, expect, it, vi } from 'vitest';

import {
  advance,
  arca,
  arcaGateways,
  authorizedNumbers,
  DAY,
  EMISSIONS,
  ledger,
  NEXT,
  nextDay,
  OTHER_SALE,
  outcomeOf,
  retry,
  rowOf,
  sellElsewhere,
  SERVICES,
  stateOf,
  unconfirmed,
  unsent,
  useRetries,
} from './pending-retry.fixture';

/** La cotización con la que va cada uno, que se muestra antes de confirmar: siempre la que recibe ARCA. */
useRetries();

const NEW_DATE = '2026-11-29';
const IN_DOLLARS = { codigoMoneda: 'DOL' } as const;

/** Desde ahora ARCA publica esa. */
function publish(rate: number): void {
  vi.spyOn(arcaGateways().billing, 'getQuotation').mockResolvedValue(rate);
  vi.spyOn(arcaGateways().exportation, 'getQuotations').mockImplementation(async (date) => [
    { code: 'DOL', date, rate },
  ]);
}

const sentRate = (id: string) => {
  const { MonCotiz, Moneda_ctz } = rowOf(id).solicitud as { readonly MonCotiz?: number; readonly Moneda_ctz?: number };

  return MonCotiz ?? Moneda_ctz;
};

describe.each(SERVICES)('$name en dólares', (sale) => {
  it('sin confirmar, con su fecha: la que ya se había mandado', async () => {
    publish(1450);

    const pending = await unconfirmed(sale, IN_DOLLARS);

    nextDay();
    publish(1500);

    const { confirmed, results } = await retry([pending]);

    expect(results.map(outcomeOf)).toEqual(['emitido']);
    expect(confirmed).toEqual([[expect.objectContaining({ cotizacion: 1450 })]]);
    expect(sentRate(pending.id)).toBe(1450);
  });

  it.each([
    { fecha: undefined, name: 'sin enviar', start: unsent },
    { fecha: NEW_DATE, name: 'con fecha nueva', start: unconfirmed },
  ])('$name: la que publica ARCA ahora', async ({ fecha, start }) => {
    publish(1450);

    const pending = await start(sale, IN_DOLLARS);

    advance(fecha ? 12 * DAY : DAY);
    publish(1500);

    const { confirmed, results } = await retry([pending], { chooseDate: async () => fecha });

    expect(results.map(outcomeOf)).toEqual(['emitido']);
    expect(confirmed).toEqual([[expect.objectContaining({ cotizacion: 1500 })]]);
    expect(sentRate(pending.id)).toBe(1500);
  });

  it('si pierde su número y ahora iría con otra que la confirmada, no se manda', async () => {
    publish(1450);

    const pending = await unconfirmed(sale, IN_DOLLARS);
    const first = arca().count(EMISSIONS[sale.servicio]) + 1;

    nextDay();
    publish(1500);
    arca().respond((operation, call) => {
      if (operation === EMISSIONS[sale.servicio] && call === first) {
        sellElsewhere(pending.solicitud!, OTHER_SALE);
      }

      return undefined;
    });

    const { results } = await retry([pending]);

    expect(results).toMatchObject([
      { cause: { message: expect.stringContaining('otra cotización') as string }, reason: 'cancelado' },
    ]);
    expect(ledger().received.map(({ number }) => number)).toEqual([NEXT]);
    expect(authorizedNumbers()).toEqual([]);
    expect(stateOf(pending)).toEqual(['sin-enviar', null]);
  });

  it('en pesos no hay ninguna para mostrar', async () => {
    const pending = await unconfirmed(sale);

    nextDay();

    expect((await retry([pending])).confirmed[0]?.[0]).not.toHaveProperty('cotizacion');
  });
});
