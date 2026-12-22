import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { observedPendingStore } from '../../../testing/pending-stores';
import { fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { EmissionUncertainError } from '../../billing/billing.errors';
import { LocalDataError } from '../../local-data/local-data-error';

import type { Look, LookedVoucher } from './number-lookup.fixture';
import { caeOf, emitInvoices, type EmitOptions, FAMILIES, SECOND, START, states } from './pending-emission.fixture';

/**
 * Se mandó y ARCA no contestó claro: ARCLI consulta el número antes de decir nada. En las dos familias, con la cola en
 * memoria. Por comando, por el asistente y con el proceso de verdad: pending-emission.command.test.ts,
 * pending-emission.assistant.test.ts y pending-emission.e2e.ts.
 *
 * Lo que suponen: `emitBilling` y `emitExport` reciben en `history` con qué consultar un número (el `getVoucher` de cada
 * servicio); sin él, no se verifica. Las esperas son el `setTimeout` global, que acá es simulado, como en
 * `trackDeadlines`: con el de `node:timers/promises` se esperaría de verdad.
 */

const clock = { now: () => new Date() };

/** Lo máximo que puede sumar la verificación. */
const LIMIT_MS = 30 * SECOND;

const [BILLING, EXPORT] = FAMILIES;
const identified = {
  ...BILLING,
  emit: (options: EmitOptions) => emitInvoices({ ...options, identified: true }),
  name: 'A, B y C, con CUIT',
};

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ['Date', 'clearTimeout', 'performance', 'setTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

interface Outcome {
  readonly error?: unknown;
  readonly results: readonly object[];
}

/** Corre una emisión adelantando el reloj cada vez que solo queda esperar. */
async function run(emission: Promise<Outcome>): Promise<Outcome> {
  let isDone = false;
  const result = emission.finally(() => (isDone = true));

  while (!isDone) {
    for (let turn = 0; turn < 5; turn += 1) {
      await setImmediate();
    }

    if (!isDone && vi.getTimerCount() > 0) {
      await vi.advanceTimersToNextTimerAsync();
    }
  }

  return result;
}

const elapsed = () => Date.now() - START;

interface Uncertain {
  readonly code: string;
  readonly details: Readonly<Record<string, unknown>>;
  readonly message: string;
  readonly suggestion: string;
}

const errorOf = ({ error }: Outcome) => error as Uncertain | undefined;

/** El error que sale hoy de ese envío. */
const todayError = (family: { readonly row: { readonly servicio: string; readonly tipo: number } }) =>
  new EmissionUncertainError({
    arcaType: family.row.tipo,
    cause: new Error('socket hang up'),
    environment: 'testing',
    pointOfSale: 3,
    voucherNumber: 42,
    ...(family.row.servicio === 'wsfex' ? { requestId: 8, shortcut: 'fe' } : { shortcut: 'fc' }),
  });

/** Emite uno que se corta, con su cola, y cuenta lo que recibe ARCA. */
async function cut(
  { emit }: { readonly emit: (options: EmitOptions) => Promise<Outcome> },
  looks: readonly Look[],
  options: Partial<EmitOptions> & { readonly hooks?: Parameters<typeof observedPendingStore>[1] } = {},
) {
  const { hooks, ...rest } = options;
  const pending = observedPendingStore(clock, hooks);
  const onReceived = vi.fn();
  const queried: LookedVoucher[] = [];
  const outcome = await run(
    emit({
      answers: ['corte'],
      clock,
      looks,
      onReceived,
      pending,
      ...rest,
      onLook: async (voucher) => {
        queried.push(voucher);
        await rest.onLook?.(voucher);
      },
    }),
  );

  return { outcome, pending, queried, sent: onReceived.mock.calls.length };
}

describe.each([...FAMILIES, identified])('después de un corte: $name', (family) => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(['corte', 'ilegible'] as const)(
    'consulta el número que se mandó, con la fila ya sin confirmar (%s)',
    async (answer) => {
      const pending = observedPendingStore(clock);
      const queried: Array<readonly [LookedVoucher, readonly string[]]> = [];

      await run(
        family.emit({
          answers: [answer],
          clock,
          looks: ['propio'],
          onLook: async (voucher) => void queried.push([voucher, await states(pending)]),
          pending,
        }),
      );

      expect(queried).toEqual([[{ arcaType: family.row.tipo, number: 42, pointOfSale: 3 }, ['sin-confirmar']]]);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si es el nuestro, sale como cualquier emitido, con un aviso, y se guarda', async () => {
    const events: unknown[] = [];
    const records = fakeVoucherRecordStore();
    const { outcome, pending, sent } = await cut(family, ['propio'], {
      hooks: { beforeRecord: (event) => events.push(event) },
      records,
    });

    expect(errorOf(outcome)).toBeUndefined();
    expect(outcome.results).toMatchObject([
      {
        dryRun: false,
        localRecord: { kind: 'saved' },
        response: { cae: caeOf(42), caeVencimiento: '20261120', status: 'aprobado' },
        warnings: expect.arrayContaining([expect.stringMatching(/se cortó la conexión.*consult/is)]),
      },
    ]);
    expect(records.saved).toMatchObject([{ cae: caeOf(42), caeVencimiento: '2026-11-20', numero: 42 }]);
    expect(await pending.rows()).toMatchObject([{ cae: caeOf(42), estado: 'emitido', numero: 42 }]);
    expect(events).toContainEqual({ cae: caeOf(42), fuente: 'consulta', hecho: 'emitido', numero: 42 });
    expect(sent).toBe(1);
    // Ni una espera pendiente: el comando terminaría recién cuando venza.
    expect(vi.getTimerCount()).toBe(0);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si lo ocupa otro comprobante, no es nuestro y lo dice', async () => {
    const records = fakeVoucherRecordStore();
    const { outcome, pending, queried, sent } = await cut(family, ['otro'], { records });
    const [saved] = await pending.rows();

    expect(errorOf(outcome)?.message).toMatch(/lo (ocupa|tiene|usó) otro comprobante|es de otro comprobante/i);
    expect(errorOf(outcome)).toMatchObject({
      code: 'EMISSION_UNCERTAIN',
      details: { numero: 42, pendiente: saved?.id },
    });
    expect(await states(pending)).toEqual(['sin-enviar']);
    expect(saved?.hallazgo).toMatchObject({
      cae: caeOf(42),
      diferencias: ['total'],
      fecha: '2026-11-18',
      numero: 42,
      totalCentavos: 9_999_900,
    });
    expect(outcome.results).toEqual([]);
    expect(records.saved).toEqual([]);
    expect([queried.length, sent]).toEqual([1, 1]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si coincide a medias, lo decide la persona', async () => {
    const records = fakeVoucherRecordStore();
    const { outcome, pending, sent } = await cut(family, ['dudoso'], { records });
    const [saved] = await pending.rows();

    expect(await states(pending)).toEqual(['a-revisar (dudoso)']);
    expect(saved?.hallazgo).toMatchObject({ cae: caeOf(42), diferencias: ['date'], numero: 42 });
    expect(errorOf(outcome)?.message).toMatch(/\b(mir|revis)(a|á|e|o|ar|alo|arlo|ala|arla)\b/i);
    expect(errorOf(outcome)).toMatchObject({ code: 'EMISSION_UNCERTAIN', details: { pendiente: saved?.id } });
    expect(records.saved).toEqual([]);
    expect(sent).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si coincide y ARCA no informa el CAE, no sale como emitido', async () => {
    const { outcome, pending, queried } = await cut(family, ['sin CAE']);

    expect(queried).not.toEqual([]);
    expect(errorOf(outcome)).toMatchObject({ code: 'EMISSION_UNCERTAIN' });
    expect(await states(pending)).toEqual(['a-revisar (dudoso)']);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si ese CAE ya es de otro pendiente, lo decide la persona', async () => {
    const pending = observedPendingStore(clock);
    const records = fakeVoucherRecordStore();
    const onEmitted = vi.fn();

    await run(family.emit({ clock, looks: ['propio'], pending }));

    const { outcome } = await cut(family, ['propio'], { onEmitted, pending, records });
    const [, saved] = await pending.rows();

    expect(await states(pending)).toEqual(['emitido', 'a-revisar (dudoso)']);
    expect(saved?.hallazgo).toMatchObject({ cae: caeOf(42), numero: 42 });
    expect(errorOf(outcome)?.message).toMatch(/\b(mir|revis)(a|á|e|o|ar|alo|arlo|ala|arla)\b/i);
    expect(errorOf(outcome)).toMatchObject({ code: 'EMISSION_UNCERTAIN', details: { pendiente: saved?.id } });
    // No es una venta emitida: ni se anota ni se guarda.
    expect(outcome.results).toEqual([]);
    expect(onEmitted).not.toHaveBeenCalled();
    expect(records.saved).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si otro ARCLI está mandando con el mismo número, no se lo queda', async () => {
    const pending = observedPendingStore(clock);

    // Este no termina nunca.
    void family.emit({ clock, onReceived: () => new Promise<void>(() => undefined), pending });
    await vi.waitFor(async () => expect(await states(pending)).toEqual(['enviando']));

    const { outcome, queried } = await cut(family, ['propio'], { pending });

    expect(queried).not.toEqual([]);
    expect(errorOf(outcome)).toMatchObject({ code: 'EMISSION_UNCERTAIN' });
    expect(await states(pending)).toEqual(['enviando', 'sin-confirmar']);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails(
    'si el número está libre, vuelve a mirar una vez, unos segundos después, y no dice que no se emitió',
    async () => {
      const times: number[] = [];
      const { outcome, pending, sent } = await cut(family, ['libre'], { onLook: () => void times.push(elapsed()) });
      const [saved] = await pending.rows();
      const [first = 0, second = 0] = times;

      expect(times).toHaveLength(2);
      expect(second - first).toBeGreaterThanOrEqual(SECOND);
      expect(second - first).toBeLessThanOrEqual(10 * SECOND);
      expect(saved).toMatchObject({ estado: 'sin-confirmar', numero: 42, verificadoEl: expect.any(String) });
      expect(errorOf(outcome)).toMatchObject({ code: 'EMISSION_UNCERTAIN', details: { pendiente: saved?.id } });
      expect(errorOf(outcome)?.message).not.toMatch(/no se (emitió|envió|mandó)|no salió|no existe|no está emitid/i);
      expect(sent).toBe(1);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si aparece en la segunda mirada, es el nuestro', async () => {
    const { outcome, pending, queried, sent } = await cut(family, ['libre', 'propio']);

    expect(errorOf(outcome)).toBeUndefined();
    expect(outcome.results).toMatchObject([{ response: { cae: caeOf(42) } }]);
    expect(await states(pending)).toEqual(['emitido']);
    expect([queried.length, sent]).toEqual([2, 1]);
  });

  describe('si ARCA sigue sin contestar', () => {
    // Tests primero: pasa a it() al implementarlo.
    it.fails.each<[string, readonly Look[]]>([
      ['la consulta falla', ['corte']],
      ['la consulta no vuelve', ['cuelga']],
      ['la segunda falla', ['libre', 'corte']],
      ['la segunda no vuelve', ['libre', 'cuelga']],
    ])('%s: el error de hoy, en 30 segundos como mucho', async (_name, looks) => {
      const { outcome, pending, queried, sent } = await cut(family, looks);
      const [saved] = await pending.rows();
      const today = todayError(family);

      expect(queried.length).toBeGreaterThan(0);
      expect(elapsed()).toBeLessThanOrEqual(LIMIT_MS);
      expect(saved?.estado).toBe('sin-confirmar');
      expect(errorOf(outcome)).toMatchObject({ code: today.code, message: today.message });
      expect(sent).toBe(1);
    });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each<Look>(['libre', 'otro', 'dudoso', 'corte'])(
    'el contrato del error no cambia: solo se suma `pendiente` (%s)',
    async (look) => {
      const { outcome, pending } = await cut(family, [look]);
      const [saved] = await pending.rows();
      const today = todayError(family);
      const error = errorOf(outcome);

      expect(error?.details).toEqual({ ...today.details, pendiente: saved?.id });
      expect(error?.suggestion).toBe(today.suggestion);
    },
  );

  // Ya pasa: fija que el error de hoy, sin fila, no lleve la clave.
  it('sin cola, el error no lleva `pendiente`', async () => {
    const { outcome } = await cut(family, ['corte'], { pending: undefined });
    const today = todayError(family);

    expect(errorOf(outcome)?.details).toEqual(today.details);
    expect(errorOf(outcome)?.suggestion).toBe(today.suggestion);
  });

  describe('si la cola falla, se verifica igual', () => {
    const fails = () => {
      throw new LocalDataError('disk-full', 'base falsa: disk-full');
    };

    // Tests primero: pasa a it() al implementarlo.
    it.fails.each<[string, Partial<EmitOptions> & { readonly hooks?: Parameters<typeof observedPendingStore>[1] }]>([
      ['no hay cola', { pending: undefined }],
      ['no se pudo guardar', { hooks: { beforeCreate: fails } }],
      ['no se pudo anotar nada de lo que pasó', { hooks: { beforeRecord: fails } }],
    ])('%s: sale emitido', async (_name, options) => {
      const { outcome, queried, sent } = await cut(family, ['propio'], options);

      expect(errorOf(outcome)).toBeUndefined();
      expect(outcome.results).toMatchObject([{ response: { cae: caeOf(42) } }]);
      expect([queried.length, sent]).toEqual([1, 1]);
    });

    // Tests primero: pasa a it() al implementarlo.
    it.fails('y si es de otro, lo dice, sin `pendiente`', async () => {
      const { outcome } = await cut(family, ['otro'], { hooks: { beforeCreate: fails } });

      expect(errorOf(outcome)?.message).toMatch(/otro comprobante/i);
      expect(errorOf(outcome)?.details).toEqual(todayError(family).details);
    });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('confirmado y sin poder guardar el comprobante: sale emitido, con el aviso de hoy', async () => {
    const records = fakeVoucherRecordStore(() => {
      throw new LocalDataError('disk-full', 'base falsa: disk-full');
    });
    const { outcome, pending } = await cut(family, ['propio'], { records });

    expect(errorOf(outcome)).toBeUndefined();
    expect(outcome.results).toMatchObject([
      { localRecord: { kind: 'failed', reason: 'disk-full' }, response: { cae: caeOf(42) } },
    ]);
    expect(await states(pending)).toEqual(['emitido']);
  });

  describe('Ctrl+C', () => {
    // Tests primero: pasa a it() al implementarlo.
    it.fails('el primero, ya enviado, no impide verificar', async () => {
      let stopped = false;
      const { outcome, pending } = await cut(family, ['propio'], {
        onReceived: () => void (stopped = true),
        shouldStop: () => stopped,
      });

      expect(errorOf(outcome)).toBeUndefined();
      expect(await states(pending)).toEqual(['emitido']);
    });

    // Tests primero: pasa a it() al implementarlo.
    it.fails.each<[string, readonly Look[]]>([
      ['mientras se consulta', ['cuelga']],
      ['antes de volver a mirar', ['libre']],
    ])('el segundo, %s: el error de hoy, sin demora', async (_name, looks) => {
      let abandon: () => void = () => undefined;
      const { outcome, pending, queried } = await cut(family, looks, {
        abandoned: new Promise<void>((resolve) => {
          abandon = resolve;
        }),
        onLook: () => abandon(),
      });

      expect(queried).toHaveLength(1);
      expect(elapsed()).toBe(0);
      expect(errorOf(outcome)).toMatchObject({ code: 'EMISSION_UNCERTAIN' });
      expect(await states(pending)).toEqual(['sin-confirmar']);
    });

    // Ya pasa: con el segundo antes de la respuesta no hay que empezar a consultar.
    it('el segundo, esperando la respuesta: no se consulta', async () => {
      let abandon: () => void = () => undefined;
      const { outcome, pending, queried } = await cut(family, ['propio'], {
        abandoned: new Promise<void>((resolve) => {
          abandon = resolve;
        }),
        onReceived: () => {
          abandon();

          return new Promise<void>(() => undefined);
        },
      });

      expect(queried).toEqual([]);
      expect(errorOf(outcome)).toMatchObject({ code: 'EMISSION_UNCERTAIN' });
      expect(await states(pending)).toEqual(['sin-confirmar']);
    });
  });

  // Ya pasa: fija lo que no tiene que empezar a consultar.
  it.each(['A', 'R'] as const)('con una respuesta clara (%s) no se consulta nada', async (answer) => {
    const { outcome, queried } = await cut(family, ['propio'], { answers: [answer] });

    expect(errorOf(outcome)).toBeUndefined();
    expect(queried).toEqual([]);
  });

  // Ya pasa: ninguna respuesta de la consulta puede hacer que se mande otra vez.
  it.each<[string, readonly Look[]]>([
    ['libre', ['libre']],
    ['libre y después no contesta', ['libre', 'corte']],
    ['de otro', ['otro']],
    ['a medias', ['dudoso']],
    ['no contesta', ['corte']],
  ])('nunca se manda de nuevo: %s', async (_name, looks) => {
    const { outcome, sent } = await cut(family, looks);

    expect(sent).toBe(1);
    expect(errorOf(outcome)).toMatchObject({ code: 'EMISSION_UNCERTAIN' });
  });
});

describe('a quién se le facturó', () => {
  const OTHER_PROGRAM = /otro programa/i;
  const warningsOf = async (family: Parameters<typeof cut>[0]) => {
    const { outcome } = await cut(family, ['propio']);
    const [result] = outcome.results as ReadonlyArray<{ readonly warnings?: readonly string[] }>;

    return (result?.warnings ?? []).join('\n');
  };

  // Tests primero: pasa a it() al implementarlo.
  it.fails('a un consumidor final sin identificar, el aviso aclara que pudo ser de otro programa', async () => {
    expect(await warningsOf(BILLING)).toMatch(OTHER_PROGRAM);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([identified, EXPORT])('$name: confirma y no lo aclara', async (family) => {
    const warnings = await warningsOf(family);

    expect(warnings).toMatch(/consult/i);
    expect(warnings).not.toMatch(OTHER_PROGRAM);
  });
});

// Tests primero: pasa a it() al implementarlo.
it.fails('la E con otro Id de solicitud no es la nuestra: lo decide la persona', async () => {
  const { outcome, pending } = await cut(EXPORT, [{ Id: 9 }]);

  expect(await pending.rows()).toMatchObject([
    { estado: 'a-revisar', hallazgo: { diferencias: ['requestId'] }, idSolicitud: 8, motivo: 'dudoso' },
  ]);
  expect(errorOf(outcome)).toMatchObject({ code: 'EMISSION_UNCERTAIN' });
});

describe('un lote', () => {
  const batch = (looks: readonly Look[], options: Partial<Parameters<typeof emitInvoices>[0]> = {}) =>
    cut(
      {
        emit: (rest) => emitInvoices({ ...rest, answers: ['A', 'corte', 'A'], count: 3, loteId: 'lote-1', ...options }),
      },
      looks,
    );

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si el cortado es el nuestro, sigue con el próximo', async () => {
    const { outcome, pending, queried, sent } = await batch(['propio']);

    expect(errorOf(outcome)).toBeUndefined();
    expect(outcome.results).toMatchObject([42, 43, 44].map((numero) => ({ response: { cae: caeOf(numero) } })));
    expect(await states(pending)).toEqual(['emitido', 'emitido', 'emitido']);
    // Una consulta, solo por el cortado, y un envío por comprobante.
    expect(queried).toEqual([{ arcaType: 11, number: 43, pointOfSale: 3 }]);
    expect(sent).toBe(3);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each<[Look, string]>([
    ['otro', 'sin-enviar'],
    ['dudoso', 'a-revisar (dudoso)'],
    ['libre', 'sin-confirmar'],
  ])('si no se sabe (%s), se corta ahí, con el id de su fila', async (look, estado) => {
    const { outcome, pending, queried, sent } = await batch([look]);
    const [, saved] = await pending.rows();

    expect(queried).not.toEqual([]);
    expect(await states(pending)).toEqual(['emitido', estado]);
    expect(errorOf(outcome)).toMatchObject({ code: 'BATCH_EMISSION_ERROR' });
    expect(errorOf(outcome)?.details).toEqual({
      codigoCausa: 'EMISSION_UNCERTAIN',
      fallo: 2,
      numero: 43,
      pendiente: saved?.id,
      procesados: 1,
      sinConfirmar: 2,
      sinProcesar: [3],
      total: 3,
    });
    expect(sent).toBe(2);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con un Ctrl+C, confirma el que ya se mandó y no manda el que sigue', async () => {
    let sendings = 0;
    const { outcome, pending, sent } = await batch(['propio'], {
      onSending: () => (sendings += 1),
      shouldStop: () => sendings === 2,
    });

    expect(outcome.results).toMatchObject([42, 43].map((numero) => ({ response: { cae: caeOf(numero) } })));
    expect(errorOf(outcome)?.details).toMatchObject({ codigoCausa: 'CANCELLED', sinProcesar: [3] });
    expect(await states(pending)).toEqual(['emitido', 'emitido']);
    expect(sent).toBe(2);
  });
});

// Ya pasa: lo que no se llegó a mandar no se consulta.
it('si falla el pedido del número, no se consulta nada', async () => {
  const { outcome, queried, sent } = await cut(
    { emit: (options) => emitInvoices({ ...options, getNumber: () => Promise.reject(new Error('LoginFault')) }) },
    ['propio'],
  );

  expect(errorOf(outcome)).toMatchObject({ message: 'LoginFault' });
  expect(queried).toEqual([]);
  expect(sent).toBe(0);
});
