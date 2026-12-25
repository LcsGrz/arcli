import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import { LocalDataError } from '../../modules/local-data/local-data-error';
import type { LocalSaveNotice } from '../../modules/local-data/local-save.presenter';
import { retryPendings } from '../../modules/pending/pending-retry';
import type { RetryResult } from '../../modules/pending/pending-retry.types';
import type { StoredPending } from '../../modules/pending/pending-store';
import { withCancellableQueries } from '../../services/arca/query-cancellation';
import { systemClock } from '../../services/time/system-clock';
import type { CliArcaRuntime } from '../arca-runtime';
import { createRetryGateways, recordEmitted, writeRetryReport } from '../commands/pending-retry.command.shared';
import { openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';
import type { GlobalCliOptions } from '../types';

import { loadScopeRuntime, openPendingScope, type PendingScope } from './pending-scope';
import { showAssistantError } from './show-assistant-error';

/*
 * Lo que el menú sabe de los pendientes: cuántos hay en el entorno activo y, una vez por entorno en la sesión, si los que
 * quedaron sin confirmar resultaron emitidos. Verifica en segundo plano, solo consulta (nunca manda) y no escribe nada:
 * lo que haya para decir se escribe con `flush`, cuando quien llama sabe que no hay una pregunta abierta. Uno emitido se
 * cierra en la cola recién ahí: si el proceso muere antes, la próxima vez se vuelve a verificar y se dice.
 */

export interface PendingWatch {
  /** Los del entorno activo en la última lectura; sin ninguno, nada. */
  readonly button: () => { readonly count: number; readonly verifying: boolean } | undefined;
  /** Deja de verificar y espera a que termine de guardar lo que ARCA ya confirmó. */
  readonly close: () => Promise<void>;
  /** Escribe lo que haya para decir, una sola vez, y después cierra en la cola los emitidos que dijo. */
  readonly flush: () => Promise<void>;
  /** Si `flush` tiene algo que escribir. */
  readonly hasNews: () => boolean;
  /** Vuelve a contar y, la primera vez que ve un entorno, empieza a verificar. Nunca falla. */
  readonly refresh: () => Promise<void>;
  /** Termina cuando no queda nada verificándose. */
  readonly settled: () => Promise<void>;
  /** Avisa cuando cambia lo que muestran `button` o `flush`. Devuelve como dejar de escuchar. */
  readonly subscribe: (listener: () => void) => () => void;
}

interface Issued {
  readonly environment: ArcliEnvironment;
  readonly result: RetryResult;
}

const keyOf = ({ cuit, environment }: PendingScope) => `${cuit} ${environment}`;

export function createPendingWatch(options: GlobalCliOptions): PendingWatch {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  const verifying = new Set<string>();
  const listeners = new Set<() => void>();
  const controller = new AbortController();
  const stopped = new Promise<void>((resolve) => {
    controller.signal.addEventListener('abort', () => resolve(), { once: true });
  });
  let issued: Issued[] = [];
  const damaged: LocalSaveNotice[] = [];
  /** Los que resultaron emitidos y siguen abiertos en la cola hasta que se digan, con su CAE: el botón no los cuenta. */
  const unsaid = new Map<string, string | undefined>();
  /** La cola que no se pudo leer por dañada: se dice una vez en la sesión. */
  let unreadable: unknown;
  let hasToldUnreadable = false;
  let current: string | undefined;
  let running: Promise<void> = Promise.resolve();

  const notify = () => listeners.forEach((listener) => listener());
  const countOf = (found: readonly StoredPending[]) => found.filter(({ id }) => !unsaid.has(id)).length;

  /** Si se emitió, lo guarda, lo cierra y lo anota para decirlo. */
  async function verify(
    { environment, pendings }: PendingScope,
    runtime: CliArcaRuntime,
    { id }: StoredPending,
  ): Promise<boolean> {
    // Otro pudo haberlo resuelto mientras se consultaban los anteriores.
    const pending = await pendings.store.find(id);

    if (pending?.estado !== 'sin-confirmar') {
      return false;
    }

    const [result] = await retryPendings([pending], {
      abandoned: stopped,
      // Sin cortar el login: se deja de esperar, pero termina y guarda su ticket.
      cancellable: (signal, run) => withCancellableQueries(AbortSignal.any([signal, controller.signal]), run),
      clock: systemClock,
      confirm: () => Promise.resolve(false),
      gateways: createRetryGateways(runtime, [pending]),
      records: openLocalVoucherRecords(runtime),
      runtime,
      shouldStop: () => controller.signal.aborted,
      store: pendings.store,
      verifyOnly: true,
    });

    if (!result || result.kind === 'sin-emitir') {
      return false;
    }

    // Dos iguales con el mismo número dan el mismo CAE mientras el primero no se cierra. El segundo queda como estaba:
    // cerrado el otro, al consultarlo resulta dudoso.
    if (result.cae !== undefined && [...unsaid.values()].includes(result.cae)) {
      return false;
    }

    issued.push({ environment, result });
    unsaid.set(result.pending.id, result.cae);

    return true;
  }

  function start(scope: PendingScope, unconfirmed: readonly StoredPending[]): void {
    let runtime: CliArcaRuntime | undefined;
    const key = keyOf(scope);

    try {
      runtime = loadScopeRuntime(options, scope);
    } catch {
      // Sin certificado no se puede consultar: quedan como están, y al emitirlos se dice por qué.
      return;
    }

    // Cambió entre que se leyó la cola y ahora: se verifican la próxima vez que se mire ese entorno.
    if (!runtime) {
      seen.delete(key);

      return;
    }

    verifying.add(key);
    running = running.then(async () => {
      for (const pending of unconfirmed) {
        if (controller.signal.aborted) {
          break;
        }

        // Lo que falla en uno (ARCA, la base) lo deja como estaba.
        const isIssued = await verify(scope, runtime, pending).catch(() => false);

        if (isIssued) {
          counts.set(key, await scope.pendings.store.list().then(countOf, () => 0));
          notify();
        }
      }

      damaged.push(...scope.pendings.takeNotices());
      verifying.delete(key);
      notify();
    });
  }

  return {
    button: () => {
      if (current === undefined) {
        return undefined;
      }

      const count = counts.get(current) ?? 0;

      return count > 0 ? { count, verifying: verifying.has(current) } : undefined;
    },
    close: () => {
      controller.abort();

      return running;
    },
    flush: async () => {
      writeLocalDataNotices(damaged.splice(0));

      const found = issued;

      issued = [];
      recordEmitted(found.map(({ result }) => result));

      for (const environment of new Set(found.map((item) => item.environment))) {
        const results = found.filter((item) => item.environment === environment).map(({ result }) => result);

        writeRetryReport(
          results.map((result) => ({ kind: 'reintentado', result })),
          environment,
          { title: results.length === 1 ? 'Ya estaba emitido' : 'Ya estaban emitidos' },
        );
      }

      const error = unreadable;

      unreadable = undefined;

      if (error) {
        await showAssistantError(error);
      }

      // Con el aviso escrito. Si no se puede cerrar (o ya lo cerró otro ARCLI), no pasa nada: se vuelve a verificar.
      for (const { result } of found) {
        if (result.kind === 'ya-emitido') {
          await result.close?.();
        }

        unsaid.delete(result.pending.id);
      }
    },
    hasNews: () => issued.length > 0 || damaged.length > 0 || unreadable !== undefined,
    refresh: async () => {
      let scope: PendingScope | undefined;

      // Sin CUIT o con la cola ilegible, el menú queda como siempre.
      try {
        scope = openPendingScope(options);
        const key = keyOf(scope);

        current = key;
        counts.delete(key);

        const found = await scope.pendings.store.list();

        damaged.push(...scope.pendings.takeNotices());
        counts.set(key, countOf(found));

        if (!seen.has(key)) {
          seen.add(key);

          const unconfirmed = found.filter(({ estado }) => estado === 'sin-confirmar');

          if (unconfirmed.length > 0 && !controller.signal.aborted) {
            start(scope, unconfirmed);
          }
        }
      } catch (error) {
        current = undefined;

        if (scope && !hasToldUnreadable && error instanceof LocalDataError && error.reason === 'damaged') {
          hasToldUnreadable = true;
          unreadable = toLocalDataAppError(error, 'read', { base: 'pendientes', environment: scope.environment });
        }
      }
    },
    settled: () => running,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}
