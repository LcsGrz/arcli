import type { Separator } from '@inquirer/core';
import { setTimeout as delay } from 'node:timers/promises';

import { createTaskQueue, type TaskQueue } from '../../lib/concurrency/task-queue';
import type { Back } from '../../modules/interactive/wizard';
import { describeLocalLookup, type LocalLookupScope } from '../../modules/local-data/local-save.presenter';
import type { LookedUpVoucherPage, SavedFromArca } from '../../modules/vouchers/voucher-lookup';
import type { VoucherRecordStore } from '../../modules/vouchers/voucher-record-store';
import { LOCAL_RECORDS_WAITING_TEXT, writeLocalDataNotices } from '../local-records';

import { waitForLocalSaves } from './arca-wait';
import { type Choice, chooseStepWhileLoading, type ListStepOptions, type LoadingResult } from './prompts';

/*
 * Lo que trae "Cargar más" del selector de comprobantes se guarda después de mostrarlo: con la base tomada por otro
 * ARCLI guardar puede tardar hasta unos 35 s y la lista no lo espera. Los guardados de una misma base (un CUIT y
 * entorno) van de a uno y en orden; los de bases distintas no se esperan entre sí. Si el último de una base dio
 * `locked`, el siguiente intenta una sola vez: si sigue tomada, avisa enseguida en vez de esperar otros 30 s. Salir del
 * selector (también con Ctrl+C) no los espera ni los corta: siguen mientras ARCLI esté abierto, y lo que pasó con la
 * base se avisa en la próxima pantalla que lo puede mostrar (el mismo selector si sigue abierto, otro selector o el
 * menú) y, al cerrar ARCLI, después de esperarlos, antes de la despedida.
 */

/**
 * Cuánto espera el selector el guardado de una tanda antes de redibujarla, en ms. El guardado arranca en esa espera:
 * con la base libre tarda unos ms y la tanda llega con la leyenda completa, como siempre. Con la base tomada, el primer
 * intento bloquea el proceso a lo sumo unos 50 ms (`responsive`) y la tanda se dibuja al vencer la espera; la lista se
 * redibuja otra vez cuando termina de guardar. Todo, menos que lo que se nota (unos 200 ms).
 */
const SAVE_GRACE_MS = 50;

/** El tipo, punto de venta y entorno del selector, para el texto de los avisos (nombra lo que no se pudo guardar). */
type NoticeScope = LocalLookupScope & { readonly fetched: NonNullable<LocalLookupScope['fetched']> };

/** Por base: la cola de sus guardados y si el último dio `locked`. */
interface BaseSaves {
  readonly queue: TaskQueue;
  locked: boolean;
}

const bases = new Map<string, BaseSaves>();
/** Los guardados que todavía no terminaron, de todos los selectores. */
const inFlight = new Set<Promise<void>>();
/** Lo que terminó cuando su selector ya estaba cerrado: se avisa en la próxima pantalla. */
const undelivered: Array<{ readonly report: SavedFromArca; readonly scope: NoticeScope }> = [];

function warn(report: SavedFromArca, scope: NoticeScope): void {
  writeLocalDataNotices(describeLocalLookup(report.local, scope));
}

/** Los avisos de guardados que terminaron con su selector cerrado. Sin nada pendiente, no escribe nada. */
export function showUndeliveredPageSaves(): void {
  for (const { report, scope } of undelivered.splice(0)) {
    warn(report, scope);
  }
}

/**
 * Al cerrar el asistente: espera lo que sigue guardándose (con su spinner, si tarda) y lo avisa. Ctrl+C acá corta
 * ARCLI como siempre, sin un segundo Ctrl+C: el guardado en curso no se confirma y lo traído se vuelve a pedir a ARCA
 * la próxima vez.
 */
export async function finishPageSaves(): Promise<void> {
  if (inFlight.size > 0) {
    await waitForLocalSaves(LOCAL_RECORDS_WAITING_TEXT, () => Promise.all([...inFlight]));
  }

  showUndeliveredPageSaves();
}

