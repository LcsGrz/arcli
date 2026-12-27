import { describe, expect, it } from 'vitest';

import type { ExportVoucherPayload } from '../../../modules/export/export.types';
import {
  billingRequest,
  emissionPending,
  exportPending,
  exportRequest,
  queuedPending,
} from '../../../modules/pending/__tests__/pending-store.fixtures';
import type {
  NewPending,
  PendingEvent,
  PendingStore,
  QueuedPending,
  StoredPending,
} from '../../../modules/pending/pending-store';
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
        onRecovered: () => undefined,
        onTablesRestored: () => undefined,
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

const CAE = '76123456789012';

const scheduledPending = (): NewPending => ({
  ...queuedPending(),
  contexto: { programada: { huella: 'h', para: '2026-11-28', venta: 'v' } },
});

/** Lo que se aprobó al editar uno programado: otro día, otro total y sin receptor ni error. */
const editedPending = (): QueuedPending => ({
  ...(queuedPending() as QueuedPending),
  contexto: { descripcion: '', programada: { huella: 'h2', para: '2026-11-30', venta: 'v2' } },
  error: undefined,
  fecha: '2026-11-30',
  receptor: undefined,
  totalCentavos: 200_000,
});

/** Cada hecho; `emitido`, por la respuesta de ARCA y por haber consultado el número. */
type EventName = PendingEvent['hecho'] | 'emitido (consulta)';
const EVENTS: Readonly<Record<EventName, PendingEvent>> = {
  cortado: { hecho: 'cortado' },
  descartado: { hecho: 'descartado' },
  dudoso: { hallazgo: FINDING, hecho: 'dudoso' },
  emitido: { cae: CAE, fuente: 'respuesta', hecho: 'emitido', numero: 41 },
  'emitido (consulta)': { cae: CAE, fuente: 'consulta', hecho: 'emitido', numero: 41 },
  editado: { hecho: 'editado', nuevo: editedPending() },
  'es-otra-venta': { hecho: 'es-otra-venta' },
  'no-salio': { error: ERROR, hecho: 'no-salio' },
  'numero-de-otro': { hallazgo: FINDING, hecho: 'numero-de-otro' },
  'numero-libre': { hecho: 'numero-libre' },
  rechazado: { error: ERROR, hecho: 'rechazado' },
  repetida: { hallazgo: { ...FINDING, numero: 45 }, hecho: 'repetida' },
  'sin-respuesta': { error: TIMEOUT, hecho: 'sin-respuesta' },
  toca: { fecha: '2026-11-26', hecho: 'toca' },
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
    /** Uno sin confirmar con su número visto libre. */
    const verified = async (from?: NewPending) => apply(await unconfirmed(from), EVENTS['numero-libre']);
    /** Uno ya mandado una vez que se está reintentando con el mismo número. */
    const retrying = async () => take(await verified());

    return { advance, apply, retrying, store, take, unconfirmed, verified };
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

  describe('uno programado', () => {
    it('no está en la cola ni se puede mandar hasta que le toque, y después queda atado a su día', async () => {
      const { apply, store } = setup();
      const pending = await store.create(scheduledPending());

      expect(pending.estado).toBe('programado');
      await expect(store.list()).resolves.toEqual([]);
      await expect(store.listScheduled()).resolves.toEqual([pending]);
      await expect(store.take(pending, billingRequest())).resolves.toEqual({ kind: 'not-allowed', pending });

      const due = await apply(pending, EVENTS.toca);

      expect(due).toMatchObject({ contexto: pending.contexto, estado: 'sin-enviar', fecha: '2026-11-26' });
      await expect(store.list()).resolves.toEqual([due]);
      await expect(store.listScheduled()).resolves.toEqual([due]);
    });

    it('le toca una sola vez: el segundo que lo leyó antes no lo cambia', async () => {
      const { apply, store } = setup();
      const pending = await store.create(scheduledPending());

      await apply(pending, EVENTS.toca);
      await expect(store.record(pending, EVENTS.toca)).resolves.toMatchObject({ kind: 'not-allowed' });
    });
  });

  describe('editar uno programado', () => {
    it('lo reemplaza entero, con el mismo id: no queda nada del anterior', async () => {
      const { advance, apply, store } = setup();
      const first = await store.create({ ...scheduledPending(), receptor: '20333333334' });

      advance(MINUTE);

      const edited = await apply(first, EVENTS.editado);

      expect(edited).toEqual({
        ...editedPending(),
        contexto: { programada: editedPending().contexto!.programada },
        creadoEl: new Date(Date.parse(NOW) + MINUTE).toISOString(),
        enviadoAntes: false,
        estado: 'programado',
        id: first.id,
        intento: 1,
      });
      await expect(store.listScheduled()).resolves.toEqual([edited]);
    });

    it('con la misma venta sigue siendo de cuando se programó', async () => {
      const { advance, apply, store } = setup();
      const first = await store.create(scheduledPending());
      const nuevo = editedPending();

      advance(MINUTE);

      const edited = await apply(first, {
        hecho: 'editado',
        nuevo: { ...nuevo, contexto: { programada: { ...nuevo.contexto!.programada!, venta: 'v' } } },
      });

      expect(edited).toMatchObject({ creadoEl: NOW, intento: 1, totalCentavos: 200_000 });
    });

    it.each(['toca', 'no-salio', 'descartado', 'editado'] as const)(
      'lo que se leyó antes de editarlo ya no vale: `%s`',
      async (name) => {
        const { apply, store } = setup();
        const first = await store.create(scheduledPending());
        const edited = await apply(first, EVENTS.editado);

        await expect(store.record(first, EVENTS[name])).resolves.toEqual({ kind: 'taken-by-other', pending: edited });
        await expect(store.listScheduled()).resolves.toEqual([edited]);
      },
    );
  });

  describe('uno que se repite', () => {
    const repeating = (): NewPending => ({
      ...queuedPending(),
      contexto: {
        descripcion: 'Abono',
        programada: {
          huella: 'h',
          para: '2027-01-31',
          serie: {
            id: 'serie-1',
            mes: 0,
            primero: {
              fecha: '2027-01-31',
              servicioDesde: '2027-01-01',
              servicioHasta: '2027-01-31',
              vencimientoPago: '2027-02-10',
            },
          },
          venta: 'v',
        },
      },
      error: undefined,
      fecha: '2027-01-31',
    });
    const daysOf = async (store: PendingStore) =>
      (await store.listScheduled()).map(({ contexto, estado }) => [contexto?.programada?.para, estado]);

    it.each(['toca', 'no-salio'] as const)(
      'con `%s` deja programado el del mes que viene, con sus fechas',
      async (name) => {
        const { advance, apply, store } = setup();
        const first = await store.create(repeating());

        advance(MINUTE);
        await apply(first, EVENTS[name]);

        const [, next, ...more] = await store.listScheduled();

        expect(more).toEqual([]);
        expect(next).toEqual({
          ...first,
          contexto: {
            descripcion: 'Abono',
            programada: {
              ...first.contexto!.programada,
              para: '2027-02-28',
              serie: { ...first.contexto!.programada!.serie, mes: 1 },
            },
          },
          creadoEl: new Date(Date.parse(NOW) + MINUTE).toISOString(),
          entrada: {
            ...first.entrada,
            fechaComprobante: '28/02/2027',
            servicioDesde: '01/02/2027',
            servicioHasta: '28/02/2027',
            vencimientoPago: '10/03/2027',
          },
          fecha: '2027-02-28',
          id: expect.stringMatching(/^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-8[\da-f]{3}-[\da-f]{12}$/) as string,
        });
      },
    );

    it('nace uno solo, aunque se lo suelte dos veces a la vez y después se anote que no salió', async () => {
      const { apply, store } = setup();
      const first = await store.create(repeating());

      await Promise.all([store.record(first, EVENTS.toca), store.record(first, EVENTS.toca)]);
      await apply(first, EVENTS['no-salio']);
      await expect(daysOf(store)).resolves.toEqual([
        ['2027-01-31', 'sin-enviar'],
        ['2027-02-28', 'programado'],
      ]);
    });

    it('el emitido se vacía a los 30 días aunque la serie siga; con otra venta igual abierta, no', async () => {
      const { advance, apply, store } = setup();
      const issue = async ({ id }: StoredPending, event = EVENTS.emitido) => {
        const numero = 'numero' in event ? event.numero : undefined;

        await store.take((await store.find(id))!, billingRequest({ CbteDesde: numero, CbteHasta: numero }));
        await apply((await store.find(id))!, event);
      };
      const closed = async (id: string) => (await store.find(id))!.vaciadoEl !== undefined;
      const first = await store.create(repeating());

      await apply(first, EVENTS.toca);
      await issue(first);
      advance(31 * DAY);
      await store.emptyClosed();
      await expect(closed(first.id)).resolves.toBe(true);

      const other = await store.create({ ...repeating(), contexto: { descripcion: 'Abono' } });

      await issue(other, { cae: '76000000000005', fuente: 'respuesta', hecho: 'emitido', numero: 45 });
      advance(31 * DAY);
      await store.emptyClosed();
      await expect(closed(other.id)).resolves.toBe(false);
    });

    it('cancelado no deja ninguno', async () => {
      const { apply, store } = setup();

      await apply(await store.create(repeating()), EVENTS.descartado);
      await expect(daysOf(store)).resolves.toEqual([]);
    });

    it('no se crea otro para el mismo mes: el que está queda como está', async () => {
      const { apply, store } = setup();
      // La misma serie dos veces: solo con una base cambiada a mano.
      const [one, copy] = [await store.create(repeating()), await store.create(repeating())];

      await apply(one, EVENTS.toca);

      const next = (await store.listScheduled()).find(({ estado, id }) => estado === 'programado' && id !== copy.id)!;

      await apply(next, EVENTS.descartado);
      // Le toca igual: que ya esté el del mes que viene no lo frena.
      await apply(copy, EVENTS.toca);
      await expect(store.find(next.id)).resolves.toMatchObject({ estado: 'descartado' });
      await expect(daysOf(store)).resolves.toEqual([
        ['2027-01-31', 'sin-enviar'],
        ['2027-01-31', 'sin-enviar'],
      ]);
    });
  });

  describe('qué cambio vale desde cada estado', () => {
    type Setup = ReturnType<typeof setup>;

    const FROM: Readonly<Record<string, (context: Setup) => Promise<StoredPending>>> = {
      'a-revisar (dudoso)': async ({ apply, unconfirmed }) => apply(await unconfirmed(), EVENTS.dudoso),
      'a-revisar (rechazado)': async ({ apply, retrying }) => apply(await retrying(), EVENTS.rechazado),
      descartado: async ({ apply, verified }) => apply(await verified(), EVENTS.descartado),
      emitido: async ({ apply, store }) => apply(await store.create(emissionPending()), EVENTS.emitido),
      'enviando (primera emisión)': ({ store }) => store.create(emissionPending()),
      'enviando (reintento)': ({ retrying }) => retrying(),
      'enviando (venía de la cola)': async ({ store, take }) => take(await store.create(queuedPending())),
      'enviando hace más de 5 minutos': async ({ advance, retrying }) => {
        const pending = await retrying();

        advance(5 * MINUTE + 1);

        return pending;
      },
      programado: ({ store }) => store.create(scheduledPending()),
      'programado al que le tocó': async ({ apply, store }) =>
        apply(await store.create(scheduledPending()), EVENTS.toca),
      'sin-confirmar': ({ unconfirmed }) => unconfirmed(),
      'sin-confirmar (verificado)': ({ verified }) => verified(),
      'sin-enviar': ({ store }) => store.create(queuedPending()),
    };
    /** Lo que no está acá se rechaza sin cambiar nada. */
    const ALLOWED: Readonly<Record<string, Partial<Record<EventName, string>>>> = {
      'a-revisar (dudoso)': {
        descartado: 'descartado',
        emitido: 'emitido',
        'emitido (consulta)': 'emitido',
        'es-otra-venta': 'sin-enviar',
      },
      'a-revisar (rechazado)': {
        descartado: 'descartado',
        dudoso: 'a-revisar',
        emitido: 'emitido',
        'emitido (consulta)': 'emitido',
        'numero-de-otro': 'sin-enviar',
        'numero-libre': 'a-revisar',
      },
      descartado: { emitido: 'emitido' },
      emitido: { emitido: 'emitido', 'emitido (consulta)': 'emitido' },
      'enviando (primera emisión)': {
        cortado: 'descartado',
        emitido: 'emitido',
        'emitido (consulta)': 'emitido',
        rechazado: 'descartado',
        'sin-respuesta': 'sin-confirmar',
      },
      'enviando (reintento)': {
        cortado: 'sin-confirmar',
        dudoso: 'a-revisar',
        emitido: 'emitido',
        'emitido (consulta)': 'emitido',
        'numero-de-otro': 'sin-enviar',
        rechazado: 'a-revisar',
        'sin-respuesta': 'sin-confirmar',
      },
      'enviando (venía de la cola)': {
        cortado: 'sin-enviar',
        dudoso: 'a-revisar',
        emitido: 'emitido',
        'emitido (consulta)': 'emitido',
        'numero-de-otro': 'sin-enviar',
        rechazado: 'a-revisar',
        'sin-respuesta': 'sin-confirmar',
      },
      'enviando hace más de 5 minutos': {
        cortado: 'sin-confirmar',
        dudoso: 'a-revisar',
        emitido: 'emitido',
        'emitido (consulta)': 'emitido',
        'numero-de-otro': 'sin-enviar',
        'numero-libre': 'sin-confirmar',
        rechazado: 'a-revisar',
        'sin-respuesta': 'sin-confirmar',
      },
      programado: { descartado: 'descartado', editado: 'programado', 'no-salio': 'sin-enviar', toca: 'sin-enviar' },
      'programado al que le tocó': { descartado: 'descartado', 'no-salio': 'sin-enviar', repetida: 'a-revisar' },
      'sin-confirmar': {
        dudoso: 'a-revisar',
        emitido: 'emitido',
        'emitido (consulta)': 'emitido',
        'numero-de-otro': 'sin-enviar',
        'numero-libre': 'sin-confirmar',
      },
      'sin-confirmar (verificado)': {
        repetida: 'a-revisar',
        descartado: 'descartado',
        dudoso: 'a-revisar',
        emitido: 'emitido',
        'emitido (consulta)': 'emitido',
        'numero-de-otro': 'sin-enviar',
        'numero-libre': 'sin-confirmar',
      },
      'sin-enviar': { descartado: 'descartado', repetida: 'a-revisar' },
    };

    it.each(
      Object.keys(FROM).flatMap((from) =>
        (Object.keys(EVENTS) as EventName[]).map(
          (event) => [from, event, ALLOWED[from]?.[event] ?? 'no vale'] as const,
        ),
      ),
    )('%s + %s: %s', async (from, event, expected) => {
      const context = setup();
      const before = await FROM[from]!(context);
      const stored = await context.store.find(before.id);
      const outcome = await context.store.record(before, EVENTS[event]);

      if (expected === 'no vale') {
        expect(outcome).toEqual({ kind: 'not-allowed', pending: stored });
        await expect(context.store.find(before.id)).resolves.toEqual(stored);

        return;
      }

      expect(outcome).toMatchObject({
        kind: 'done',
        pending: { estado: expected, intento: before.intento + (event === 'editado' ? 1 : 0) },
      });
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
      ['cortado', EVENTS.cortado, { motivo: 'cortado' }],
    ] as const)('la primera emisión, %s: descartado con su motivo y sus datos', async (_case, event, expected) => {
      const { apply, store } = setup();
      const pending = await apply(await store.create(emissionPending()), event);

      expect(pending).toMatchObject({ cerradoEl: NOW, estado: 'descartado', numero: 41, ...expected });
      expect(pending.entrada).toEqual(emissionPending().entrada);
    });
  });

  describe('cortado antes de mandar', () => {
    it('un reintento: sin-confirmar con su número, porque la primera solicitud puede llegar', async () => {
      const { apply, retrying } = setup();

      expect(await apply(await retrying(), EVENTS.cortado)).toMatchObject({ estado: 'sin-confirmar', numero: 41 });
    });

    it('uno de la cola que nunca se mandó: sigue en la cola, sin número', async () => {
      const { apply, store, take } = setup();
      let pending = await store.create(queuedPending());

      // Dos veces: haberlo tomado y cortado no es haberlo mandado.
      for (const round of [1, 2]) {
        pending = await apply(await take(pending), EVENTS.cortado);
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

    it('lo que se vio al consultar no vale si mientras tanto otro lo tomó', async () => {
      const { store, take, verified } = setup();
      const seen = await verified();
      const taken = await take(seen);

      await expect(store.record(seen, EVENTS['emitido (consulta)'])).resolves.toEqual({
        kind: 'taken-by-other',
        pending: taken,
      });
      await expect(store.find(seen.id)).resolves.toEqual(taken);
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
      const { apply, retrying, store, verified } = setup();
      const pending =
        state === 'enviando'
          ? await retrying()
          : await apply(
              await verified(),
              { 'a-revisar': EVENTS.dudoso, descartado: EVENTS.descartado, emitido: EVENTS.emitido }[state],
            );

      await expect(store.take(pending, billingRequest())).resolves.toEqual({ kind: 'not-allowed', pending });
    });
  });

  describe('tomar uno que pudo haber salido: tiene que ser la misma venta', () => {
    const queuedExport: NewPending = {
      entrada: { puntoVenta: 3, receptorNombre: 'Acme Inc.' },
      origen: 'cola',
      puntoVenta: 3,
      servicio: 'wsfex',
      tipo: 19,
    };

    it.each([
      ['el total', billingRequest({ ImpTotal: 999 })],
      ['el documento del receptor', billingRequest({ DocNro: 87654321 })],
      ['el tipo de documento', billingRequest({ DocTipo: 80 })],
      ['la moneda', billingRequest({ MonId: 'DOL' })],
    ])('A, B y C: con otro valor en %s no vale', async (_field, solicitud) => {
      const { store, verified } = setup();
      const pending = await verified();

      await expect(store.take(pending, solicitud)).resolves.toEqual({ kind: 'not-allowed', pending });
      await expect(store.find(pending.id)).resolves.toEqual(pending);
    });

    it.each([
      ['el total', exportRequest({ Imp_total: 999 })],
      ['el cliente', exportRequest({ Cliente: 'Otra Inc.' })],
      ['el país', exportRequest({ Dst_cmp: 203 })],
    ])('E: con otro valor en %s no vale', async (_field, solicitud) => {
      const { store, verified } = setup();
      const pending = await verified(exportPending());

      await expect(store.take(pending, solicitud)).resolves.toEqual({ kind: 'not-allowed', pending });
    });

    it('E: con otro Id sí, si otra usó el suyo: del duplicado protege el número', async () => {
      const { store, verified } = setup();

      await expect(store.take(await verified(exportPending()), exportRequest({ Id: 9002 }))).resolves.toMatchObject({
        kind: 'done',
        pending: { estado: 'enviando', idSolicitud: 9002, intento: 2, numero: 7, solicitud: { Id: 9002 } },
      });
    });

    it('E: con otra fecha y la cotización de ese día, sí', async () => {
      const { store, verified } = setup();
      const solicitud = exportRequest({ Fecha_cbte: '20261201', Moneda_ctz: 1510 });

      await expect(store.take(await verified(exportPending()), solicitud)).resolves.toMatchObject({
        kind: 'done',
        pending: { estado: 'enviando', fecha: '2026-12-01', idSolicitud: 9001, intento: 2, numero: 7 },
      });
    });

    it('E: una de la cola, sin número, se toma con cualquier solicitud', async () => {
      const { store } = setup();
      const pending = await store.create(queuedExport);

      await expect(store.take(pending, exportRequest({ Id: 9005, Imp_total: 3 }))).resolves.toMatchObject({
        kind: 'done',
        pending: { idSolicitud: 9005, intento: 1, numero: 7, totalCentavos: 300 },
      });
    });
  });

  it('busca por el principio del id, también entre los cerrados, y `%` y `_` no son comodines', async () => {
    const { apply, store, verified } = setup();
    const open = await verified();
    const closed = await verified();

    await apply(closed, { hecho: 'descartado' });

    await expect(store.findByStart(closed.id)).resolves.toMatchObject([{ estado: 'descartado', id: closed.id }]);
    await expect(store.findByStart(open.id.slice(0, 13))).resolves.toMatchObject([{ id: open.id }]);
    await expect(store.findByStart('')).resolves.toHaveLength(2);
    await expect(store.findByStart('%')).resolves.toEqual([]);
    await expect(store.findByStart('_')).resolves.toEqual([]);
  });

  describe('descartar solo lo que vio la persona', () => {
    /** Lo que se le mostró, y otro ARCLI que lo cambia después sin tomarlo: sigue en el mismo intento. */
    const seenBy = (pending: StoredPending): PendingEvent =>
      ({
        hecho: 'descartado',
        visto: { estado: pending.estado, hallazgo: pending.hallazgo, motivo: pending.motivo },
      }) as PendingEvent;

    it('sin cambios se descarta, también si otro volvió a ver el número libre', async () => {
      const { advance, apply, store, verified } = setup();
      const seen = await verified();

      advance(MINUTE);
      await apply(seen, EVENTS['numero-libre']);

      await expect(store.record(seen, seenBy(seen))).resolves.toMatchObject({ kind: 'done' });
      await expect(store.find(seen.id)).resolves.toMatchObject({ estado: 'descartado', motivo: 'persona' });
    });

    it('otro vio que puede estar emitido: no se descarta', async () => {
      const { apply, store, verified } = setup();
      const seen = await verified();
      const doubtful = await apply(seen, EVENTS.dudoso);

      expect(doubtful.intento).toBe(seen.intento);
      await expect(store.record(seen, seenBy(seen))).resolves.toEqual({ kind: 'taken-by-other', pending: doubtful });
      await expect(store.find(seen.id)).resolves.toEqual(doubtful);
    });

    it('lo que hay en su número no es lo que se le mostró: no se descarta', async () => {
      const { apply, store, unconfirmed } = setup();
      const doubtful = await apply(await unconfirmed(), EVENTS.dudoso);
      const other = { ...doubtful, hallazgo: { ...doubtful.hallazgo!, totalCentavos: 1 } };

      await expect(store.record(doubtful, seenBy(other))).resolves.toMatchObject({ kind: 'taken-by-other' });
      await expect(store.record(doubtful, seenBy(doubtful))).resolves.toMatchObject({ kind: 'done' });
    });
  });

  describe('dos ventas iguales con el mismo número', () => {
    /** Lo que se registra ante `cae-of-other-pending`: decide la persona. */
    const OF_OTHER: PendingEvent = { hallazgo: { cae: CAE }, hecho: 'dudoso' };

    it('la que se cierra por consulta no se queda con el CAE de la otra: la revisa la persona', async () => {
      const { apply, store, unconfirmed } = setup();
      const first = await unconfirmed();

      await apply(await store.create(emissionPending()), EVENTS.emitido);

      await expect(store.record(first, EVENTS['emitido (consulta)'])).resolves.toEqual({
        kind: 'cae-of-other-pending',
        pending: first,
      });
      await expect(store.find(first.id)).resolves.toEqual(first);

      const doubtful = await apply(first, OF_OTHER);

      expect(doubtful).toMatchObject({ estado: 'a-revisar', hallazgo: { cae: CAE, numero: 41 }, motivo: 'dudoso' });
      expect(doubtful).not.toHaveProperty('cae');
    });

    it('`check` contesta lo mismo que `record`, sin cambiar nada', async () => {
      const { apply, store } = setup();
      const issued = EVENTS['emitido (consulta)'];
      const first = await apply(await store.create(emissionPending()), EVENTS['sin-respuesta']);

      await expect(store.check(first, issued)).resolves.toBe('done');
      await expect(store.find(first.id)).resolves.toEqual(first);

      const rival = await store.create(emissionPending());

      await expect(store.check(first, issued)).resolves.toBe('number-in-flight');
      await apply(rival, EVENTS.emitido);
      await expect(store.check(first, issued)).resolves.toBe('cae-of-other-pending');
      await expect(store.check({ ...first, intento: 9 }, issued)).resolves.toBe('taken-by-other');
      await expect(store.check({ id: 'ninguno', intento: 1 }, issued)).resolves.toBe('not-found');
      await expect(store.find(first.id)).resolves.toEqual(first);
    });

    it('las dos sin confirmar: la primera que cierra se queda con el CAE', async () => {
      const { apply, store, unconfirmed } = setup();
      const [first, second] = [await unconfirmed(), await unconfirmed()];

      await apply(first, EVENTS['emitido (consulta)']);
      await expect(store.record(second, EVENTS['emitido (consulta)'])).resolves.toMatchObject({
        kind: 'cae-of-other-pending',
      });
    });

    it('con la otra todavía enviando hay que esperar; vencida ya no', async () => {
      const { advance, apply, store, unconfirmed } = setup();
      const first = await unconfirmed();

      await store.create(emissionPending());

      await expect(store.record(first, EVENTS['emitido (consulta)'])).resolves.toEqual({
        kind: 'number-in-flight',
        pending: first,
      });
      await expect(store.find(first.id)).resolves.toEqual(first);
      advance(5 * MINUTE + 1);
      expect(await apply(first, EVENTS['emitido (consulta)'])).toMatchObject({ cae: CAE, estado: 'emitido' });
    });

    it('otro número enviando, o el mismo CAE en el otro servicio, no molestan', async () => {
      const { apply, store, unconfirmed } = setup();
      const first = await unconfirmed();

      await store.create(emissionPending(billingRequest({ CbteDesde: 42 })));
      await apply(await store.create(exportPending()), { ...EVENTS.emitido, numero: 7 } as PendingEvent);
      await apply(first, EVENTS['emitido (consulta)']);
    });

    describe('la respuesta llega tarde, con el CAE que ya tiene la otra', () => {
      /** Dos iguales con el 41, vencidas; la primera ya se cerró por consulta. */
      async function late() {
        const context = setup();
        const first = await context.store.create(emissionPending());
        const second = await context.store.create(emissionPending());

        context.advance(5 * MINUTE + 1);
        await context.apply(first, EVENTS['emitido (consulta)']);

        return { ...context, first, second };
      }

      it('ya retomada con otro número: sigue enviando y se cierra con su CAE', async () => {
        const { apply, second, store, take } = await late();
        const doubtful = await apply(second, OF_OTHER);
        const retaken = await take(await apply(doubtful, EVENTS['es-otra-venta']), 42);

        await expect(store.record(second, EVENTS.emitido)).resolves.toEqual({
          kind: 'cae-of-other-pending',
          pending: retaken,
        });
        // Lo que hace quien llama, con el intento de esa solicitud: no le saca el 42 al que está mandando.
        await expect(store.record(second, OF_OTHER)).resolves.toEqual({
          kind: 'taken-by-other',
          pending: retaken,
        });
        expect(
          await apply(retaken, { cae: '76999999999999', fuente: 'respuesta', hecho: 'emitido', numero: 42 }),
        ).toMatchObject({ cae: '76999999999999', estado: 'emitido', numero: 42 });
      });

      it('en una primera emisión que sigue enviando: se registra sin respuesta y después dudoso', async () => {
        const { apply, store } = await late();
        const third = await store.create(emissionPending());

        await expect(store.record(third, EVENTS.emitido)).resolves.toMatchObject({ kind: 'cae-of-other-pending' });
        await expect(store.record(third, OF_OTHER)).resolves.toMatchObject({ kind: 'not-allowed' });
        await apply(third, EVENTS['sin-respuesta']);
        expect(await apply(third, OF_OTHER)).toMatchObject({ estado: 'a-revisar', motivo: 'dudoso' });
      });

      it('todavía en ese intento: queda a revisar, y si es otra venta se manda con un número nuevo', async () => {
        const { apply, second, store, take } = await late();

        await expect(store.record(second, EVENTS.emitido)).resolves.toMatchObject({
          kind: 'cae-of-other-pending',
          pending: { estado: 'sin-confirmar' },
        });

        const doubtful = await apply(second, OF_OTHER);

        expect(doubtful).toMatchObject({ estado: 'a-revisar', motivo: 'dudoso' });
        await expect(store.take(doubtful, billingRequest())).resolves.toMatchObject({ kind: 'not-allowed' });

        const other = await apply(doubtful, EVENTS['es-otra-venta']);

        expect(other).toMatchObject({ estado: 'sin-enviar' });
        expect(await take(other, 42)).toMatchObject({ estado: 'enviando', numero: 42 });
      });

      it('todavía en ese intento, y era la misma venta: se descarta', async () => {
        const { apply, second } = await late();

        expect(await apply(await apply(second, OF_OTHER), EVENTS.descartado)).toMatchObject({
          estado: 'descartado',
          motivo: 'persona',
        });
      });

      it('descartada: sigue descartada, y el CAE queda solo en la otra', async () => {
        const { apply, first, second, store } = await late();
        const discarded = await apply(await apply(second, EVENTS['numero-libre']), EVENTS.descartado);

        await expect(store.record(second, EVENTS.emitido)).resolves.toEqual({
          kind: 'cae-of-other-pending',
          pending: discarded,
        });
        await expect(store.find(second.id)).resolves.toEqual(discarded);
        await expect(store.find(first.id)).resolves.toMatchObject({ cae: CAE, estado: 'emitido' });
      });
    });

    it('la respuesta propia no espera a otra que está mandando con el mismo número', async () => {
      const { apply, store, unconfirmed } = setup();
      const first = await unconfirmed();

      await store.create(emissionPending());
      expect(await apply(first, EVENTS.emitido)).toMatchObject({ estado: 'emitido' });
    });

    it('sigue viendo el CAE de uno ya vaciado', async () => {
      const { advance, apply, store, unconfirmed } = setup();

      await apply(await store.create(emissionPending()), EVENTS.emitido);
      advance(30 * DAY);
      await expect(store.emptyClosed()).resolves.toBe(1);
      await expect(store.record(await unconfirmed(), EVENTS['emitido (consulta)'])).resolves.toMatchObject({
        kind: 'cae-of-other-pending',
      });
    });
  });

  describe('un CAE que llega para uno cerrado o con otro número', () => {
    it('la respuesta a uno descartado lo pasa a emitido', async () => {
      const { apply, verified } = setup();
      const discarded = await apply(await verified(), EVENTS.descartado);
      const issued = await apply(discarded, EVENTS.emitido);

      expect(issued).toMatchObject({ cae: CAE, estado: 'emitido', numero: 41 });
      expect(issued).not.toHaveProperty('motivo');
    });

    it('sobre uno emitido: el mismo CAE no cambia nada y otro se avisa', async () => {
      const { advance, apply, store } = setup();
      const pending = await apply(await store.create(emissionPending()), EVENTS.emitido);

      advance(MINUTE);
      expect(await apply(pending, EVENTS.emitido)).toEqual(pending);

      for (const fuente of ['consulta', 'respuesta'] as const) {
        await expect(
          store.record(pending, { cae: '76999999999999', fuente, hecho: 'emitido', numero: 41 }),
        ).resolves.toEqual({ kind: 'issued-with-other-cae', pending });
      }

      await expect(store.find(pending.id)).resolves.toEqual(pending);
    });

    it('por consulta, solo su número actual; por respuesta, el que diga ARCA', async () => {
      const { apply, store, unconfirmed } = setup();
      const pending = await unconfirmed();
      const other = { cae: CAE, hecho: 'emitido', numero: 42 } as const;

      await expect(store.record(pending, { ...other, fuente: 'consulta' })).resolves.toMatchObject({
        kind: 'not-allowed',
      });
      expect(await apply(pending, { ...other, fuente: 'respuesta' })).toMatchObject({ numero: 42 });
    });

    it('uno que nunca se mandó no puede estar emitido, tampoco tomado y cortado', async () => {
      const { apply, store, take } = setup();
      const cut = await apply(await take(await store.create(queuedPending())), EVENTS.cortado);

      await expect(store.record(cut, EVENTS.emitido)).resolves.toMatchObject({ kind: 'not-allowed' });
    });
  });

  it('uno rechazado al reintentar no queda encerrado: con el número libre se manda con otra fecha', async () => {
    const { apply, retrying, store } = setup();
    const rejected = await apply(await retrying(), EVENTS.rechazado);

    await expect(store.take(rejected, billingRequest())).resolves.toMatchObject({ kind: 'not-allowed' });

    const free = await apply(rejected, EVENTS['numero-libre']);

    expect(free).toMatchObject({ estado: 'a-revisar', motivo: 'rechazado', verificadoEl: NOW });
    await expect(store.take(free, billingRequest({ ImpTotal: 1 }))).resolves.toMatchObject({ kind: 'not-allowed' });

    const outcome = await store.take(free, billingRequest({ CbteFch: '20261201' }));

    expect(outcome).toMatchObject({ kind: 'done', pending: { enviadoAntes: true, estado: 'enviando', numero: 41 } });
    expect((outcome as { pending: StoredPending }).pending).not.toHaveProperty('motivo');
  });

  describe('textos vacíos', () => {
    it('los opcionales vacíos o con solo espacios no se guardan', async () => {
      const { apply, store } = setup();
      const created = await store.create({
        ...queuedPending(),
        atajo: '',
        contexto: { descripcion: 'Clases', receptorDomicilio: '  ', receptorNombre: '' },
        error: { codigo: '', texto: 'sin red' },
        receptor: ' ',
      });

      expect(created).toMatchObject({ contexto: { descripcion: 'Clases' }, error: { texto: 'sin red' } });
      expect(created.contexto).toEqual({ descripcion: 'Clases' });
      expect(created.error).toEqual({ texto: 'sin red' });
      expect(created).not.toHaveProperty('atajo');
      expect(created).not.toHaveProperty('receptor');
      await expect(store.find(created.id)).resolves.toEqual(created);

      const sent = await apply(await store.create(emissionPending()), EVENTS['sin-respuesta']);
      const other = await apply(sent, {
        hallazgo: { cae: '', diferencias: ['total', ''], receptor: ' ' },
        hecho: 'numero-de-otro',
      });

      expect(other.hallazgo).toEqual({ diferencias: ['total'], numero: 41 });
    });

    // El `AggregateError` de Node cuando ninguna dirección contesta viene con el mensaje vacío.
    it.each(['', '  '])('un error sin texto (%j) guarda uno genérico', async (texto) => {
      const { apply, store } = setup();
      const error = { codigo: 'ECONNREFUSED', texto };
      const generic = { codigo: 'ECONNREFUSED', texto: 'Error sin detalle' };

      expect((await store.create({ ...queuedPending(), error })).error).toEqual(generic);
      expect((await apply(await store.create(emissionPending()), { error, hecho: 'sin-respuesta' })).error).toEqual(
        generic,
      );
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

  describe('findAlike', () => {
    const KEY = { moneda: 'PES', puntoVenta: 2, tipo: 11, totalCentavos: 123_435 };

    it('trae los de esa venta en cualquier estado, del más viejo al más nuevo, y ningún otro', async () => {
      const { advance, apply, store, unconfirmed } = setup();
      const next = async (make: () => Promise<StoredPending>) => {
        advance(1);

        return make();
      };
      const issued = await next(async () => apply(await store.create(emissionPending()), EVENTS.emitido));
      const open = await next(() => unconfirmed());
      const sending = await next(() => store.create(emissionPending()));

      await next(() => store.create(emissionPending(billingRequest({ ImpTotal: 1234.36 }))));
      await next(() => store.create({ ...emissionPending(billingRequest({ PtoVta: 5 })), puntoVenta: 5 }));
      await next(() => store.create(exportPending()));

      const found = await store.findAlike([KEY, { ...KEY, tipo: 6 }]);

      expect(found.map(({ estado, id }) => [id, estado])).toEqual([
        [issued.id, 'emitido'],
        [open.id, 'sin-confirmar'],
        [sending.id, 'enviando'],
      ]);
      await expect(store.findAlike([])).resolves.toEqual([]);
    });

    it('un envío vencido se lee sin confirmar, y uno vaciado no está', async () => {
      const { advance, apply, store } = setup();

      await apply(await store.create(emissionPending()), EVENTS.emitido);
      advance(30 * DAY);
      await expect(store.emptyClosed()).resolves.toBe(1);

      const cut = await store.create(emissionPending());

      advance(6 * MINUTE);
      await expect(store.findAlike([KEY])).resolves.toMatchObject([{ estado: 'sin-confirmar', id: cut.id }]);
    });
  });

  describe('emptyClosed', () => {
    it('espera si hay uno sin mandar que puede ser la misma venta', async () => {
      const { advance, apply, store } = setup();
      const other = await verifiedAsOther();
      const issued = await apply(await store.create(emissionPending()), EVENTS.emitido);

      advance(31 * DAY);
      await expect(store.emptyClosed()).resolves.toBe(0);
      await expect(store.find(issued.id)).resolves.toEqual(issued);

      await apply(other, EVENTS.descartado);
      await expect(store.emptyClosed()).resolves.toBe(1);

      /** Lo que hay en su número es de otro: soltó el número y quedó sin enviar. */
      async function verifiedAsOther() {
        const sent = await store.create(emissionPending(billingRequest({ CbteDesde: 40, CbteHasta: 40 })));

        return apply(await apply(sent, EVENTS['sin-respuesta']), EVENTS['numero-de-otro']);
      }
    });

    it('espera si hay una nota E sin mandar de la que no se sabe el total: puede ser la misma', async () => {
      const { advance, apply, store } = setup();
      const note = (Cbte_nro: number, changes: Partial<ExportVoucherPayload> = {}) =>
        ({
          ...exportPending(exportRequest({ Cbte_Tipo: 21, Cbte_nro, ...changes })),
          atajo: 'nce',
          puntoVenta: changes.Punto_vta ?? 3,
          tipo: 21,
        }) as NewPending;
      const open = await store.create({ ...note(1), origen: 'cola', solicitud: undefined } as unknown as NewPending);
      const issued = await apply(await store.create(note(8)), { ...EVENTS.emitido, numero: 8 } as PendingEvent);
      // La de otro punto de venta no puede ser.
      const elsewhere = await apply(await store.create(note(9, { Punto_vta: 5 })), {
        cae: '76000000000005',
        fuente: 'respuesta',
        hecho: 'emitido',
        numero: 9,
      });

      advance(31 * DAY);
      await expect(store.emptyClosed()).resolves.toBe(1);
      await expect(store.find(issued.id)).resolves.toEqual(issued);
      await expect(store.find(elsewhere.id)).resolves.toHaveProperty('vaciadoEl');

      await apply(open, EVENTS.descartado);
      await expect(store.emptyClosed()).resolves.toBe(1);
    });

    it('a los 30 días vacía los datos del cerrado y deja qué comprobante era', async () => {
      const { advance, apply, store, unconfirmed } = setup();
      const { id } = await apply(await unconfirmed(), EVENTS.emitido);

      advance(30 * DAY - 1);
      await expect(store.emptyClosed()).resolves.toBe(0);
      advance(1);
      await expect(store.emptyClosed()).resolves.toBe(1);
      await expect(store.find(id)).resolves.toEqual({
        cae: CAE,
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
        { cae: '76000000000005', fuente: 'respuesta', hecho: 'emitido', numero: 41 },
      );

      advance(31 * DAY);
      await expect(store.emptyClosed()).resolves.toBe(1);
      await expect(store.find(closed.id)).resolves.toEqual(closed);
      await expect(store.find(elsewhere.id)).resolves.toHaveProperty('vaciadoEl');

      await apply(await apply(open, EVENTS['numero-libre']), EVENTS.descartado);
      await expect(store.emptyClosed()).resolves.toBe(1);
    });
  });
});
