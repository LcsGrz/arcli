import { describe, expect, it, vi } from 'vitest';

import { billingAnswer, exportAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway, fakeExportGateway } from '../../../testing/arca-gateways';
import { type ObservedPendingStore, observedPendingStore } from '../../../testing/pending-stores';
import { fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { emitBilling, type EmitBillingOptions, planBillingEmission } from '../../billing/billing.emission';
import { previewBilling } from '../../billing/billing.preview';
import { billingCommandSchema } from '../../billing/billing.schemas';
import type { EmissionInterruption } from '../../billing/emission-interruption';
import { arcliConfigSchema } from '../../config/config.schemas';
import { emitExport, previewExport } from '../../export/export.emission';
import { EXPORT_VOUCHER_KIND } from '../../export/export.kinds';
import { LocalDataError } from '../../local-data/local-data-error';
import type { VoucherRecordStore } from '../../vouchers/voucher-record-store';
import type { PendingStore } from '../pending-store';

/**
 * La venta queda guardada antes de mandarla a ARCA, en las dos familias (`emitBilling` y `emitExport`), con la cola en
 * memoria. Con la base de verdad, por comando y por el asistente: pending-emission.command.test.ts,
 * pending-emission.assistant.test.ts y pending-emission.e2e.ts.
 *
 * Forma propuesta: las dos reciben la cola en `pending`, al lado de `records`. Sin ella, no se guarda nada.
 */

const START = Date.parse('2026-11-18T15:00:00.000Z');
const SECOND = 1000;

/** El reloj de la emisión y de la cola: avanza solo si el test lo mueve. */
function testClock() {
  let now = START;

  return { advance: (ms: number) => (now += ms), now: () => new Date(now) };
}

/** Lo que contesta ARCA; `corte` e `ilegible` son una emisión sin confirmar. */
type Answer = 'A' | 'corte' | 'ilegible' | 'R';

interface EmitOptions extends EmissionInterruption {
  /** Por comprobante, en orden. Por defecto, con CAE. */
  readonly answers?: readonly Answer[];
  readonly clock: ReturnType<typeof testClock>;
  /** ARCA ya recibió la solicitud y todavía no contestó. */
  readonly onReceived?: (request: object) => Promise<void> | void;
  readonly pending?: PendingStore;
  readonly records?: VoucherRecordStore;
}

const CUIT = 20111111112;
const caeOf = (numero: number) => `751234567890${String(numero).padStart(2, '0')}`;

function failIfUnconfirmed(answer: Answer): void {
  if (answer === 'corte') {
    throw new Error('socket hang up');
  }

  if (answer === 'ilegible') {
    throw new TypeError("Cannot read properties of undefined (reading 'FeDetResp')");
  }
}

interface BatchOptions extends EmitOptions {
  readonly count?: number;
  readonly getNumber?: () => Promise<number>;
  /** El lote de la cola: el `loteId` de la emisión. Sin él, uno suelto. */
  readonly loteId?: string;
  /** Los lugares, desde 1, que quedan en vista previa. */
  readonly previews?: readonly number[];
}

/** Facturas C de $ 1.000, $ 2.000, etc., desde el número 42. */
async function emitInvoices(options: BatchOptions) {
  const { answers = [], clock, count = 1, getNumber, loteId, onReceived, pending, previews = [], ...rest } = options;
  const runtime = {
    config: { emisor: {}, verificarFce: false },
    cuit: CUIT,
    environment: 'testing' as const,
    pointOfSale: 3,
  };
  const inputs = Array.from({ length: count }, (_, position) =>
    billingCommandSchema.parse({
      concept: 'servicios',
      documentType: 'consumidor-final',
      emit: !previews.includes(position + 1),
      ivaCondition: 'consumidor-final',
      shortcut: 'fc',
      totalAmount: 1000 * (position + 1),
    }),
  );
  const plan = {
    inputIndexes: inputs.map((_input, position) => position + 1),
    inputs,
    invalidItems: [],
    isBatch: loteId !== undefined,
    total: count,
  };
  const items = await previewBilling({
    clock,
    gateways: {
      billing: { getQuotation: vi.fn() },
      fce: { getObligation: vi.fn() } as never,
      fceRegistry: { getVoucherState: vi.fn() },
      history: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
      padron: { getTaxpayer: vi.fn() },
    },
    plan,
    runtime,
  });
  const steps = [...answers];
  let next = 42;
  const emission: EmitBillingOptions & { readonly pending?: PendingStore } = {
    ...rest,
    clock,
    gateway: fakeBillingGateway({
      createVoucher: async (request) => {
        const answer = steps.shift() ?? 'A';
        const numero = request.CbteDesde;

        await onReceived?.(request);
        failIfUnconfirmed(answer);
        next += answer === 'A' ? 1 : 0;

        return billingAnswer({
          cae: answer === 'A' ? caeOf(numero) : '',
          caeFchVto: answer === 'A' ? '20261130' : '',
          response: {
            FeDetResp: {
              FECAEDetResponse: [
                {
                  CbteDesde: numero,
                  CbteHasta: numero,
                  ...(answer === 'R' ? { Observaciones: { Obs: [{ Code: 10016, Msg: 'Fecha fuera de rango' }] } } : {}),
                  Resultado: answer,
                },
              ],
            },
          },
        });
      },
      getNextVoucherNumber: getNumber ?? (async () => next),
    }),
    items: planBillingEmission(items),
    loteId,
    pending,
    runtime,
    scope: plan,
  };

  return emitBilling(emission);
}

/** Una Factura E: número 42, solicitud 8. */
async function emitExportInvoice({ answers = [], clock, onReceived, ...rest }: EmitOptions) {
  const [answer = 'A'] = answers;
  const runtime = {
    config: arcliConfigSchema.parse({ cuit: String(CUIT), puntoVentaPorDefecto: 3 }),
    cuit: CUIT,
    environment: 'testing' as const,
  };
  const input = {
    amount: 1500,
    clientAddress: '123 Main St',
    clientName: 'ACME LLC',
    currencyCode: 'PES',
    destinationCountry: '212',
    emit: true,
    voucherKind: EXPORT_VOUCHER_KIND,
  };
  const gateway = fakeExportGateway({
    authorize: async (request) => {
      await onReceived?.(request);
      failIfUnconfirmed(answer);

      return exportAnswer({
        FEXAuthorizeResult: {
          FEXErr: answer === 'R' ? { ErrCode: 1535, ErrMsg: 'Fecha fuera de rango' } : { ErrCode: 0, ErrMsg: '' },
          FEXEvents: { EventCode: 0, EventMsg: '' },
          FEXResultAuth: {
            Cae: answer === 'A' ? caeOf(request.Cbte_nro) : '',
            Cbte_nro: request.Cbte_nro,
            Cbte_tipo: request.Cbte_Tipo,
            Cuit: CUIT,
            Fch_cbte: request.Fecha_cbte,
            Fch_venc_Cae: answer === 'A' ? '20261130' : '',
            Id: request.Id,
            Motivos_Obs: '',
            Punto_vta: request.Punto_vta,
            Reproceso: 'N',
            Resultado: answer,
          },
        },
      });
    },
    getLastVoucherNumber: async () => 41,
  });
  const { resolved, warnings } = await previewExport({ clock, gateway, input, runtime });

  return emitExport({ ...rest, clock, gateway, input, resolved, runtime, warnings });
}

const FAMILIES = [
  {
    emit: (options: EmitOptions) => emitInvoices(options),
    name: 'A, B y C',
    rejection: '10016',
    row: {
      atajo: 'fc',
      entrada: { concepto: 'servicios', montoTotal: 1000 },
      servicio: 'wsfe',
      tipo: 11,
      totalCentavos: 100_000,
    },
  },
  {
    emit: emitExportInvoice,
    name: 'la E',
    rejection: '1535',
    row: {
      atajo: 'fe',
      entrada: { receptorNombre: 'ACME LLC' },
      idSolicitud: 8,
      servicio: 'wsfex',
      tipo: 19,
      totalCentavos: 150_000,
    },
  },
] as const;

/** Lo que se le dice a la persona, o a quien lee el `--json`: el mensaje y la sugerencia. */
function errorText(outcome: object): string {
  const { message = '', suggestion = '' } = ('error' in outcome ? outcome.error : {}) as {
    readonly message?: string;
    readonly suggestion?: string;
  };

  return `${message} ${suggestion}`;
}

const states = async (pending: ObservedPendingStore) =>
  (await pending.rows()).map(({ estado, motivo }) => (motivo ? `${estado} (${motivo})` : estado));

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
