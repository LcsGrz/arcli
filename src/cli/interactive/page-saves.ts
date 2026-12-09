import { setTimeout as delay } from 'node:timers/promises';

import type { LookedUpVoucherPage, SavedFromArca } from '../../modules/vouchers/voucher-lookup';
import { LOCAL_RECORDS_WAITING_TEXT } from '../local-records';

import { waitForArca } from './arca-wait';

/**
 * Cuanto se espera el guardado de una tanda de "cargar mas" antes de mostrarla, en ms. Con la base libre guardar tarda
 * unos ms: la tanda llega con la leyenda completa, como siempre. Con la base tomada por otro ARCLI se muestra igual y
 * la lista se redibuja cuando termina de guardar. Menos que lo que se nota (unos 200 ms), con el intento corto de la
 * base (`responsive`, unos 50 ms) adentro.
 */
const SAVE_GRACE_MS = 50;

/**
 * Lo de cada tanda de "cargar mas" del selector, que se guarda despues de mostrarla (`LookedUpVoucherPage.save`): con
 * la base tomada por otro ARCLI, la lista no espera al guardado.
 */
interface PageSaves {
  /** Guarda lo de `page` despues del redibujo que la trae, detras de los anteriores: de a uno y en orden. */
  later(page: LookedUpVoucherPage): void;
  /** El guardado que sigue pendiente, si hay: para redibujar la lista cuando termina. */
  pending(): Promise<void> | undefined;
  /** Espera el pendiente a lo sumo `SAVE_GRACE_MS`. */
  briefly(): Promise<void>;
  /** Los que terminaron desde la ultima vez, en orden, para sumarlos a la leyenda y avisar. */
  take(): SavedFromArca[];
  /**
   * Al salir del selector, espera el pendiente con su spinner: si no, saldria de ARCLI sin avisar si no se pudo guardar.
   * Ctrl+C deja de esperarlo (sigue mientras ARCLI este abierto) y rechaza como un Ctrl+C en una pregunta.
   */
  finish(): Promise<void>;
}

export function pageSaves(): PageSaves {
  let saving: Promise<void> | undefined;
  const saved: SavedFromArca[] = [];

  return {
    async briefly() {
      if (saving) {
        await Promise.race([saving, delay(SAVE_GRACE_MS)]);
      }
    },
    async finish() {
      const pending = saving;

      if (pending) {
        await waitForArca(LOCAL_RECORDS_WAITING_TEXT, () => pending, { pending: true });
      }
    },
    later(page) {
      const next = (saving ?? Promise.resolve())
        // Despues del redibujo que trae la tanda: con la base tomada, el primer intento bloquea un poco.
        .then(() => new Promise((resolve) => setImmediate(resolve)))
        .then(async () => {
          // `save` nunca falla: lo que paso con la base vuelve como dato.
          saved.push(await page.save());
        })
        .finally(() => {
          if (saving === next) {
            saving = undefined;
          }
        });

      saving = next;
    },
    pending: () => saving,
    take: () => saved.splice(0),
  };
}
