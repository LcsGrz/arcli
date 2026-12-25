import { describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../local-data/local-data-error';
import { retryOtherSale } from '../pending-other-sale';
import { serializeRetry } from '../pending-retry.presenter';
import type { NewPending } from '../pending-store';

import {
  advance,
  arca,
  authorizedNumbers,
  deliver,
  EMISSIONS,
  emitFirst,
  expire,
  ledger,
  LOOKS,
  NEXT,
  nextDay,
  OTHER_SALE,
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

const hallazgoOf = async (id: string) => (await queue().find(id))?.hallazgo?.cae;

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

describe.each(SERVICES)('$name: la segunda se cargó con la primera en duda', (sale) => {
  const messageOf = (result: Awaited<ReturnType<typeof retryOne>>) =>
    serializeRetry([{ kind: 'reintentado', result }], 'testing', []).resultados[0]?.mensaje;

  it('la espera, y cuando se sabe que salió queda retenida: el texto dice que era la de antes', async () => {
    const issued = await unconfirmed(sale);

    advance(1000);

    const retried = await unconfirmed(sale, {}, NEXT + 1);

    await deliver(issued);
    nextDay();

    const before = arca().count(EMISSIONS[sale.servicio]);
    const waiting = await retryOne(retried);

    expect(outcomeOf(waiting)).toBe('sin-emitir: otro-sin-confirmar');
    expect(messageOf(waiting)).toContain('Cuando lo cargaste había una venta igual');
    expect(messageOf(waiting)).toContain(`reintentar ${issued.id.slice(0, 8)}`);
    expect(stateOf(issued), 'la otra queda como estaba').toEqual(['sin-confirmar', NEXT]);

    expect(outcomeOf(await retryOne(issued))).toBe('ya-emitido');

    const held = await retryOne(retried);

    expect(outcomeOf(held)).toBe('sin-emitir: dudoso');
    expect(messageOf(held)).toMatch(
      /Cuando lo cargaste había una venta igual pendiente, que puede ser la misma, y ya está emitida: el número 00003-00000042, .*CAE/,
    );
    expect(messageOf(held)).not.toContain('Después de cargarlo');
    expect(arca().count(EMISSIONS[sale.servicio])).toBe(before);
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('las dos cortadas y ninguna en ARCA: sale una y la otra queda retenida, en cualquier orden', async () => {
    const pendings = [await unconfirmed(sale), await unconfirmed(sale, {}, NEXT + 1)];

    nextDay();

    expect((await retry(pendings.toReversed())).results.map(outcomeOf).toSorted()).toEqual([
      'emitido',
      'sin-emitir: dudoso',
    ]);
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('la que se espera no se confirma: la otra sigue pendiente y dice cuál es', async () => {
    const cut = await unconfirmed(sale);

    advance(1000);

    const left = await unsent(sale);

    nextDay();

    const { confirmed, results } = await retry([cut, left], { confirm: async () => false });

    expect(confirmed.map((items) => items.map(({ pending }) => pending.id))).toEqual([[cut.id]]);
    expect(results.map(outcomeOf)).toEqual(['sin-emitir: cancelado', 'sin-emitir: otro-sin-confirmar']);
    expect(results[1]).toMatchObject({ waitsFor: { id: cut.id } });
    expect(authorizedNumbers()).toEqual([]);
  });
});

it('otro programa toma su número y mientras tanto sale una igual: con un número nuevo no se manda', async () => {
  const sale = saleOf('fc');
  const pending = await unconfirmed(sale);

  expire();

  const first = arca().count(EMISSIONS.wsfe) + 1;

  arca().respond((operation, call) => {
    const meanwhile = async () => {
      sellElsewhere(pending.solicitud!, OTHER_SALE);
      await emitFirst(sale);
    };

    return operation === EMISSIONS.wsfe && call === first ? { demora: meanwhile() } : undefined;
  });

  expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: dudoso');
  expect(authorizedNumbers()).toEqual([NEXT + 1]);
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

    advance(1000);
    expect((await retry([first, second])).results.map(outcomeOf)).toEqual(['emitido', 'emitido']);
    expect(outcomeOf(await retryOne(third))).toBe('emitido');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1, NEXT + 2]);
  });

  it('uno sin enviar y otro cortado después, iguales, reintentados juntos: sale uno', async () => {
    const first = await unsent(sale);

    advance(1000);

    const cut = await unconfirmed(sale);

    nextDay();

    expect((await retry([first, cut])).results.map(outcomeOf)).toEqual(['sin-emitir: dudoso', 'emitido']);
    expect(authorizedNumbers()).toEqual([NEXT]);
  });
});

/** La emitida puede ser cualquiera de ellos: por cada uno decide la persona. */
describe.each(SERVICES)('$name: tres iguales sin enviar y una emitida después', (sale) => {
  const LEFT = 'sin-emitir: dudoso';

  async function threeAndOne() {
    const pendings = [await unsent(sale), await unsent(sale), await unsent(sale)];

    advance(1000);
    await emitFirst(sale);
    advance(1000);

    return pendings;
  }

  it('quedan los tres con su CAE, juntos o de a uno', async () => {
    const pendings = await threeAndOne();

    expect(outcomeOf(await retryOne(pendings[2]!))).toBe(LEFT);
    expect((await retry(pendings)).results.map(outcomeOf)).toEqual([LEFT, LEFT, LEFT]);
    expect(await Promise.all(pendings.map(({ id }) => hallazgoOf(id)))).toEqual(
      Array.from({ length: 3 }, () => ledger().authorizations[0]?.cae),
    );
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('uno era esa y los otros dos, otras ventas: descartado el primero, salen los otros', async () => {
    const [first, ...others] = await threeAndOne();

    await queue().record((await retryOne(first!)).pending, { hecho: 'descartado' });

    for (const other of others) {
      expect(outcomeOf(await retryOtherSale((await retryOne(other)).pending, retryOptions()))).toBe('emitido');
    }

    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1, NEXT + 2]);
  });
});

/** "Es otra venta" se contesta mirando una emitida. */
describe.each(SERVICES)('$name: contestó que es otra venta y después aparece una más', (sale) => {
  /** Uno retenido por una que es otra venta de verdad. */
  async function heldByOther() {
    const pending = await unsent(sale);

    advance(1000);
    await emitFirst(sale);
    advance(1000);

    return (await retryOne(pending)).pending;
  }
  const caeOf = (position: number) => ledger().authorizations[position]?.cae;

  it('la cargó de nuevo y salió: al emitirlo como otra venta no sale, y se pregunta por la segunda', async () => {
    const held = await heldByOther();

    await emitFirst(sale);
    advance(1000);

    const again = await retryOtherSale(held, retryOptions());

    expect(outcomeOf(again)).toBe('sin-emitir: dudoso');
    expect(again.pending.hallazgo?.cae).toBe(caeOf(1));
    expect(outcomeOf(await retryOne(held))).toBe('sin-emitir: dudoso');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);

    // También es otra: ninguna de las dos se le vuelve a preguntar.
    expect(outcomeOf(await retryOtherSale(again.pending, retryOptions()))).toBe('emitido');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1, NEXT + 2]);
  });

  it('ARCA se cortó antes de mandarlo, y la cargó de nuevo y salió: tampoco sale', async () => {
    const held = await heldByOther();
    const confirm = async () => {
      arca().respond(() => ({ corta: () => undefined }));

      return true;
    };

    expect(outcomeOf(await retryOtherSale(held, retryOptions({ confirm })))).toBe('sin-emitir: arca-no-contesta');
    arca().respond(() => undefined);
    expect(stateOf(held)).toEqual(['sin-enviar', null]);
    advance(1000);
    await emitFirst(sale);
    advance(1000);

    const again = await retryOne(held);

    expect(outcomeOf(again)).toBe('sin-emitir: dudoso');
    expect(again.pending.hallazgo?.cae).toBe(caeOf(1));
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });

  it('la segunda quedó en duda: la espera sin mandarlo, y no olvida la respuesta', async () => {
    const held = await heldByOther();
    const cut = await unconfirmed(sale, {}, NEXT + 1);

    await deliver(cut);
    advance(1000);

    const waiting = await retryOtherSale(held, retryOptions());

    expect(outcomeOf(waiting)).toBe('sin-emitir: otro-sin-confirmar');
    expect(waiting).toMatchObject({ waitsFor: { id: cut.id } });
    expire();
    expect(outcomeOf(await retryOne(cut))).toBe('ya-emitido');

    const again = await retryOne(held);

    expect(outcomeOf(again)).toBe('sin-emitir: dudoso');
    expect(again.pending.hallazgo?.cae).toBe(caeOf(1));
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });
});

