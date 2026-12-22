import { describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../local-data/local-data-error';
import { retryOtherSale } from '../pending-other-sale';
import type { NewPending } from '../pending-store';

import {
  advance,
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
  retry,
  retryOne,
  retryOptions,
  rowOf,
  type Sale,
  saleOf,
  SALES,
  sellElsewhere,
  SERVICES,
  stateOf,
  unconfirmed,
  unsent,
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

describe.each(SERVICES)('$name: uno que nunca salió y ya se cargó de nuevo a mano', (sale) => {
  /** Quedó sin enviar y después se emitió una igual. */
  async function repeatedByHand() {
    const pending = await unsent(sale);

    advance(1000);
    await emitFirst(sale);
    expect(authorizedNumbers()).toEqual([NEXT]);

    return pending;
  }

  it('no sale solo ni preguntando por todos: queda para revisar, con el número y el CAE de la otra', async () => {
    const pending = await repeatedByHand();
    const { confirmed, results } = await retry([pending]);

    expect(results.map(outcomeOf)).toEqual(['sin-emitir: dudoso']);
    expect(confirmed).toEqual([]);
    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(stateOf(pending)).toEqual(['a-revisar (dudoso)', null]);
    expect(results[0]?.pending.hallazgo).toMatchObject({ cae: ledger().authorizations[0]?.cae, numero: NEXT });
  });

  it('sale cuando la persona dice que es otra venta, una sola vez', async () => {
    const pending = await repeatedByHand();
    const doubtful = (await retryOne(pending)).pending;

    expect(outcomeOf(await retryOtherSale(doubtful, retryOptions()))).toBe('emitido');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
    expect(outcomeOf(await retryOne(pending))).toBe('ya-emitido');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });

  it('dijo que es otra y ARCA no contestó al mandarla: el reintento que sigue no se lo pregunta de nuevo', async () => {
    const pending = await repeatedByHand();
    const doubtful = (await retryOne(pending)).pending;

    await queue().record(doubtful, { hecho: 'es-otra-venta' });

    expect(outcomeOf(await retryOne(pending))).toBe('emitido');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });

  it('la otra sale desde otra ventana mientras se confirma: tampoco se manda', async () => {
    const pending = await unsent(sale);

    advance(1000);

    const result = await retryOne(pending, {
      async confirm() {
        await emitFirst(sale);

        return true;
      },
    });

    expect(outcomeOf(result)).toBe('sin-emitir: dudoso');
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('la cola no dice si ya se repitió: no se manda', async () => {
    const pending = await repeatedByHand();
    const findAlike = () => Promise.reject(new LocalDataError('locked', 'base falsa'));

    expect(outcomeOf(await retryOne(pending, { store: { ...queue(), findAlike } }))).toBe(
      'sin-emitir: base-no-disponible',
    );
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('una igual emitida antes de cargarlo es otra venta: sale', async () => {
    await emitFirst(sale);
    advance(1000);

    expect(outcomeOf(await retryOne(await unsent(sale)))).toBe('emitido');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });

  it('varios iguales entre sí salen todos, también de a uno', async () => {
    const [first, second, third] = [await unsent(sale), await unsent(sale), await unsent(sale)];

    expect((await retry([first, second])).results.map(outcomeOf)).toEqual(['emitido', 'emitido']);
    expect(outcomeOf(await retryOne(third))).toBe('emitido');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1, NEXT + 2]);
  });

  it('uno sin enviar y otro cortado después, iguales, reintentados juntos: salen los dos', async () => {
    const first = await unsent(sale);

    advance(1000);

    const cut = await unconfirmed(sale);

    nextDay();

    expect((await retry([first, cut])).results.map(outcomeOf)).toEqual(['emitido', 'emitido']);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });
});

it('uno emitido de su mismo lote es otra venta: el que faltaba sale', async () => {
  const sale = saleOf('fc');
  const store = queue();
  const { atajo, entrada, fecha, moneda, puntoVenta, solicitud, tipo, totalCentavos } = await unconfirmed(sale);
  const common = { atajo, entrada, fecha, moneda, puntoVenta, servicio: 'wsfe', tipo, totalCentavos };
  const inBatch = (orden: number, rest: object) =>
    store.create({ ...common, ...rest, lote: { id: 'lote-1', orden } } as NewPending);
  const left = await inBatch(1, { origen: 'cola' });

  advance(1000);

  const issued = await inBatch(2, { origen: 'emision', solicitud });

  await store.record(issued, { cae: '75000000000009', fuente: 'respuesta', hecho: 'emitido', numero: NEXT });

  expect(outcomeOf(await retryOne(left))).toBe('emitido');
});
