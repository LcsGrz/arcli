import { describe, expect, it } from 'vitest';

import {
  billingRequest,
  emissionPending,
  exportPending,
  exportRequest,
  queuedPending,
} from '../../../modules/pending/__tests__/pending-store.fixtures';
import type { NewPending, PendingEvent, PendingStore, StoredPending } from '../../../modules/pending/pending-store';
import { memoryPendingStore } from '../../../testing/pending-stores';
import { openSqlitePendingStore } from '../index';

import { CUIT, movableClock, NOW, temporaryDataDirectory, VERSION } from './local-data.fixtures';

/*
 * El contrato del puerto `PendingStore` (src/modules/pending/pending-store.ts), el mismo para todas las implementaciones:
 * la de SQLite y la de memoria. Una nueva (el servidor) se suma a `STORES`.
 */
type TestClock = ReturnType<typeof movableClock>;

const STORES: ReadonlyArray<readonly [string, (clock: TestClock) => PendingStore]> = [
  [
    'SQLite',
    (clock) =>
      openSqlitePendingStore({
        clock,
        cuit: CUIT,
        dataDirectory: temporaryDataDirectory(),
        environment: 'testing',
        version: VERSION,
      }),
  ],
  ['memoria', (clock) => memoryPendingStore(clock)],
];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ERROR = { codigo: '10016', texto: 'El número no es el siguiente' };
const TIMEOUT = { texto: 'ARCA no contestó a tiempo' };
const FINDING = { cae: '76999999999999', diferencias: ['total'], receptor: '20333333334', totalCentavos: 500 };

const EVENTS: Readonly<Record<PendingEvent['hecho'], PendingEvent>> = {
  cortado: { dejarPendiente: true, hecho: 'cortado' },
  descartado: { hecho: 'descartado' },
  dudoso: { hallazgo: FINDING, hecho: 'dudoso' },
  emitido: { cae: '76123456789012', hecho: 'emitido', numero: 41 },
  'es-otra-venta': { hecho: 'es-otra-venta' },
  'numero-de-otro': { hallazgo: FINDING, hecho: 'numero-de-otro' },
  'numero-libre': { hecho: 'numero-libre' },
  rechazado: { error: ERROR, hecho: 'rechazado' },
  'sin-respuesta': { error: TIMEOUT, hecho: 'sin-respuesta' },
};

