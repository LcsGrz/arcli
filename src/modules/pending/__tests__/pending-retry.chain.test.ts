import { describe, expect, it } from 'vitest';

import { retryOtherSale } from '../pending-other-sale';
import type { PendingEvent, StoredPending } from '../pending-store';

import {
  advance,
  authorizedNumbers,
  deliver,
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
  SERVICES,
  unconfirmed,
  unsent,
  useRetries,
} from './pending-retry.fixture';

/**
 * Una misma venta cargada tres veces: P quedó pendiente, V0 se cargó a mano y terminó de cualquier manera, y V se cargó
 * otra vez y se emitió. Reintentar no puede mandar ninguna sin preguntar, estén como estén, con ids y sin ids, en una
 * corrida o en varias: se recorren todas y se cuenta lo que autorizó ARCA.
 */
useRetries();

const record = async ({ id }: StoredPending, ...events: readonly PendingEvent[]) => {
  for (const event of events) {
    const now = (await queue().find(id))!;

    expect((await queue().record(now, event)).kind, event.hecho).toBe('done');
  }
};
const ELSEWHERE = { cae: '76000000000099', totalCentavos: 9_999_900 };
const REJECTION = { error: { codigo: '10016', texto: 'Rechazado' }, hecho: 'rechazado' } as const;

/** La vuelve a tomar, como un reintento. */
async function take(pending: StoredPending): Promise<void> {
  await record(pending, { hecho: 'numero-libre' });
  expect((await queue().take(pending, pending.solicitud!)).kind).toBe('done');
}

/** Un número lejos del que va a pedir V, que sigue libre. */
const APART = NEXT + 1;

/** Cómo puede estar V0. */
const STATES: ReadonlyArray<readonly [string, (sale: Sale) => Promise<StoredPending>]> = [
  ['sin confirmar, y V tomó su número', (sale) => unconfirmed(sale)],
  ['sin confirmar, con su número libre', (sale) => unconfirmed(sale, {}, APART)],
  [
    'sin confirmar, y llegó',
    async (sale) => {
      const pending = await unconfirmed(sale);

      await deliver(pending);

      return pending;
    },
  ],
  [
    'enviando',
    async (sale) => {
      const pending = await unconfirmed(sale, {}, APART);

      await take(pending);

      return pending;
    },
  ],
  [
    'sin enviar, porque perdió su número',
    async (sale) => {
      const pending = await unconfirmed(sale, {}, APART);

      await record(pending, { hallazgo: ELSEWHERE, hecho: 'numero-de-otro' });

      return pending;
    },
  ],
  [
    'dudosa por su número',
    async (sale) => {
      const pending = await unconfirmed(sale, {}, APART);

      await record(pending, { hallazgo: ELSEWHERE, hecho: 'dudoso' });

      return pending;
    },
  ],
  [
    'rechazada al reintentarla',
    async (sale) => {
      const pending = await unconfirmed(sale, {}, APART);

      await take(pending);
      await record(pending, REJECTION);

      return pending;
    },
  ],
  [
    'descartada',
    async (sale) => {
      const pending = await unconfirmed(sale, {}, APART);

      await record(pending, { hecho: 'numero-libre' }, { hecho: 'descartado' });

      return pending;
    },
  ],
  [
    'ya contestada como otra venta',
    async (sale) => {
      const pending = await unconfirmed(sale, {}, APART);

      await record(pending, { hallazgo: ELSEWHERE, hecho: 'dudoso' }, { hecho: 'es-otra-venta' });

      return pending;
    },
  ],
  [
    'emitida',
    async (sale) => {
      const pending = await unconfirmed(sale);

      await deliver(pending);

      const [{ cae } = { cae: '' }] = ledger().authorizations;

      await record(pending, { cae, fuente: 'consulta', hecho: 'emitido', numero: NEXT });

      return pending;
    },
  ],
];

/** P: nunca se mandó, o se mandó y otro comprobante ocupó su número. */
const LEFT: ReadonlyArray<readonly [string, (sale: Sale) => Promise<StoredPending>]> = [
  ['nunca se mandó', unsent],
  [
    'perdió su número',
    async (sale) => {
      const pending = await unconfirmed(sale, {}, APART);

      await record(pending, { hallazgo: { ...ELSEWHERE, cae: '76000000000098' }, hecho: 'numero-de-otro' });

      return pending;
    },
  ],
];

type Asked = 'p' | 'sin ids' | 'v0';

/** Cada paso, una corrida de `reintentar`. */
const RUNS: ReadonlyArray<ReadonlyArray<readonly Asked[]>> = [
  [['sin ids'], ['sin ids']],
  [['p'], ['v0'], ['p']],
  [['v0'], ['p'], ['v0']],
  [['p', 'v0'], ['sin ids']],
  [
    ['v0', 'p'],
    ['p', 'v0'],
  ],
];
const nameOf = (runs: (typeof RUNS)[number]) => runs.map((asked) => asked.join(' y ')).join(', después ');

