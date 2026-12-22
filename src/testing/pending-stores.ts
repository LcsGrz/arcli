import { randomUUID } from 'node:crypto';

import type { Clock } from '../lib/time/clock';
import type { PendingOutcome, PendingStore, StoredPending } from '../modules/pending/pending-store';
import {
  asRead,
  decideEvent,
  decideTake,
  emptied,
  idsToEmpty,
  isInQueue,
  newPending,
  oldestFirst,
} from '../modules/pending/pending-transitions';

/**
 * La cola de pendientes en memoria, para los tests que la usan sin SQLite. Cumple el mismo contrato que el adaptador
 * (pending-store.contract.test.ts), pero no valida los datos sueltos.
 */
export function memoryPendingStore(clock: Clock): PendingStore {
  const rows = new Map<string, StoredPending>();
  /** Copia lo que entra y lo que sale: cambiarlo afuera no cambia lo guardado. */
  const save = (pending: StoredPending) => {
    rows.set(pending.id, structuredClone(pending));

    return structuredClone(pending);
  };
  const saveIfDone = (outcome: PendingOutcome) => {
    if (outcome.kind === 'done') {
      save(outcome.pending);
    }

    return structuredClone(outcome);
  };
  const readAll = () => [...rows.values()].map((pending) => structuredClone(asRead(pending, clock.now())));

  return {
    create: async (pending) => save(newPending(pending, randomUUID(), clock.now())),
    async emptyClosed() {
      const now = clock.now();
      const ids = idsToEmpty([...rows.values()], now);

      ids.forEach((id) => save(emptied(rows.get(id)!, now)));

      return ids.length;
    },
    find: async (id) => readAll().find((pending) => pending.id === id),
    list: async () => readAll().filter(isInQueue).sort(oldestFirst),
    record: async (ref, event) =>
      saveIfDone(decideEvent(rows.get(ref.id), ref, event, [...rows.values()], clock.now())),
    take: async (ref, solicitud) => saveIfDone(decideTake(rows.get(ref.id), ref, solicitud, clock.now())),
  };
}