/** Lo que el selector usa de cada tanda de "cargar más" que se guarda después de mostrarla. */
interface PageSaves {
  /**
   * La base para las páginas (`lookupVoucherPage`): con la que abrió `open(false)` y, si el último guardado de esta base
   * dio `locked`, `saveAll` con la de `open(true)` (un solo intento).
   */
  readonly records: VoucherRecordStore;
  /** Guarda lo de `page` detrás de los anteriores. También después de `close`: avisa en la próxima pantalla. */
  later(page: LookedUpVoucherPage): void;
  /** Espera los guardados de este selector a lo sumo `SAVE_GRACE_MS`. */
  briefly(): Promise<void>;
  /**
   * Avisa lo que terminó de guardarse desde la última vez (también lo de selectores ya cerrados) y devuelve cuántos
   * guardó de este selector, para la leyenda.
   */
  showFinished(): number;
  /**
   * Con un guardado de este selector pendiente, la lista en pantalla hasta que termina (`loaded`) o se elige algo
   * (`answer`). Sin nada pendiente, `undefined`.
   */
  chooseWhileSaving<T>(
    message: string,
    choices: ReadonlyArray<Choice<T> | Separator>,
    defaultValue: Back | T | undefined,
    pageSize: number,
    options: ListStepOptions<T>,
  ): Promise<LoadingResult<T, void>> | undefined;
  /** El selector se cierra: lo terminado y no avisado se avisa ya; lo pendiente, en la próxima pantalla. */
  close(): void;
}

/**
 * Los guardados de las páginas de un selector. `base` identifica el archivo de la base (CUIT y entorno); `open` la
 * abre, con un solo intento o con los reintentos de siempre.
 */
export function pageSaves(
  scope: NoticeScope,
  base: { readonly key: string; readonly open: (singleAttempt: boolean) => VoucherRecordStore },
): PageSaves {
  const state = bases.get(base.key) ?? { locked: false, queue: createTaskQueue(1) };
  const patient = base.open(false);
  const once = base.open(true);

  bases.set(base.key, state);

  const pending = new Set<Promise<void>>();
  const finished: SavedFromArca[] = [];
  let open = true;
  const anyPending = () => (pending.size > 0 ? Promise.race(pending) : undefined);

  return {
    async briefly() {
      if (pending.size > 0) {
        await Promise.race([Promise.all(pending), delay(SAVE_GRACE_MS)]);
      }
    },
    chooseWhileSaving(message, choices, defaultValue, pageSize, options) {
      const saving = anyPending();

      return saving && chooseStepWhileLoading(message, choices, defaultValue, pageSize, saving, options);
    },
    close() {
      open = false;
      finished.splice(0).forEach((report) => warn(report, scope));
    },
    later(page) {
      const saved = state.queue
        .add(async () => {
          // Que quien llama arranque antes su espera (`briefly`): el primer intento con la base tomada bloquea un poco.
          await new Promise((resolve) => setImmediate(resolve));

          return page.save();
        })
        // `save` no falla; si algo lo hiciera, que no trabe la cola ni se pierda el aviso.
        .catch((): SavedFromArca => ({ local: { saveFailed: 'unexpected' }, savedFromArca: 0 }));
      const done: Promise<void> = saved.then((report) => {
        state.locked = report.local.saveFailed === 'locked';
        pending.delete(done);
        inFlight.delete(done);

        if (open) {
          finished.push(report);
        } else {
          undelivered.push({ report, scope });
        }
      });

      pending.add(done);
      inFlight.add(done);
    },
    records: { ...patient, saveAll: (records) => (state.locked ? once : patient).saveAll(records) },
    showFinished() {
      showUndeliveredPageSaves();

      return finished.splice(0).reduce((count, report) => {
        warn(report, scope);

        return count + report.savedFromArca;
      }, 0);
    },
  };
}
