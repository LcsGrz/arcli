import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SENDING_EXPIRES_MS, VERIFY_RECHECK_MS } from '../../../lib/time/times';
import { observedPendingStore, type PendingStoreHooks } from '../../../testing/pending-stores';
import { fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { LocalDataError } from '../../local-data/local-data-error';
import { createLocalRecorder } from '../../vouchers/voucher-record-saving';
import { type DiscardOptions, discardPending, findRequestedPendings } from '../pending-discard';
import type { PendingEvent, StoredPending } from '../pending-store';

import { billingRequest, emissionPending } from './pending-store.fixtures';
import { readWsfe, type Row, wsfeRow } from './voucher-match.fixtures';

/**
 * Las carreras y las fallas de `descartar` que no se arman desde el comando (pendientes.descartar.test.ts): lo que cambia
 * entre consultar, guardar el comprobante y cerrar la fila.
 */

const CAE = '75123456789012';
const NO_ANSWER = { error: { texto: 'socket hang up' }, hecho: 'sin-respuesta' } as const satisfies PendingEvent;
const START = Date.parse('2026-11-26T15:00:00.000Z');

let now = START;
const clock = { now: () => new Date(now) };

beforeEach(() => {
  now = START;

  const { setTimeout: wait } = globalThis;

  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, ms = 0) =>
    wait(callback, ms === VERIFY_RECHECK_MS ? 0 : ms)) as typeof setTimeout);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Una Factura C sin confirmar, ya vencida, y ARCA con `row` en su número (nada, sin ella). */
async function setup(row?: Row, hooks: PendingStoreHooks = {}) {
  const store = observedPendingStore(clock, hooks);
  const create = async () => {
    const created = await store.create(emissionPending());

    await store.record(created, NO_ANSWER);

    return (await store.find(created.id))!;
  };
  const pending = await create();
  const records = fakeVoucherRecordStore();
  const options: DiscardOptions = {
    clock,
    exportHistory: { getVoucher: () => Promise.reject(new Error('No es una E.')) },
    history: {
      getVoucher: async () =>
        row ? await readWsfe(billingRequest(), { ...wsfeRow(billingRequest()), ...row }) : undefined,
    },
    recorder: createLocalRecorder(records),
    store,
  };

  now += SENDING_EXPIRES_MS + 1000;

  return { create, options, pending, records, store };
}

const OURS = { CodAutorizacion: CAE };
const OTHER = { CodAutorizacion: CAE, ImpTotal: 99_999 };

