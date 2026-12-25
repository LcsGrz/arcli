import { describe, expect, it, vi } from 'vitest';

import { BatchEmissionError, RepeatedBatchError } from '../../emission/batch.errors';
import { RepeatedSaleError } from '../../emission/repeated-sale.errors';
import { LocalDataError } from '../../local-data/local-data-error';
import * as lookup from '../pending-lookup';
import type { PendingStore, StoredPending } from '../pending-store';

import {
  advance,
  arca,
  authorizedNumbers,
  deliver,
  emitBatchOf,
  emitFirst,
  hookedQueue,
  ledger,
  LOOKS,
  NEXT,
  OTHER_SALE,
  queue,
  rows,
  saleOf,
  savedVoucher,
  sellElsewhere,
  SERVICES,
  stateOf,
  unconfirmed,
  useRetries,
} from './pending-retry.fixture';

/**
 * El freno a una venta que ya salió, contra el ARCA falso, que numera como el de verdad: los casos que no se ven desde los
 * comandos (la cola que falla, otro ARCLI en el medio, la solicitud cortada que llega tarde). Lo que ve quien factura, en
 * repeated-sale.command.test.ts.
 */
useRetries();

/** Frenó con esa: el error y los datos dicen lo mismo. */
function expectStoppedBy(outcome: Awaited<ReturnType<typeof emitFirst>>, pending: StoredPending, cae: string): void {
  expect(outcome).toMatchObject({ repeated: [{ cae, index: 1, pending: { id: pending.id } }], results: [] });
  expect('error' in outcome && outcome.error).toBeInstanceOf(RepeatedSaleError);
}

const caeOf = (position = 0) => ledger().authorizations[position]?.cae ?? '';

