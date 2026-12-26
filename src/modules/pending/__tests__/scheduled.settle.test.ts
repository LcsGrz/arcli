import { describe, expect, it } from 'vitest';

import { memoryPendingStore } from '../../../testing/pending-stores';
import { stripAnsi } from '../../../ui/primitives';
import { formatRetryAsText } from '../pending-retry.presenter';
import type { RetryResult } from '../pending-retry.types';
import { notEmitted } from '../pending-retry-results';
import type { PendingStore, SentPending, StoredPending } from '../pending-store';
import { prepareScheduled, releasingStore, scheduledFrom, settleNotSent } from '../scheduled';

import { billingRequest, emissionPending } from './pending-store.fixtures';

/** Lo que se dice de una que `correr` no llegó a mandar, si otro ARCLI o la persona la cambiaron mientras tanto. */

const now = new Date('2026-11-26T15:00:00Z');
const request = billingRequest({ CbteDesde: 41, CbteHasta: 41 });

/** Se preparó una, `meanwhile` la cambió y ARCA no contestó. */
async function settledAfter(
  meanwhile: (store: PendingStore, scheduled: StoredPending) => Promise<unknown>,
): Promise<RetryResult> {
  const store = memoryPendingStore({ now: () => now });
  const scheduled = await store.create(scheduledFrom(emissionPending(request) as SentPending));
  const ready = await prepareScheduled(scheduled, { items: [], now, store });

  if ('result' in ready) {
    throw new Error('tenía que salir hoy');
  }

  await meanwhile(store, scheduled);

  const [result] = await settleNotSent([notEmitted('arca-no-contesta', ready.toSend)], releasingStore(store, [ready]));

  return result!;
}

const turn = { fecha: '2026-11-26', hecho: 'toca' } as const;
const plain = (result: RetryResult) =>
  stripAnsi(formatRetryAsText([{ kind: 'reintentado', result }], 'testing')).replace(/[\s│]+/g, ' ');

describe('mientras ARCA no contestaba', () => {
  it('nadie la tocó: queda sin enviar, con el motivo', async () => {
    expect(await settledAfter(async () => undefined)).toMatchObject({ reason: 'arca-no-contesta' });
  });

  it('otro ARCLI la emitió: dice que ya está emitida, con su CAE', async () => {
    const result = await settledAfter(async (store, scheduled) => {
      await store.record(scheduled, turn);

      const taken = await store.take(scheduled, request);

      if (taken.kind === 'not-found') {
        throw new Error('no está');
      }

      await store.record(taken.pending, { cae: '76000000000001', fuente: 'respuesta', hecho: 'emitido', numero: 41 });
    });

    expect(result).toMatchObject({ cae: '76000000000001', kind: 'ya-emitido' });
    expect(plain(result)).not.toMatch(/[Ss]igue pendiente/);
  });

  it('la persona la canceló: no dice que sigue pendiente', async () => {
    const result = await settledAfter((store, scheduled) => store.record(scheduled, { hecho: 'descartado' }));

    expect(result).toMatchObject({ pending: { estado: 'descartado' }, reason: 'ya-descartado' });
  });

  it('otro ARCLI la dejó sin enviar: no dice que la está emitiendo', async () => {
    const result = await settledAfter((store, scheduled) => store.record(scheduled, turn));

    expect(result).toMatchObject({ pending: { estado: 'sin-enviar' }, reason: 'arca-no-contesta' });
    expect(plain(result)).not.toContain('lo está emitiendo otro ARCLI');
  });
});

it('el texto sale de cómo quedó: programada, o tomada por otro ARCLI que no la está mandando', async () => {
  const { pending } = await settledAfter((store, scheduled) => store.record(scheduled, turn));

  expect(plain(notEmitted('otro-arcli-lo-emite', pending))).toContain('otro ARCLI lo tomó primero');
  expect(plain(notEmitted('arca-no-contesta', { ...pending, estado: 'programado' }))).toContain('Sigue programado');
});
