import { describe, expect, it, vi } from 'vitest';

import { observedPendingStore } from '../../../testing/pending-stores';
import { fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { LocalDataError } from '../../local-data/local-data-error';
import type { PendingStore } from '../pending-store';

import { caeOf, emitInvoices, errorText, FAMILIES, SECOND, states, testClock } from './pending-emission.fixture';

/**
 * La venta queda guardada antes de mandarla a ARCA, en las dos familias (`emitBilling` y `emitExport`), con la cola en
 * memoria. Con la base de verdad, por comando y por el asistente: pending-emission.command.test.ts,
 * pending-emission.assistant.test.ts y pending-emission.e2e.ts.
 *
 * Forma propuesta: las dos reciben la cola en `pending`, al lado de `records`. Sin ella, no se guarda nada.
 */

describe.each(FAMILIES)('guardar antes de mandar: $name', ({ emit, rejection, row }) => {
  it('cuando ARCA recibe la solicitud, la fila ya está: enviando, con su número, lo que se manda y lo cargado', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock);
    let received: object | undefined;
    let atSending: unknown;

    await emit({
      clock,
      onReceived: async (request) => {
        received = structuredClone(request);
        atSending = await pending.rows();
      },
      pending,
    });

    expect(atSending).toMatchObject([
      { ...row, estado: 'enviando', intento: 1, numero: 42, origen: 'emision', puntoVenta: 3, solicitud: received },
    ]);
  });

  it('con CAE: primero se guarda el comprobante y después se cierra, con el CAE de la respuesta', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock);
    let whileSaving: unknown;
    const records = fakeVoucherRecordStore(async () => {
      whileSaving = await states(pending);

      return { kind: 'saved' };
    });

    await emit({ clock, pending, records });

    // Si el proceso muere acá, queda abierta: al volver se consulta su número.
    expect(whileSaving).toEqual(['enviando']);
    expect(await pending.rows()).toMatchObject([{ cae: caeOf(42), estado: 'emitido', numero: 42 }]);
  });

  it('un rechazo de ARCA la descarta, con el código', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock);

    await emit({ answers: ['R'], clock, pending });

    const [saved] = await pending.rows();

    expect(await states(pending)).toEqual(['descartado (rechazado)']);
    expect(JSON.stringify(saved?.error)).toContain(rejection);
  });

  it.each(['corte', 'ilegible'] as const)(
    'sin una respuesta que se entienda (%s): ya está sin confirmar cuando vuelve el error, con el motivo',
    async (answer) => {
      const clock = testClock();
      const pending = observedPendingStore(clock);
      const outcome = await emit({ answers: [answer], clock, pending });

      expect(outcome).toMatchObject({ error: { code: 'EMISSION_UNCERTAIN' } });
      expect(await pending.rows()).toMatchObject([
        { error: { texto: expect.any(String) }, estado: 'sin-confirmar', numero: 42 },
      ]);
    },
  );

  it('Ctrl+C con la fila guardada y sin mandar: no se manda y no queda pendiente', async () => {
    const clock = testClock();
    let stopped = false;
    const pending = observedPendingStore(clock, { afterCreate: () => (stopped = true) });
    const onReceived = vi.fn();
    const outcome = await emit({ clock, onReceived, pending, shouldStop: () => stopped });

    expect(await states(pending)).toEqual(['descartado (cortado)']);
    expect(onReceived).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ error: { code: 'CANCELLED' }, results: [] });
  });

  it('si se deja de esperar a ARCA (el segundo Ctrl+C), queda sin confirmar', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock);
    let abandon: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });
    const outcome = await emit({
      abandoned,
      clock,
      onReceived: () => {
        abandon();

        // ARCA no contesta nunca.
        return new Promise<void>(() => undefined);
      },
      pending,
    });

    expect(outcome).toMatchObject({ error: { code: 'EMISSION_UNCERTAIN' } });
    expect(await states(pending)).toEqual(['sin-confirmar']);
  });

  it('si no se puede guardar, se manda igual y una sola vez', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock, {
      beforeCreate: () => {
        throw new LocalDataError('disk-full', 'base falsa: disk-full');
      },
    });
    const onReceived = vi.fn();
    const outcome = await emit({ clock, onReceived, pending });

    expect(pending.calls).toEqual(['create']);
    expect(onReceived).toHaveBeenCalledOnce();
    expect(outcome).not.toHaveProperty('error');
    expect(outcome.results).toMatchObject([{ response: { cae: caeOf(42) } }]);
  });

  it('si no se pudo guardar y además queda sin confirmar, se guarda en otro intento, antes del error', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock, {
      beforeCreate: (attempt) => {
        if (attempt === 1) {
          throw new LocalDataError('locked', 'base falsa: locked');
        }
      },
    });
    const outcome = await emit({ answers: ['corte'], clock, pending });

    expect(outcome).toMatchObject({ error: { code: 'EMISSION_UNCERTAIN' } });
    expect(await pending.rows()).toMatchObject([{ ...row, estado: 'sin-confirmar', numero: 42 }]);
  });

  it('si pasó más de 1 minuto desde que se guardó, no se manda y se dice que se puede repetir', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock, { afterCreate: () => clock.advance(60 * SECOND + 1) });
    const onReceived = vi.fn();
    const outcome = await emit({ clock, onReceived, pending });

    expect(await states(pending)).toEqual(['descartado (cortado)']);
    expect(onReceived).not.toHaveBeenCalled();
    expect(outcome.results).toEqual([]);
    expect(outcome).not.toMatchObject({ error: { code: 'EMISSION_UNCERTAIN' } });
    expect(errorText(outcome)).toMatch(/no se (envió|mandó) nada/i);
    expect(errorText(outcome)).toMatch(/repet|reintent/i);
  });

  it('con CAE y sin poder guardar el comprobante: se cierra igual, con su CAE', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock);
    const records = fakeVoucherRecordStore(() => {
      throw new LocalDataError('disk-full', 'base falsa: disk-full');
    });
    const outcome = await emit({ clock, pending, records });

    expect(await pending.rows()).toMatchObject([{ cae: caeOf(42), estado: 'emitido' }]);
    expect(outcome).not.toHaveProperty('error');
    expect(outcome.results).toMatchObject([{ localRecord: { kind: 'failed', reason: 'disk-full' } }]);
    expect(outcome.results[0]).not.toHaveProperty('pendingRecord');
  });

  it('si se deja de esperar mientras se guarda, no se manda y no queda pendiente', async () => {
    const clock = testClock();
    let abandon: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });
    const pending = observedPendingStore(clock, { afterCreate: () => abandon() });
    const slow: PendingStore = {
      ...pending,
      create: async (input) => {
        const created = await pending.create(input);

        await new Promise((resolve) => setTimeout(resolve, 5));

        return created;
      },
    };
    const onReceived = vi.fn();
    const outcome = await emit({ abandoned, clock, onReceived, pending: slow });

    expect(outcome).toMatchObject({ error: { code: 'CANCELLED' }, results: [] });
    await vi.waitFor(async () => expect(await states(pending)).toEqual(['descartado (cortado)']));
    expect(onReceived).not.toHaveBeenCalled();
  });

  it('con 1 minuto justo, se manda', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock, { afterCreate: () => clock.advance(60 * SECOND) });
    const outcome = await emit({ clock, pending });

    expect(await states(pending)).toEqual(['emitido']);
    expect(outcome).not.toHaveProperty('error');
  });

  it('si falla el cierre después del CAE, el resultado es el mismo', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock, {
      beforeRecord: () => {
        throw new LocalDataError('disk-full', 'base falsa: disk-full');
      },
    });
    const outcome = await emit({ clock, pending });

    expect(pending.calls).toContain('record emitido');
    expect(outcome).not.toHaveProperty('error');
    expect(outcome.results).toMatchObject([{ response: { cae: caeOf(42) } }]);
  });

  it('si ese CAE ya es de otro pendiente, el resultado es el mismo y esta queda para que la revise la persona', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock);

    await emit({ clock, pending });

    // El mismo número y el mismo CAE otra vez.
    const outcome = await emit({ clock, pending });

    expect(await states(pending)).toEqual(['emitido', 'a-revisar (dudoso)']);
    expect(outcome).not.toHaveProperty('error');
    expect(outcome.results).toMatchObject([{ response: { cae: caeOf(42) } }]);
  });
});