describe('discardPending', () => {
  it('primero guarda el comprobante y después cierra la fila', async () => {
    const order: string[] = [];
    const { options, pending, store } = await setup(OURS, {
      beforeRecord: ({ hecho }) => void order.push(hecho),
    });
    const recorder = createLocalRecorder(
      fakeVoucherRecordStore(() => {
        order.push('comprobante');

        return { kind: 'saved' };
      }),
    );

    await expect(discardPending(pending, { ...options, recorder })).resolves.toMatchObject({
      cae: CAE,
      kind: 'ya-emitido',
    });
    expect(order).toEqual(['sin-respuesta', 'comprobante', 'emitido']);
    await expect(store.find(pending.id)).resolves.toMatchObject({ cae: CAE, estado: 'emitido' });
  });

  it('mientras se guardaba, otra venta se quedó con el CAE: queda a revisar y no se dice que es esta', async () => {
    const { create, options, pending, store } = await setup(OURS);
    const rival = await create();
    const recorder = createLocalRecorder(
      fakeVoucherRecordStore(async () => {
        await store.record(rival, { cae: CAE, fuente: 'respuesta', hecho: 'emitido', numero: 41 });

        return { kind: 'saved' };
      }),
    );

    await expect(discardPending(pending, { ...options, recorder })).resolves.toMatchObject({
      kind: 'sin-descartar',
      reason: 'dudoso',
    });
    await expect(store.find(pending.id)).resolves.toMatchObject({ estado: 'a-revisar', motivo: 'dudoso' });
  });

  it('la vimos libre, pero otro ARCLI la vio dudosa mientras tanto: con --confirmar no se descarta', async () => {
    const { options, pending, store } = await setup();
    const history = {
      getVoucher: async () => {
        await store.record(pending, { hallazgo: { cae: CAE }, hecho: 'dudoso' });

        return undefined;
      },
    };

    await expect(discardPending(pending, { ...options, history })).resolves.toEqual({
      kind: 'sin-descartar',
      reason: 'otro-arcli-lo-cambio',
    });
    await expect(store.find(pending.id)).resolves.toMatchObject({ estado: 'a-revisar' });
  });

  it.each([
    ['al anotar lo que se vio', 'numero-libre'],
    ['al descartarlo', 'descartado'],
  ])('si la base falla %s, no se dice que se descartó', async (_name, failing) => {
    const { options, pending, store } = await setup(undefined, {
      beforeRecord: ({ hecho }) => {
        if (hecho === failing) {
          throw new LocalDataError('locked', 'base falsa: locked');
        }
      },
    });

    await expect(discardPending(pending, options)).resolves.toEqual({
      failure: 'locked',
      kind: 'sin-descartar',
      reason: 'base-no-disponible',
    });
    await expect(store.find(pending.id)).resolves.toMatchObject({ estado: 'sin-confirmar' });
  });

  it('si no se puede cerrar la fila de uno emitido, da el CAE y lo que falló', async () => {
    const { options, pending, records } = await setup(OURS, {
      beforeRecord: ({ hecho }) => {
        if (hecho === 'emitido') {
          throw new LocalDataError('locked', 'base falsa: locked');
        }
      },
    });

    await expect(discardPending(pending, options)).resolves.toMatchObject({
      cae: CAE,
      kind: 'ya-emitido',
      recovered: { pending: { closing: 'locked' }, report: { kind: 'saved' } },
    });
    expect(records.saved).toMatchObject([{ cae: CAE }]);
  });

  it('su número es de otro: aunque se haya mandado recién, ya no puede salir con ese', async () => {
    const { options, pending, store } = await setup(OTHER);

    now = START + 1000;

    await expect(discardPending(pending, options)).resolves.toMatchObject({
      kind: 'descartado',
      seen: { hallazgo: { cae: CAE }, kind: 'otro' },
    });
    await expect(store.find(pending.id)).resolves.toMatchObject({ estado: 'descartado' });
  });

  it('muestra lo que ARCA tiene ahora, no lo que se había visto', async () => {
    const { options, pending, store } = await setup({ CbteFch: '20261117', CodAutorizacion: CAE });

    await store.record(pending, { hallazgo: { cae: '75999999999999' }, hecho: 'dudoso' });

    const ask = vi.fn<NonNullable<DiscardOptions['ask']>>().mockResolvedValue('no');

    await discardPending((await store.find(pending.id))!, { ...options, ask });

    expect(ask.mock.calls[0]?.[0].seen).toMatchObject({
      hallazgo: { cae: CAE, fecha: '2026-11-17' },
      kind: 'dudoso',
    });
  });

  it('una pregunta que falla por otra cosa sale como error', async () => {
    const { options, pending, store } = await setup();
    const ask = () => Promise.reject(new Error('sin terminal'));

    await expect(discardPending(pending, { ...options, ask })).rejects.toThrow('sin terminal');
    await expect(store.find(pending.id)).resolves.toMatchObject({ estado: 'sin-confirmar' });
  });
});

describe('findRequestedPendings', () => {
  const pendingWith = (id: string) => ({ id }) as StoredPending;
  const all = [pendingWith('1a2b-1'), pendingWith('1a3c-2')];
  const store = { findByStart: async (start: string) => all.filter(({ id }) => id.startsWith(start)) };

  it('en el orden pedido, sin repetir, con mayúsculas o espacios', async () => {
    await expect(findRequestedPendings(store, ['1a3', ' 1A2B-1 ', '1a2', 'zz', 'zz', '1a'])).resolves.toEqual({
      repeated: ['1a2', 'zz'],
      requested: [
        { pending: all[1] },
        { pending: all[0] },
        { reason: 'no-existe', typed: 'zz' },
        { reason: 'ambiguo', typed: '1a' },
      ],
    });
  });
});