describe.each(STORES)('PendingStore en %s', (_name, open) => {
  function setup() {
    const clock = movableClock();
    let now = Date.parse(NOW);
    const store = open(clock);
    const advance = (ms: number) => clock.set(new Date((now += ms)).toISOString());

    /** Aplica un cambio que tiene que valer. */
    const apply = async (pending: StoredPending, event: PendingEvent) => {
      const outcome = await store.record(pending, event);

      expect(outcome.kind, event.hecho).toBe('done');

      return (outcome as { pending: StoredPending }).pending;
    };
    const take = async (pending: StoredPending, numero = 41) => {
      const outcome = await store.take(pending, billingRequest({ CbteDesde: numero, CbteHasta: numero }));

      expect(outcome.kind).toBe('done');

      return (outcome as { pending: StoredPending }).pending;
    };
    const unconfirmed = async (from: NewPending = emissionPending()) =>
      apply(await store.create(from), EVENTS['sin-respuesta']);
    /** Uno ya mandado una vez que se está reintentando con el mismo número. */
    const retrying = async () => take(await apply(await unconfirmed(), EVENTS['numero-libre']));

    return { advance, apply, retrying, store, take, unconfirmed };
  }

  describe('guardar y leer', () => {
    it('una emisión nace enviando, en el intento 1, con lo que sale de su solicitud, y no se ve en la cola', async () => {
      const { store } = setup();
      const created = await store.create(emissionPending());

      expect(created).toMatchObject({
        ...emissionPending(),
        creadoEl: NOW,
        enviadoAntes: false,
        enviadoEl: NOW,
        estado: 'enviando',
        fecha: '2026-11-26',
        intento: 1,
        moneda: 'PES',
        numero: 41,
        totalCentavos: 123_435,
      });
      await expect(store.find(created.id)).resolves.toEqual(created);
      await expect(store.list()).resolves.toEqual([]);
    });

    it('la E guarda además su Id de solicitud', async () => {
      const { store } = setup();
      const { id } = await store.create(exportPending());

      await expect(store.find(id)).resolves.toMatchObject({
        ...exportPending(),
        fecha: '2026-11-26',
        idSolicitud: 9001,
        moneda: 'DOL',
        numero: 7,
        totalCentavos: 10_050,
      });
    });

    it('uno de la cola nace sin-enviar, sin número y con su error', async () => {
      const { store } = setup();
      const created = await store.create(queuedPending());

      expect(created).toMatchObject({ ...queuedPending(), estado: 'sin-enviar', intento: 0 });
      expect(created).not.toHaveProperty('numero');
      expect(created).not.toHaveProperty('enviadoEl');
      await expect(store.list()).resolves.toEqual([created]);
    });

    it('la lista va del más viejo al más nuevo y, en un lote, por su orden', async () => {
      const { advance, store } = setup();
      const second = await store.create({ ...queuedPending(), lote: { id: 'lote-1', orden: 2 } });
      const first = await store.create({ ...queuedPending(), lote: { id: 'lote-1', orden: 1 } });

      advance(MINUTE);

      const last = await store.create(queuedPending());

      expect((await store.list()).map(({ id }) => id)).toEqual([first.id, second.id, last.id]);
    });

    it('sin nada guardado: lista vacía, not-found y nada que vaciar', async () => {
      const { store } = setup();
      const ref = { id: '3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b', intento: 1 };

      await expect(store.list()).resolves.toEqual([]);
      await expect(store.find(ref.id)).resolves.toBeUndefined();
      await expect(store.record(ref, EVENTS.emitido)).resolves.toEqual({ kind: 'not-found' });
      await expect(store.take(ref, billingRequest())).resolves.toEqual({ kind: 'not-found' });
      await expect(store.emptyClosed()).resolves.toBe(0);
    });

    // La huella reconoce la misma venta con otro número.
    it('la huella no cambia con el número ni con el Id, y sí con el importe', async () => {
      const { store } = setup();
      const fingerprint = async (pending: NewPending) => (await store.create(pending)).huella;

      expect(await fingerprint(emissionPending())).toMatch(/^[\da-f]{64}$/);
      expect(await fingerprint(emissionPending(billingRequest({ CbteDesde: 42 })))).toBe(
        await fingerprint(emissionPending()),
      );
      expect(await fingerprint(emissionPending(billingRequest({ ImpTotal: 9 })))).not.toBe(
        await fingerprint(emissionPending()),
      );
      expect(await fingerprint(exportPending(exportRequest({ Cbte_nro: 8, Id: 9002 })))).toBe(
        await fingerprint(exportPending()),
      );
    });

    it('una solicitud de otro tipo o punto de venta no se guarda', async () => {
      const { store } = setup();

      await expect(store.create(emissionPending(billingRequest({ PtoVta: 9 })))).rejects.toMatchObject({
        code: 'INPUT_VALIDATION_ERROR',
      });

      const queued = await store.create(queuedPending());

      await expect(store.take(queued, billingRequest({ CbteTipo: 6 }))).rejects.toMatchObject({
        code: 'INPUT_VALIDATION_ERROR',
      });
      await expect(store.find(queued.id)).resolves.toEqual(queued);
    });
  });

  describe('qué cambio vale desde cada estado', () => {
    type Setup = ReturnType<typeof setup>;

    const FROM: Readonly<Record<string, (context: Setup) => Promise<StoredPending>>> = {
      'a-revisar (dudoso)': async ({ apply, unconfirmed }) => apply(await unconfirmed(), EVENTS.dudoso),
      'a-revisar (rechazado)': async ({ apply, retrying }) => apply(await retrying(), EVENTS.rechazado),
      descartado: async ({ apply, unconfirmed }) => apply(await unconfirmed(), EVENTS.descartado),
      emitido: async ({ apply, store }) => apply(await store.create(emissionPending()), EVENTS.emitido),
      'enviando (primera emisión)': ({ store }) => store.create(emissionPending()),
      'enviando (reintento)': ({ retrying }) => retrying(),
      'enviando (venía de la cola)': async ({ store, take }) => take(await store.create(queuedPending())),
      'enviando hace más de 5 minutos': async ({ advance, retrying }) => {
        const pending = await retrying();

        advance(5 * MINUTE + 1);

        return pending;
      },
      'sin-confirmar': ({ unconfirmed }) => unconfirmed(),
      'sin-enviar': ({ store }) => store.create(queuedPending()),
    };
    /** Lo que no está acá se rechaza sin cambiar nada. */
    const ALLOWED: Readonly<Record<string, Partial<Record<PendingEvent['hecho'], string>>>> = {
      'a-revisar (dudoso)': { descartado: 'descartado', emitido: 'emitido', 'es-otra-venta': 'sin-enviar' },
      'a-revisar (rechazado)': { descartado: 'descartado', emitido: 'emitido' },
      descartado: {},
      emitido: {},
      'enviando (primera emisión)': {
        cortado: 'sin-enviar',
        emitido: 'emitido',
        rechazado: 'descartado',
        'sin-respuesta': 'sin-confirmar',
      },
      'enviando (reintento)': {
        cortado: 'sin-confirmar',
        dudoso: 'a-revisar',
        emitido: 'emitido',
        'numero-de-otro': 'sin-enviar',
        rechazado: 'a-revisar',
        'sin-respuesta': 'sin-confirmar',
      },
      'enviando (venía de la cola)': {
        cortado: 'sin-enviar',
        dudoso: 'a-revisar',
        emitido: 'emitido',
        'numero-de-otro': 'sin-enviar',
        rechazado: 'a-revisar',
        'sin-respuesta': 'sin-confirmar',
      },
      'enviando hace más de 5 minutos': {
        cortado: 'sin-confirmar',
        descartado: 'descartado',
        dudoso: 'a-revisar',
        emitido: 'emitido',
        'numero-de-otro': 'sin-enviar',
        'numero-libre': 'sin-confirmar',
        rechazado: 'a-revisar',
        'sin-respuesta': 'sin-confirmar',
      },
      'sin-confirmar': {
        descartado: 'descartado',
        dudoso: 'a-revisar',
        emitido: 'emitido',
        'numero-de-otro': 'sin-enviar',
        'numero-libre': 'sin-confirmar',
      },
      'sin-enviar': { descartado: 'descartado', emitido: 'emitido' },
    };

    it.each(
      Object.keys(FROM).flatMap((from) =>
        Object.values(EVENTS).map((event) => [from, event.hecho, ALLOWED[from]?.[event.hecho] ?? 'no vale'] as const),
      ),
    )('%s + %s: %s', async (from, hecho, expected) => {
      const context = setup();
      const before = await FROM[from]!(context);
      const stored = await context.store.find(before.id);
      const outcome = await context.store.record(before, EVENTS[hecho]);

      if (expected === 'no vale') {
        expect(outcome).toEqual({ kind: 'not-allowed', pending: stored });
        await expect(context.store.find(before.id)).resolves.toEqual(stored);

        return;
      }

      expect(outcome).toMatchObject({ kind: 'done', pending: { estado: expected, intento: before.intento } });
      await expect(context.store.find(before.id)).resolves.toEqual((outcome as { pending: StoredPending }).pending);
    });
  });

  describe('lo que queda en cada cambio', () => {
    it('emitido: el CAE, aunque otro ya haya tomado el pendiente', async () => {
      const { apply, retrying, store } = setup();
      const taken = await retrying();
      const closed = await apply({ ...taken, intento: 1 }, EVENTS.emitido);

      expect(closed).toMatchObject({ cae: '76123456789012', cerradoEl: NOW, estado: 'emitido', numero: 41 });
      await expect(store.list()).resolves.toEqual([]);
    });

    it('sin respuesta: el error y el número', async () => {
      const { store, unconfirmed } = setup();
      const pending = await unconfirmed();

      expect(pending).toMatchObject({ error: TIMEOUT, estado: 'sin-confirmar', numero: 41 });
      await expect(store.list()).resolves.toEqual([pending]);
    });

    it.each(['numero-de-otro', 'dudoso'] as const)(
      '%s: lo que mostró ARCA, con el número, y no como CAE nuestro',
      async (hecho) => {
        const { apply, unconfirmed } = setup();
        const pending = await apply(await unconfirmed(), EVENTS[hecho]);

        expect(pending.hallazgo).toEqual({ ...FINDING, numero: 41 });
        expect(pending).not.toHaveProperty('cae');
      },
    );

    it('con el número de otro se suelta el número y se puede mandar con uno nuevo', async () => {
      const { apply, take, unconfirmed } = setup();
      const lost = await apply(await unconfirmed(), EVENTS['numero-de-otro']);

      expect(lost).not.toHaveProperty('numero');
      expect(lost).not.toHaveProperty('solicitud');
      expect(await take(lost, 42)).toMatchObject({ estado: 'enviando', intento: 2, numero: 42 });
    });

    it('es otra venta: suelta el número y guarda lo que se había visto', async () => {
      const { apply, unconfirmed } = setup();
      const other = await apply(await apply(await unconfirmed(), EVENTS.dudoso), EVENTS['es-otra-venta']);

      expect(other).toMatchObject({ estado: 'sin-enviar', hallazgo: { numero: 41 } });
      expect(other).not.toHaveProperty('numero');
      expect(other).not.toHaveProperty('motivo');
    });

    it.each([
      ['rechazado', EVENTS.rechazado, { error: ERROR, motivo: 'rechazado' }],
      ['cortado sin dejarlo pendiente', { dejarPendiente: false, hecho: 'cortado' }, { motivo: 'cortado' }],
    ] as const)('la primera emisión, %s: descartado con su motivo y sus datos', async (_case, event, expected) => {
      const { apply, store } = setup();
      const pending = await apply(await store.create(emissionPending()), event);

      expect(pending).toMatchObject({ cerradoEl: NOW, estado: 'descartado', numero: 41, ...expected });
      expect(pending.entrada).toEqual(emissionPending().entrada);
    });
  });

  describe('cortado antes de mandar', () => {
    it.each([true, false])(
      'un reintento (dejarPendiente %s): sin-confirmar con su número, porque la primera solicitud puede llegar',
      async (dejarPendiente) => {
        const { apply, retrying } = setup();

        expect(await apply(await retrying(), { dejarPendiente, hecho: 'cortado' })).toMatchObject({
          estado: 'sin-confirmar',
          numero: 41,
        });
      },
    );

    it.each([true, false])('uno de la cola que nunca se mandó (%s): sigue en la cola, sin número', async (keep) => {
      const { apply, store, take } = setup();
      let pending = await store.create(queuedPending());

      // Dos veces: haberlo tomado y cortado no es haberlo mandado.
      for (const round of [1, 2]) {
        pending = await apply(await take(pending), { dejarPendiente: keep, hecho: 'cortado' });
        expect(pending).toMatchObject({ estado: 'sin-enviar', intento: round });
        expect(pending).not.toHaveProperty('numero');
      }
    });

    it('después de perder el número también cuenta como ya mandado', async () => {
      const { apply, take, unconfirmed } = setup();
      const again = await take(await apply(await unconfirmed(), EVENTS['numero-de-otro']), 42);

      expect(await apply(again, EVENTS.cortado)).toMatchObject({ estado: 'sin-confirmar', numero: 42 });
    });
  });

  describe('rechazado en uno que estaba en la cola', () => {
    it('en su primer envío: a-revisar, no se pierde', async () => {
      const { apply, store, take } = setup();
      const pending = await apply(await take(await store.create(queuedPending())), EVENTS.rechazado);

      expect(pending).toMatchObject({ error: ERROR, estado: 'a-revisar', motivo: 'rechazado' });
      await expect(store.list()).resolves.toEqual([pending]);
    });

    it('una emisión cortada que se dejó pendiente también', async () => {
      const { apply, store, take } = setup();
      const kept = await apply(await store.create(emissionPending()), EVENTS.cortado);

      expect(await apply(await take(kept), EVENTS.rechazado)).toMatchObject({ estado: 'a-revisar' });
    });
  });

  describe('tomar', () => {
    it('dos que lo leyeron igual: gana uno, y el otro se entera sin un error', async () => {
      const { store } = setup();
      const pending = await store.create(queuedPending());
      const outcomes = await Promise.all([
        store.take(pending, billingRequest()),
        store.take(pending, billingRequest({ CbteDesde: 42 })),
      ]);

      expect(outcomes.map(({ kind }) => kind).sort()).toEqual(['done', 'taken-by-other']);
      await expect(store.find(pending.id)).resolves.toMatchObject({ estado: 'enviando', intento: 1 });
    });

    it('un cambio con el intento viejo no vale', async () => {
      const { retrying, store } = setup();
      const taken = await retrying();

      await expect(store.record({ ...taken, intento: 1 }, EVENTS['numero-de-otro'])).resolves.toEqual({
        kind: 'taken-by-other',
        pending: taken,
      });
    });

    it('sin confirmar: solo con el número visto libre, y con el mismo número', async () => {
      const { apply, store, take, unconfirmed } = setup();
      const pending = await unconfirmed();

      await expect(store.take(pending, billingRequest())).resolves.toMatchObject({ kind: 'not-allowed' });

      const free = await apply(pending, EVENTS['numero-libre']);

      expect(free.verificadoEl).toBe(NOW);
      await expect(store.take(free, billingRequest({ CbteDesde: 42 }))).resolves.toMatchObject({ kind: 'not-allowed' });

      const retried = await take(free);

      expect(retried).toMatchObject({ enviadoAntes: true, estado: 'enviando', intento: 2, numero: 41 });
      // Cada reintento necesita su propia verificación.
      expect(retried).not.toHaveProperty('verificadoEl');
    });

    it('guarda la solicitud nueva y su fecha', async () => {
      const { apply, store, unconfirmed } = setup();
      const free = await apply(await unconfirmed(), EVENTS['numero-libre']);
      const solicitud = billingRequest({ CbteFch: '20261201' });

      await store.take(free, solicitud);
      await expect(store.find(free.id)).resolves.toMatchObject({ fecha: '2026-12-01', solicitud });
    });

    it.each(['a-revisar', 'descartado', 'emitido', 'enviando'] as const)('uno %s no se puede tomar', async (state) => {
      const { apply, retrying, store, unconfirmed } = setup();
      const pending =
        state === 'enviando'
          ? await retrying()
          : await apply(
              await unconfirmed(),
              { 'a-revisar': EVENTS.dudoso, descartado: EVENTS.descartado, emitido: EVENTS.emitido }[state],
            );

      await expect(store.take(pending, billingRequest())).resolves.toEqual({ kind: 'not-allowed', pending });
    });
  });

  describe('enviando hace más de 5 minutos', () => {
    it('se lee sin-confirmar recién pasados los 5 minutos', async () => {
      const { advance, store } = setup();
      const { id } = await store.create(emissionPending());

      advance(5 * MINUTE);
      await expect(store.find(id)).resolves.toMatchObject({ estado: 'enviando' });
      await expect(store.list()).resolves.toEqual([]);

      advance(1);
      await expect(store.find(id)).resolves.toMatchObject({ estado: 'sin-confirmar' });
      await expect(store.list()).resolves.toMatchObject([{ estado: 'sin-confirmar', id }]);
    });

    it('se verifica y se toma como cualquiera sin confirmar', async () => {
      const { advance, apply, store, take } = setup();
      const pending = await store.create(emissionPending());

      advance(6 * MINUTE);

      expect(await take(await apply(pending, EVENTS['numero-libre']))).toMatchObject({
        estado: 'enviando',
        intento: 2,
      });
    });
  });

  describe('emptyClosed', () => {
    it('a los 30 días vacía los datos del cerrado y deja qué comprobante era', async () => {
      const { advance, apply, store, unconfirmed } = setup();
      const { id } = await apply(await unconfirmed(), EVENTS.emitido);

      advance(30 * DAY - 1);
      await expect(store.emptyClosed()).resolves.toBe(0);
      advance(1);
      await expect(store.emptyClosed()).resolves.toBe(1);
      await expect(store.find(id)).resolves.toEqual({
        cerradoEl: NOW,
        creadoEl: NOW,
        enviadoAntes: false,
        enviadoEl: NOW,
        estado: 'emitido',
        id,
        intento: 1,
        numero: 41,
        origen: 'emision',
        puntoVenta: 2,
        servicio: 'wsfe',
        tipo: 11,
        vaciadoEl: new Date(Date.parse(NOW) + 30 * DAY).toISOString(),
      });
      await expect(store.emptyClosed()).resolves.toBe(0);
    });

    it('conserva el motivo de un descartado', async () => {
      const { advance, apply, store } = setup();
      const { id } = await apply(await store.create(emissionPending()), EVENTS.rechazado);

      advance(30 * DAY);
      await store.emptyClosed();
      await expect(store.find(id)).resolves.toMatchObject({ estado: 'descartado', motivo: 'rechazado' });
    });

    it('no toca los abiertos, por viejos que sean', async () => {
      const { advance, store, unconfirmed } = setup();
      const pending = await unconfirmed();

      advance(400 * DAY);
      await expect(store.emptyClosed()).resolves.toBe(0);
      await expect(store.find(pending.id)).resolves.toEqual(pending);
    });

    it('espera si hay uno abierto con el mismo tipo, punto de venta y número', async () => {
      const { advance, apply, store, unconfirmed } = setup();
      const closed = await apply(await store.create(emissionPending()), EVENTS.emitido);
      const open = await unconfirmed();
      // El mismo número en otro punto de venta no cuenta.
      const elsewhere = await apply(
        await store.create({ ...emissionPending(billingRequest({ PtoVta: 5 })), puntoVenta: 5 }),
        EVENTS.emitido,
      );

      advance(31 * DAY);
      await expect(store.emptyClosed()).resolves.toBe(1);
      await expect(store.find(closed.id)).resolves.toEqual(closed);
      await expect(store.find(elsewhere.id)).resolves.toHaveProperty('vaciadoEl');

      await apply(open, EVENTS.descartado);
      await expect(store.emptyClosed()).resolves.toBe(1);
    });
  });
});