describe('guardar antes de mandar: un lote', () => {
  it('cada uno recién cuando se manda, con el mismo lote y su lugar', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock);
    const atSending: string[][] = [];

    await emitInvoices({
      answers: ['A', 'R', 'A'],
      clock,
      count: 3,
      loteId: 'lote-1',
      onReceived: async () => void atSending.push(await states(pending)),
      pending,
    });

    expect(atSending).toEqual([
      ['enviando'],
      ['emitido', 'enviando'],
      ['emitido', 'descartado (rechazado)', 'enviando'],
    ]);
    expect((await pending.rows()).map(({ lote }) => lote)).toEqual([1, 2, 3].map((orden) => ({ id: 'lote-1', orden })));
  });

  it('los que faltan cuando se corta no tienen fila', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock);

    await emitInvoices({ answers: ['A', 'corte'], clock, count: 4, loteId: 'lote-1', pending });

    expect(await states(pending)).toEqual(['emitido', 'sin-confirmar']);
  });

  it('uno en vista previa no tiene fila, y el lugar de los demás es el del archivo', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock);

    await emitInvoices({ clock, count: 3, loteId: 'lote-1', pending, previews: [2] });

    expect((await pending.rows()).map(({ lote }) => lote?.orden)).toEqual([1, 3]);
  });

  it('con la base tomada se intenta una sola vez en la corrida, y otra por el que queda sin confirmar', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock, {
      beforeCreate: (attempt) => {
        if (attempt === 1) {
          throw new LocalDataError('locked', 'base falsa: locked');
        }
      },
    });
    const outcome = await emitInvoices({ answers: ['A', 'A', 'corte'], clock, count: 4, loteId: 'lote-1', pending });

    // El 2.º no lo intenta; el 3.º, recién cuando ARCA no contesta.
    expect(pending.calls).toEqual(['create', 'create', 'record sin-respuesta']);
    expect(await pending.rows()).toMatchObject([
      { estado: 'sin-confirmar', lote: { id: 'lote-1', orden: 3 }, numero: 44 },
    ]);
    expect(outcome.results.map(({ pendingRecord }) => pendingRecord)).toEqual([
      { before: 'locked' },
      { before: 'locked' },
    ]);
  });

  it('una falla de un solo comprobante no deja sin guardar a los que siguen', async () => {
    const clock = testClock();
    const pending = observedPendingStore(clock, {
      beforeCreate: (attempt) => {
        if (attempt === 1) {
          throw new Error('inesperado');
        }
      },
    });
    const outcome = await emitInvoices({ clock, count: 2, loteId: 'lote-1', pending });

    expect(await states(pending)).toEqual(['emitido']);
    expect(outcome.results.map(({ pendingRecord }) => pendingRecord)).toEqual([{ before: 'unexpected' }, undefined]);
  });

  it('si uno pasó el minuto, el lote se corta sin nada sin confirmar y ese figura sin procesar', async () => {
    const clock = testClock();
    let created = 0;
    const pending = observedPendingStore(clock, {
      afterCreate: () => {
        created += 1;

        if (created === 2) {
          clock.advance(61 * SECOND);
        }
      },
    });
    const outcome = await emitInvoices({ clock, count: 3, loteId: 'lote-1', pending });

    expect(outcome).toMatchObject({ error: { details: { procesados: 1, sinProcesar: [2, 3] } } });
    expect(outcome).not.toHaveProperty('error.details.sinConfirmar');
    expect(await states(pending)).toEqual(['emitido', 'descartado (cortado)']);
  });
});

// Ya pasa: fija que la fila no se cree antes de tener el número.
it('si falla el pedido del número, no se guarda nada', async () => {
  const clock = testClock();
  const pending = observedPendingStore(clock);
  const outcome = await emitInvoices({ clock, getNumber: () => Promise.reject(new Error('LoginFault')), pending });

  expect(outcome).toMatchObject({ error: { message: 'LoginFault' } });
  expect(pending.calls).toEqual([]);
});