describe.each(SERVICES)(
  '$name: las dos se dejaron pendientes, y la primera ya se había mandado al cargar la otra',
  (sale) => {
    /** Se manda y se corta, y tampoco se puede consultar. */
    async function sendAndCut(pending: Awaited<ReturnType<typeof unsent>>, arrives: boolean) {
      const emission = EMISSIONS[sale.servicio];
      const first = arca().count(emission) + 1;

      expire();
      arca().respond((operation) => {
        if (operation === emission) {
          return { corta: (voucher) => (arrives ? voucher : undefined) };
        }

        return operation === LOOKS[sale.servicio] && arca().count(emission) >= first
          ? { corta: () => undefined }
          : undefined;
      });
      expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: sin-confirmar');
      arca().respond(() => undefined);
      advance(1000);
    }

    it('llegó: guarda esa y pregunta por la segunda', async () => {
      const first = await unsent(sale);

      await sendAndCut(first, true);

      const second = await unsent(sale);

      expire();
      expect((await retry([first, second])).results.map(outcomeOf)).toEqual(['ya-emitido', 'sin-emitir: dudoso']);
      expect(authorizedNumbers()).toEqual([NEXT]);
    });

    it('no llegó, y la que llegó se mandó después de cargar la otra: también', async () => {
      const first = await unsent(sale);

      await sendAndCut(first, false);

      const second = await unsent(sale);

      await sendAndCut(first, true);
      expire();
      expect((await retry([first, second])).results.map(outcomeOf)).toEqual(['ya-emitido', 'sin-emitir: dudoso']);
      expect(authorizedNumbers()).toEqual([NEXT]);
    });
  },
);

