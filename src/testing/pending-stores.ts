import { randomUUID } from 'node:crypto';

import type { Clock } from '../lib/time/clock';
import type { PendingEvent, PendingOutcome, PendingStore, StoredPending } from '../modules/pending/pending-store';
import {
  asRead,
  decideEvent,
  decideTake,
  emptied,
  findAlike,
  idsToEmpty,
  isInQueue,
  newPending,
  oldestFirst,
  scheduledOf,
} from '../modules/pending/pending-transitions';
import { nextInSeries } from '../modules/pending/scheduled-series';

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
      const stored = rows.get(outcome.pending.id)!;
      const next = nextInSeries(stored, outcome.pending, clock.now());

      save(outcome.pending);

      if (next && !rows.has(next.id)) {
        save(next);
      }
    }

    return structuredClone(outcome);
  };
  const readAll = () => [...rows.values()].map((pending) => structuredClone(asRead(pending, clock.now())));

  const decide: PendingStore['record'] = async (ref, event) =>
    decideEvent(rows.get(ref.id), ref, event, [...rows.values()], clock.now());

  return {
    check: async (ref, event) => (await decide(ref, event)).kind,
    create: async (pending) => save(newPending(pending, randomUUID(), clock.now())),
    async emptyClosed() {
      const now = clock.now();
      const ids = idsToEmpty([...rows.values()], now);

      ids.forEach((id) => save(emptied(rows.get(id)!, now)));

      return ids.length;
    },
    find: async (id) => readAll().find((pending) => pending.id === id),
    findAlike: async (keys) => structuredClone(findAlike([...rows.values()], keys, clock.now())),
    findByStart: async (start) => readAll().filter(({ id }) => id.startsWith(start)),
    list: async () => readAll().filter(isInQueue).sort(oldestFirst),
    listScheduled: async () => structuredClone(scheduledOf([...rows.values()], clock.now())),
    record: async (ref, event) => saveIfDone(await decide(ref, event)),
    take: async (ref, solicitud) => saveIfDone(decideTake(rows.get(ref.id), ref, solicitud, clock.now())),
  };
}

/** Lo que cambia el test en una operación: corre antes o después, y si lanza, la operación falla. */
export interface PendingStoreHooks {
  /** Ya guardado: para que pase algo entre guardar y mandar. */
  readonly afterCreate?: () => void;
  /** `attempt`, desde 1. */
  readonly beforeCreate?: (attempt: number) => void;
  readonly beforeRecord?: (event: PendingEvent) => void;
}

export interface ObservedPendingStore extends PendingStore {
  /** Cada operación que se pidió, en orden, también las que fallaron: `create`, `record emitido`. */
  readonly calls: readonly string[];
  /** Todas las filas, en el orden en que se crearon, también las cerradas, que `list` no muestra. */
  rows(): Promise<readonly StoredPending[]>;
}

/** `memoryPendingStore` que anota lo que se le pide, muestra todas sus filas y puede fallar. */
export function observedPendingStore(clock: Clock, hooks: PendingStoreHooks = {}): ObservedPendingStore {
  const store = memoryPendingStore(clock);
  const calls: string[] = [];
  const ids: string[] = [];

  return {
    ...store,
    calls,
    async create(pending) {
      calls.push('create');
      hooks.beforeCreate?.(calls.filter((call) => call === 'create').length);

      const created = await store.create(pending);

      ids.push(created.id);
      hooks.afterCreate?.();

      return created;
    },
    async record(ref, event) {
      calls.push(`record ${event.hecho}`);
      hooks.beforeRecord?.(event);

      return store.record(ref, event);
    },
    async rows() {
      const rows = await Promise.all(ids.map((id) => store.find(id)));

      return rows.filter((row) => row !== undefined);
    },
  };
}