describe.each(SERVICES)('$name', (sale) => {
  /** Otro ARCLI la está mandando desde hace un minuto. */
  async function inFlight(): Promise<StoredPending> {
    const pending = await unconfirmed(sale);
    const { entrada, solicitud } = pending;
    const store = queue();

    await store.record(pending, { hecho: 'numero-libre' });

    const taken = await store.take(pending, solicitud!);

    expect(taken.kind).toBe('done');
    expect(entrada).toBeDefined();
    advance(60_000);

    return (await store.find(pending.id))!;
  }

  it('la que se está mandando ahora también se mira: si ARCA la tiene, frena', async () => {
    const pending = await inFlight();

    await deliver(pending);
    expect(pending.estado).toBe('enviando');

    expectStoppedBy(await emitFirst(sale), pending, caeOf());
    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(stateOf(pending)).toEqual(['emitido', NEXT]);
  });

  it('se está mandando y ARCA no la tiene: sigue, y no se toca la del otro', async () => {
    const pending = await inFlight();

    expect(await emitFirst(sale)).not.toHaveProperty('error');
    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(await queue().find(pending.id)).toEqual(pending);
  });

  it('otro ARCLI está mandando con el mismo número: frena igual y no se toca ninguna', async () => {
    const pending = await unconfirmed(sale);
    const { atajo, entrada, puntoVenta, servicio, solicitud, tipo } = pending;

    // En el mismo instante, cuál se mira primero lo decide el id.
    advance(1000);

    const other = await queue().create({
      atajo,
      entrada,
      origen: 'emision',
      puntoVenta,
      servicio,
      solicitud,
      tipo,
    } as Parameters<PendingStore['create']>[0]);

    await deliver(pending);

    expectStoppedBy(await emitFirst(sale), pending, caeOf());
    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(stateOf(pending)).toEqual(['sin-confirmar', NEXT]);
    expect(stateOf(other)).toEqual(['enviando', NEXT]);
  });

  it('la cola no se deja escribir: frena igual, con el comprobante guardado y el aviso', async () => {
    const pending = await unconfirmed(sale);

    await deliver(pending);

    const outcome = await emitFirst(sale, {
      pending: hookedQueue({
        beforeRecord: () => {
          throw new LocalDataError('read-only', 'base falsa');
        },
      }),
    });

    expectStoppedBy(outcome, pending, caeOf());
    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(await savedVoucher(caeOf())).toMatchObject({ numero: NEXT });
    expect('error' in outcome && (outcome.error as RepeatedSaleError).suggestion).toContain(
      'quedó anotado como pendiente',
    );
    expect(stateOf(pending)).toEqual(['sin-confirmar', NEXT]);

    // La persona dijo que es otra: no la frena de nuevo, aunque siga abierta.
    expect(await emitFirst(sale, { seenSales: [pending.id] })).not.toHaveProperty('error');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });

  it('cortado mientras se consulta: no se cierra sin haberla mostrado', async () => {
    const pending = await unconfirmed(sale);
    let isStopped = false;

    await deliver(pending);
    arca().respond((operation) => {
      isStopped ||= operation === LOOKS[sale.servicio];

      return undefined;
    });

    expect(await emitFirst(sale, { shouldStop: () => isStopped })).toMatchObject({ error: { code: 'CANCELLED' } });
    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(stateOf(pending)).toEqual(['sin-confirmar', NEXT]);
  });

  it.each(['lookUp', 'findAlike'])('algo inesperado falla al mirar (%s): no tira y se emite', async (where) => {
    const pending = await unconfirmed(sale);
    const store = queue();
    const broken = {
      ...pending,
      solicitud: { ...pending.solicitud!, DocNro: undefined, ImpTotal: NaN, Imp_total: NaN },
    };

    vi.spyOn(lookup, 'lookUp').mockRejectedValue(new TypeError('inesperado'));

    const outcome = await emitFirst(sale, {
      pending: {
        ...store,
        findAlike: async (keys) => (where === 'lookUp' ? store.findAlike(keys) : [broken as StoredPending]),
      },
    });

    expect(outcome).not.toHaveProperty('error');
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('la cortada llega después de pedir el número: ARCA autoriza una sola', async () => {
    const pending = await unconfirmed(sale);

    await emitFirst(sale, {
      onSending: () => undefined,
      pending: {
        ...queue(),
        async create(created) {
          await deliver(pending);

          return queue().create(created);
        },
      },
    });

    expect(authorizedNumbers()).toEqual([NEXT]);
  });
});

it('fc: el número libre que se vio ya es de otra venta cuando se pide el nuevo: se mira de nuevo, y sale', async () => {
  const sale = saleOf('fc');
  const pending = await unconfirmed(sale);
  const store = queue();
  const outcome = await emitFirst(sale, {
    pending: {
      ...store,
      async record(ref, event) {
        const recorded = await store.record(ref, event);

        if (event.hecho === 'numero-libre') {
          sellElsewhere(pending.solicitud!, OTHER_SALE);
        }

        return recorded;
      },
    },
  });

  expect(outcome).not.toHaveProperty('error');
  expect(authorizedNumbers()).toEqual([NEXT + 1]);
});

describe('fc: ARCA no contesta la primera consulta', () => {
  const fc = saleOf('fc');

  /** `answers`: si ARCA contesta la consulta que sigue. La cortada llega recién al pedir el número. */
  async function repeatUnanswered(answers: boolean) {
    const pending = await unconfirmed(fc);
    let looks = 0;
    let isOver = false;

    arca().respond((operation) => {
      looks += operation === LOOKS.wsfe ? 1 : 0;

      return operation === LOOKS.wsfe && !isOver ? { corta: () => undefined } : undefined;
    });

    const outcome = await emitBatchOf([1000], {
      async beforeNumber() {
        await deliver(pending);
        isOver = answers;
      },
    });

    return { looks, outcome, pending };
  }

  it('con otro número por mandar se mira de nuevo: si salió, no se manda', async () => {
    const { outcome, pending } = await repeatUnanswered(true);

    expect(outcome).toMatchObject({ repeated: [{ cae: caeOf(), pending: { id: pending.id } }], results: [] });
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('una sola vez: si sigue sin contestar, se emite', async () => {
    const { looks, outcome } = await repeatUnanswered(false);

    expect(outcome).not.toHaveProperty('error');
    expect(looks).toBe(2);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });
});

describe('un lote', () => {
  const fc = saleOf('fc');

  it('la segunda llega a ARCA después de verla libre: no se manda ninguna', async () => {
    const pending = await unconfirmed(fc, { montoTotal: 2000 });
    const outcome = await emitBatchOf([1000, 2000, 3000], {
      beforeNumber: async (call) => {
        if (call === 1) {
          await deliver(pending);
        }
      },
    });

    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(outcome).toMatchObject({ repeated: [{ cae: caeOf(), index: 2 }], results: [] });
    expect('error' in outcome && outcome.error).toBeInstanceOf(RepeatedBatchError);
  });

  it('dos ya emitidas: los lugares, los números, los CAE y los que faltan, para un script', async () => {
    const first = await unconfirmed(fc);
    const third = await unconfirmed(fc, { montoTotal: 3000 }, NEXT + 1);

    await deliver(first);
    await deliver(third);

    const outcome = await emitBatchOf([1000, 2000, 3000]);

    expect('error' in outcome && outcome.error).toMatchObject({
      code: 'BATCH_EMISSION_ERROR',
      details: {
        codigoCausa: 'EMISSION_UNCERTAIN',
        fallo: 1,
        numero: NEXT,
        pendiente: first.id,
        procesados: 0,
        sinConfirmar: 1,
        sinProcesar: [2],
        total: 3,
        ventasIguales: [
          { cae: caeOf(0), indice: 1, numero: NEXT, pendiente: first.id },
          { cae: caeOf(1), indice: 3, numero: NEXT + 1, pendiente: third.id },
        ],
      },
    });
  });

  it('dos iguales, cortado mientras se consulta la segunda: ninguna se cierra sin mostrarla, y repetir frena', async () => {
    const first = await unconfirmed(fc);

    advance(1000);

    const second = await unconfirmed(fc, { montoTotal: 2000 }, NEXT + 1);
    let looks = 0;

    await deliver(first);
    arca().respond((operation) => {
      looks += operation === LOOKS.wsfe ? 1 : 0;

      return undefined;
    });

    expect(await emitBatchOf([1000, 2000], { shouldStop: () => looks > 1 })).toMatchObject({
      error: { details: { codigoCausa: 'CANCELLED' } },
      results: [],
    });
    expect([stateOf(first), stateOf(second)]).toEqual([
      ['sin-confirmar', NEXT],
      ['sin-confirmar', NEXT + 1],
    ]);

    expect(await emitBatchOf([1000, 2000])).toMatchObject({ repeated: [{ cae: caeOf(), index: 1 }], results: [] });
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it('dos iguales al pedir el número, cortado mientras se consulta la segunda: tampoco', async () => {
    const first = await unconfirmed(fc);

    advance(1000);

    const second = await unconfirmed(fc, { montoTotal: 2000 }, NEXT + 1);
    let looks: number | undefined;

    arca().respond((operation) => {
      if (looks !== undefined && operation === LOOKS.wsfe) {
        looks += 1;
      }

      return undefined;
    });

    const outcome = await emitBatchOf([1000, 2000], {
      async beforeNumber() {
        await deliver(first);
        await deliver(second);
        looks = 0;
      },
      shouldStop: () => (looks ?? 0) > 1,
    });

    expect(outcome).toMatchObject({ error: { details: { codigoCausa: 'CANCELLED' } }, results: [] });
    expect([stateOf(first), stateOf(second)]).toEqual([
      ['sin-confirmar', NEXT],
      ['sin-confirmar', NEXT + 1],
    ]);
    expect(await emitBatchOf([1000, 2000])).toMatchObject({ repeated: [{ index: 1 }, { index: 2 }], results: [] });
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });

  it('dos pendientes con el mismo número son un solo comprobante: no se le da a dos ventas del lote', async () => {
    const first = await unconfirmed(fc);

    advance(1000);
    await unconfirmed(fc);
    await deliver(first);

    expect(await emitBatchOf([1000, 1000])).toMatchObject({
      repeated: [{ index: 1, pending: { id: first.id } }],
      results: [],
    });
    expect(await emitBatchOf([1000, 1000])).not.toHaveProperty('error');
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1, NEXT + 2]);
  });

  it('con una ya mandada, se corta en la que salió y no la da por procesable', async () => {
    // La numeración del ARCA falso no deja que llegue después de mandar la primera: se simula lo que contesta.
    const pending = await unconfirmed(fc, { montoTotal: 2000 });
    const looks = vi.fn();

    arca().respond((operation) => {
      if (operation === 'FECompConsultar') {
        looks();
      }

      return undefined;
    });

    const outcome = await emitBatchOf([1000, 2000, 3000], {
      beforeNumber: (call) => {
        if (call === 2) {
          sellElsewhere(pending.solicitud!, {}, '76000000000009');
        }
      },
    });

    expect(looks.mock.calls.length).toBeGreaterThan(2);
    expect(outcome.results).toHaveLength(1);

    const error = 'error' in outcome ? outcome.error : undefined;

    expect(error).toBeInstanceOf(BatchEmissionError);
    expect(error).toMatchObject({
      details: {
        codigoCausa: 'EMISSION_UNCERTAIN',
        fallo: 2,
        procesados: 1,
        sinProcesar: [3],
        ventasIguales: [{ cae: '76000000000009', indice: 2 }],
      },
      suggestion: expect.stringContaining('El #2 ya está emitido') as string,
    });
    expect(rows().filter(({ estado }) => estado === 'emitido')).toHaveLength(2);
  });
});
