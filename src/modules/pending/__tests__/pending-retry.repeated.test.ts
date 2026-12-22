import { describe, expect, it, vi } from 'vitest';

import {
  arca,
  authorizedNumbers,
  deliver,
  EMISSIONS,
  emitFirst,
  ledger,
  NEXT,
  nextDay,
  outcomeOf,
  queue,
  retryOne,
  rowOf,
  type Sale,
  saleOf,
  SALES,
  sellElsewhere,
  SERVICES,
  stateOf,
  unconfirmed,
  useRetries,
} from './pending-retry.fixture';
import { exportRequest } from './pending-store.fixtures';

/**
 * Una venta quedó sin confirmar, su número estaba libre, y la persona la cargó de nuevo: la nueva pide el número que
 * sigue, que es ese mismo, y ARCA autoriza una. Lo que no puede pasar es que el pendiente viejo salga después como si
 * fuera otra venta: ni solo ni con una confirmación para todos. Que se la reconozca al repetirla, en
 * repeated-sale.command.test.ts.
 */
useRetries();

/** Se reintenta la vieja: queda para que decida la persona, sin mandar nada ni preguntar si se emite. */
async function expectLeftToThePerson(pending: Awaited<ReturnType<typeof unconfirmed>>): Promise<void> {
  const confirm = vi.fn(async () => true);

  // La segunda vez, ya marcada, tampoco.
  for (const attempt of [1, 2]) {
    expect(outcomeOf(await retryOne(pending, { confirm })), `reintento ${attempt}`).toBe('sin-emitir: dudoso');
    expect(stateOf(pending)).toEqual(['a-revisar (dudoso)', NEXT]);
  }

  expect(confirm).not.toHaveBeenCalled();
  expect(authorizedNumbers()).toEqual([NEXT]);
}

/** La vieja, sin confirmar y con el número libre, y la nueva, emitida con ese número. */
async function repeatedWithFreeNumber(sale: Sale, between: () => void = () => undefined) {
  const pending = await unconfirmed(sale);

  between();
  await emitFirst(sale);
  expect(authorizedNumbers(), 'la nueva ocupa el número de la vieja').toEqual([NEXT]);

  return pending;
}

describe('la venta repetida ocupó el número del pendiente: no se puede emitir dos veces', () => {
  it.each(SALES)('$name', async (sale) => {
    await expectLeftToThePerson(await repeatedWithFreeNumber(sale));
  });

  it.each(SERVICES)('$name: tampoco si se repitió otro día, con otra fecha', async (sale) => {
    await expectLeftToThePerson(await repeatedWithFreeNumber(sale, nextDay));
  });

  it('fe: tampoco si la nueva lleva otro Id de solicitud, porque otra E usó el de la vieja', async () => {
    const pending = await repeatedWithFreeNumber(saleOf('fe'), () =>
      sellElsewhere(exportRequest({ Cbte_nro: NEXT, Id: 1001, Punto_vta: 4 }), {}),
    );

    expect(ledger().authorizations[0]?.requestId).not.toBe(rowOf(pending.id).id_solicitud);
    await expectLeftToThePerson(pending);
  });

  it.each(SERVICES)('$name: sale recién cuando la persona dice que es otra venta', async (sale) => {
    const pending = await repeatedWithFreeNumber(sale);

    await retryOne(pending);
    await queue().record({ id: pending.id, intento: rowOf(pending.id).intento }, { hecho: 'es-otra-venta' });

    expect(outcomeOf(await retryOne(pending))).toBe('emitido');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });
});

describe.each(SERVICES)('$name: reintentar un pendiente no mira si hay otro igual', (sale) => {
  it('sale aunque otra venta igual, también sin confirmar, ya esté en ARCA', async () => {
    const issued = await unconfirmed(sale);
    const retried = await unconfirmed(sale, {}, NEXT + 1);

    await deliver(issued);
    nextDay();

    const before = arca().count(EMISSIONS[sale.servicio]);

    expect(outcomeOf(await retryOne(retried))).toBe('emitido');
    expect(arca().count(EMISSIONS[sale.servicio]) - before).toBe(1);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
    expect(stateOf(issued), 'la otra queda como estaba').toEqual(['sin-confirmar', NEXT]);
  });
});