async function run(asked: readonly Asked[], p: StoredPending, v0: StoredPending): Promise<void> {
  const byName = { p: [p], v0: [v0] };
  const pendings =
    asked[0] === 'sin ids'
      ? (await queue().list()).filter(({ estado }) => estado !== 'a-revisar')
      : asked.flatMap((name) => (name === 'sin ids' ? [] : byName[name]));

  await retry(pendings);
}

/** Emite V aunque ARCLI haya frenado por V0: se contestó que era otra. */
const emitThird = (sale: Sale, v0?: StoredPending) => emitFirst(sale, { seenSales: v0 ? [v0.id] : [] });

const [FC, FE] = SERVICES;
const CASES = [
  ...LEFT.flatMap(([left, makeP]) =>
    STATES.flatMap(([state, makeV0]) => RUNS.map((runs) => ({ left, makeP, makeV0, runs, sale: FC, state }))),
  ),
  ...STATES.flatMap(([state, makeV0]) =>
    RUNS.slice(0, 3).map((runs) => ({ left: LEFT[0]![0], makeP: LEFT[0]![1], makeV0, runs, sale: FE, state })),
  ),
].map((one) => ({ ...one, name: `${one.sale.name}: P ${one.left}; V0 ${one.state}; ${nameOf(one.runs)}` }));

describe('P, V0 y V emitida', () => {
  it.each(CASES)('$name', async ({ makeP, makeV0, runs, sale }) => {
    const p = await makeP(sale);

    advance(1000);

    const v0 = await makeV0(sale);

    advance(1000);
    expect(await emitThird(sale, v0)).not.toHaveProperty('error');
    advance(1000);

    const before = authorizedNumbers();

    for (const asked of runs) {
      await run(asked, p, v0);
      expect(authorizedNumbers(), `después de ${asked.join(' y ')}`).toEqual(before);
    }

    expect(rowOf(p.id).estado).not.toBe('emitido');
  });

  it.each(STATES.slice(1).filter(([state]) => state !== 'emitida' && !state.includes('llegó')))(
    'fc: V0 se cargó después de V y quedó %s: P tampoco sale',
    async (_state, makeV0) => {
      const p = await unsent(FC);

      advance(1000);
      await emitThird(FC);
      advance(1000);

      const v0 = await makeV0(FC);

      advance(1000);

      for (const asked of [['p'], ['sin ids'], ['v0'], ['p']] as const) {
        await run(asked, p, v0);
        expect(rowOf(p.id).estado).toBe('a-revisar');
      }
    },
  );

  it.each(
    SERVICES.flatMap((sale) => [
      { ends: 'descartada', name: sale.name, sale },
      { ends: 'emitida como otra venta', name: sale.name, sale },
    ]),
  )('$name: V retuvo a V0, y V0 quedó $ends en otra corrida: P no sale', async ({ ends, sale }) => {
    const p = await unsent(sale);

    advance(1000);

    const v0 = await unconfirmed(sale);

    advance(1000);
    await emitThird(sale, v0);
    advance(1000);

    const held = await retryOne(v0);

    expect(outcomeOf(held)).toBe('sin-emitir: dudoso');

    if (ends === 'descartada') {
      await record(v0, { hecho: 'descartado' });
    } else {
      expect(outcomeOf(await retryOtherSale(held.pending, retryOptions()))).toBe('emitido');
    }

    const before = authorizedNumbers();

    expect(before).toHaveLength(ends === 'descartada' ? 1 : 2);

    for (const asked of [['sin ids'], ['p']] as const) {
      await run(asked, p, v0);
      expect(authorizedNumbers()).toEqual(before);
      expect(rowOf(p.id).estado).toBe('a-revisar');
    }
  });

  it.each(LEFT)('sin ninguna emitida, juntas sale una y la otra queda retenida: P %s', async (_left, makeP) => {
    const p = await makeP(FC);

    advance(1000);

    const v0 = await unconfirmed(FC);
    const { confirmed, results } = await retry([p, v0]);

    expect(results.map(outcomeOf)).toEqual(['sin-emitir: dudoso', 'emitido']);
    expect(
      confirmed.map((items) => items.map(({ pending }) => pending.id)),
      'solo se confirma la que sale',
    ).toEqual([[v0.id]]);
    expect(authorizedNumbers()).toHaveLength(1);
  });
});

/** La igual que se cargó después está en duda por su propio número: puede ser la que salió. */
describe.each(SERVICES)('$name: V0 dudosa por su número y ninguna emitida', (sale) => {
  it('P espera a que se resuelva, y descartada sale', async () => {
    const p = await unsent(sale);

    advance(1000);

    const v0 = await unconfirmed(sale);

    await record(v0, { hallazgo: ELSEWHERE, hecho: 'dudoso' });

    const result = await retryOne(p);

    expect(outcomeOf(result)).toBe('sin-emitir: otro-sin-confirmar');
    expect(result).toMatchObject({ waitsFor: { id: v0.id } });
    expect(authorizedNumbers()).toEqual([]);

    await record(v0, { hecho: 'descartado' });
    expect(outcomeOf(await retryOne(p))).toBe('emitido');
  });
});