/** La repetida a mano también se cortó: puede haber salido. */
describe.each(SERVICES)('$name: la que se cargó de nuevo quedó en duda', (sale) => {
  const BLOCKED = 'sin-emitir: otro-sin-confirmar';

  it.each(['sin-confirmar', 'enviando'])('%s: no se manda hasta resolver esa, y dice cuál es', async (state) => {
    const first = await unsent(sale);

    advance(1000);

    const repeated = await unconfirmed(sale);

    if (state === 'enviando') {
      await queue().record(repeated, { hecho: 'numero-libre' });
      await queue().take(repeated, repeated.solicitud!);
    }

    await deliver(repeated);

    const result = await retryOne(first);

    expect(outcomeOf(result)).toBe(BLOCKED);
    expect(result).toMatchObject({ waitsFor: { id: repeated.id } });
    expect(
      serializeRetry([{ kind: 'reintentado', result }], 'testing', []).resultados[0]?.mensaje,
      'cuál hay que resolver, o que se está enviando',
    ).toContain(state === 'enviando' ? 'se está enviando' : `reintentar ${repeated.id.slice(0, 8)}`);
    expect(stateOf(first)).toEqual(['sin-enviar', null]);
    expect(authorizedNumbers()).toEqual([NEXT]);

    // Resuelta esa, queda para la persona.
    expire();
    expect(outcomeOf(await retryOne(repeated))).toBe('ya-emitido');
    expect(outcomeOf(await retryOne(first))).toBe('sin-emitir: dudoso');
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('retiene a todos los iguales', async () => {
    const pendings = [await unsent(sale), await unsent(sale)];

    advance(1000);
    await deliver(await unconfirmed(sale));

    expect((await retry(pendings)).results.map(outcomeOf)).toEqual([BLOCKED, BLOCKED]);
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('juntas, si ARCA no contesta por esa: tampoco se manda la otra, aunque tenga un número anterior', async () => {
    const first = await unconfirmed(sale);

    advance(1000);

    const repeated = await unconfirmed(sale, {}, NEXT + 1);
    let looks = 0;

    nextDay();
    arca().respond((operation) => {
      looks += operation === LOOKS[sale.servicio] ? 1 : 0;

      // Las dos primeras son de la primera, que está libre; las de después, para la fecha del último.
      return operation === LOOKS[sale.servicio] && looks === 3 ? { corta: () => undefined } : undefined;
    });

    expect((await retry([first, repeated])).results.map(outcomeOf)).toEqual([BLOCKED, 'sin-emitir: arca-no-contesta']);
    expect(authorizedNumbers()).toEqual([]);
  });
});

it('uno emitido de su mismo lote es otra venta: el que faltaba sale', async () => {
  const sale = saleOf('fc');
  const store = queue();
  const model = await unconfirmed(sale);
  const { atajo, entrada, fecha, moneda, puntoVenta, solicitud, tipo, totalCentavos } = model;

  await store.record(model, { hecho: 'numero-libre' });
  await store.record(model, { hecho: 'descartado' });

  const common = { atajo, entrada, fecha, moneda, puntoVenta, servicio: 'wsfe', tipo, totalCentavos };
  const inBatch = (orden: number, rest: object) =>
    store.create({ ...common, ...rest, lote: { id: 'lote-1', orden } } as NewPending);
  const left = await inBatch(1, { origen: 'cola' });

  advance(1000);

  const issued = await inBatch(2, { origen: 'emision', solicitud });

  await store.record(issued, { cae: '75000000000009', fuente: 'respuesta', hecho: 'emitido', numero: NEXT });

  expect(outcomeOf(await retryOne(left))).toBe('emitido');
});
