import { setTimeout } from 'node:timers/promises';

import { LocalDataError } from '../../modules/local-data/local-data-error';

/**
 * Cuánto se sigue reintentando una unidad de escritura con la base tomada por otro proceso, en ms, contado desde el
 * primer intento (ARQ-31). Antes eran 3 intentos fijos, y no alcanzaban: entre varios procesos que esperan no hay orden
 * de llegada, así que cada intento es azar y perder los 3 pasaba. En el CI de Windows (#333, Node 24, 8 procesos × 100
 * guardados) un guardado salió `locked` con `BEGIN IMMEDIATE` esperando 5,077 s en 27 pedidos (unos 190 ms por vuelta
 * de `BUSY_SLICE_MS`, no 10). Con 30 s entran unos 6 intentos de 5 s: si perder uno tiene probabilidad p, perder todos
 * pasa de p³ a p⁶. Un intento que empieza antes de los 30 s termina igual: el peor caso es 30 s más lo que dure ese.
 */
export const WRITE_RETRY_BUDGET_MS = 30_000;

/**
 * La pausa entre intentos, al azar en este rango (ms). Sin ella, los procesos que esperan vuelven a pedir la base todos
 * juntos y uno puede perder siempre (Windows, CI del 26/11: un guardado de 8 procesos × 100 salió `locked` tras los 3).
 */
export const RETRY_PAUSE_MS = { max: 300, min: 50 } as const;

export interface WriteRetryOptions {
  /** La espera; en los tests, sin esperar de verdad. */
  readonly pause?: (ms: number) => Promise<unknown>;
  /** De 0 (incluido) a 1 (excluido), como `Math.random`. */
  readonly random?: () => number;
  /** El reloj para el presupuesto, en ms; en los tests, uno falso. */
  readonly now?: () => number;
  /** Solo tests: otro presupuesto que `WRITE_RETRY_BUDGET_MS`, para no esperar 30 s con la base tomada. */
  readonly budgetMs?: number;
}

/**
 * Corre la unidad de escritura entera y, si falla con `LocalDataError('locked')`, la vuelve a correr mientras no
 * pasaron `WRITE_RETRY_BUDGET_MS` desde el primer intento; pasado eso, sale el `locked` del último. Cualquier otro
 * error sale enseguida. Cada intento ya esperó hasta 5 s por sentencia en el driver, de a vueltas cortas
 * (`BUSY_SLICE_MS`, ARQ-30); entre uno y otro hay además una pausa al azar (`RETRY_PAUSE_MS`), sin bloquear el proceso,
 * para que los que esperan no vuelvan a la vez. Es solo para la base local: una emisión a ARCA nunca se reintenta así.
 */
export async function withWriteRetry<T>(
  unit: () => Promise<T> | T,
  {
    budgetMs = WRITE_RETRY_BUDGET_MS,
    now = Date.now,
    pause = setTimeout,
    random = Math.random,
  }: WriteRetryOptions = {},
): Promise<T> {
  const started = now();

  for (;;) {
    try {
      return await unit();
    } catch (error) {
      if (!(error instanceof LocalDataError) || error.reason !== 'locked' || now() - started >= budgetMs) {
        throw error;
      }
    }

    await pause(Math.round(RETRY_PAUSE_MS.min + random() * (RETRY_PAUSE_MS.max - RETRY_PAUSE_MS.min)));
  }
}