it('de tres cargas de la misma venta, dos en duda: cada una espera a la que sigue', async () => {
  const sale = saleOf('fc');
  const p = await unsent(sale);

  advance(1000);

  const v0 = await unconfirmed(sale, {}, APART);

  await record(v0, { hallazgo: ELSEWHERE, hecho: 'numero-de-otro' });
  advance(1000);

  const v = await unconfirmed(sale);

  await deliver(v);

  for (const pendings of [[v0, p], [p, v0], [p]]) {
    expect(new Set((await retry(pendings)).results.map(outcomeOf))).toEqual(
      new Set(['sin-emitir: otro-sin-confirmar']),
    );
  }

  expect(authorizedNumbers()).toEqual([NEXT]);
});

/** Lo que hace el asistente al abrir: solo consulta. */
describe.each(SERVICES)('$name: solo verificando', (sale) => {
  it('uno retenido no se consulta, no sale y sigue para que lo decida la persona', async () => {
    const p = await unsent(sale);

    advance(1000);
    await emitThird(sale);
    advance(1000);
    expect(outcomeOf(await retryOne(p))).toBe('sin-emitir: dudoso');

    const [held, before] = [rowOf(p.id), authorizedNumbers()];
    const result = await retryOne(p, { verifyOnly: true });

    expect(outcomeOf(result)).toBe('sin-emitir: dudoso');
    expect(result).not.toHaveProperty('close');
    expect(rowOf(p.id)).toEqual(held);
    expect(authorizedNumbers()).toEqual(before);
  });

  it.each([
    ['sin enviar', unsent],
    ['sin confirmar, con su número libre', (one: Sale) => unconfirmed(one, {}, APART)],
  ])('uno %s que ya se cargó de nuevo no sale ni se cierra, y al emitirlo queda retenido', async (_state, makeP) => {
    const p = await makeP(sale);

    advance(1000);
    await emitThird(sale, p);
    advance(1000);

    const { estado } = rowOf(p.id);
    const before = authorizedNumbers();

    expect(outcomeOf(await retryOne(p, { verifyOnly: true }))).toBe('sin-emitir: cancelado');
    expect(rowOf(p.id).estado).toBe(estado);
    expect(outcomeOf(await retryOne(p))).toBe('sin-emitir: dudoso');
    expect(authorizedNumbers()).toEqual(before);
  });

  it('si la que se cargó después resultó emitida y todavía no se dijo, el viejo la espera; dicha, queda retenido', async () => {
    const p = await unsent(sale);

    advance(1000);

    const later = await unconfirmed(sale);

    await deliver(later);
    advance(1000);

    const verified = await retryOne(later, { verifyOnly: true });

    expect(outcomeOf(verified)).toBe('ya-emitido');
    expect(outcomeOf(await retryOne(p))).toBe('sin-emitir: otro-sin-confirmar');

    if (verified.kind === 'ya-emitido') {
      await verified.close?.();
    }

    expect(rowOf(later.id).estado).toBe('emitido');
    expect(outcomeOf(await retryOne(p))).toBe('sin-emitir: dudoso');
    expect(authorizedNumbers()).toEqual([NEXT]);
  });
});

/** La primera se mandó y se cortó, y con ARCA caída la misma venta se dejó pendiente o se mandó otra vez. */
describe.each(SERVICES)('$name: la que se cargó antes estaba en duda', (sale) => {
  describe.each([
    ['se dejó pendiente', unsent],
    ['también se cortó', (one: Sale) => unconfirmed(one, {}, APART)],
  ])('la nueva %s', (_name, load) => {
    async function cutAndLoaded() {
      const v0 = await unconfirmed(sale);

      await deliver(v0);
      advance(1000);

      const p = await load(sale);

      nextDay();

      return { p, v0 };
    }

    it('juntas: la vieja ya estaba emitida y la nueva no sale', async () => {
      const { p, v0 } = await cutAndLoaded();

      expect((await retry([v0, p])).results.map(outcomeOf)).toEqual(['ya-emitido', 'sin-emitir: dudoso']);
      expect(authorizedNumbers()).toEqual([NEXT]);
    });

    it('en dos corridas: tampoco, y sale si la persona dice que es otra venta', async () => {
      const { p, v0 } = await cutAndLoaded();

      expect(outcomeOf(await retryOne(v0))).toBe('ya-emitido');

      const held = await retryOne(p);

      expect(outcomeOf(held)).toBe('sin-emitir: dudoso');
      expect(authorizedNumbers()).toEqual([NEXT]);
      expect(outcomeOf(await retryOtherSale(held.pending, retryOptions()))).toBe('emitido');
      expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
    });

    it('sola, con la vieja en duda: la espera y dice cuál es', async () => {
      const { p, v0 } = await cutAndLoaded();
      const result = await retryOne(p);

      expect(outcomeOf(result)).toBe('sin-emitir: otro-sin-confirmar');
      expect(result).toMatchObject({ waitsFor: { id: v0.id } });
      expect(authorizedNumbers()).toEqual([NEXT]);
    });
  });
});
