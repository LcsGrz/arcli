import { setTimeout } from 'node:timers/promises';

import { LocalDataError } from '../../modules/local-data/local-data-error';

import { isSqliteDatabaseMoved } from './sqlite-errors';

/**
 * Cuánto se sigue reintentando una unidad de escritura con la base tomada por otro proceso, en ms, contado desde el
 * primer intento (ARQ-31). Antes eran 3 intentos fijos, y no alcanzaban: entre varios procesos que esperan no hay orden
 * de llegada, así que cada intento es azar y perder los 3 pasaba. En el CI de Windows (#333, Node 24, 8 procesos × 100
 * guardados) un guardado salió `locked` con `BEGIN IMMEDIATE` esperando 5,077 s en 27 pedidos (unos 190 ms por vuelta
 * de `BUSY_SLICE_MS`, no 10). Con 30 s entran unos 6 intentos de 5 s: si perder uno tiene probabilidad p, perder todos
 * pasa de p³ a p⁶. Un intento que empieza antes de los 30 s termina igual: el peor caso es 30 s más lo que dure ese.
 *
 * @internal Exportado para los tests.
 */
export const WRITE_RETRY_BUDGET_MS = 30_000;

/**
 * La pausa entre intentos, al azar en este rango (ms). Sin ella, los procesos que esperan vuelven a pedir la base todos
 * juntos y uno puede perder siempre (Windows, CI del 26/11: un guardado de 8 procesos × 100 salió `locked` tras los 3).
 *
 * @internal Exportado para los tests.
 */
export const RETRY_PAUSE_MS = { max: 300, min: 50 } as const;

/**
 * Cuántas veces se corre la unidad si cada vez encuentra la base movida por otro (ARQ-37): las mismas que se vuelve a
 * mirar una base que otro movió entre mirarla y abrirla (`VANISHED_ATTEMPTS` en database-file.ts).
 *
 * @internal Exportado para los tests.
 */
export const MOVED_ATTEMPTS = 3;

/** Salvo `onRetry`, todo solo para tests: producción usa los valores por defecto. */
export interface WriteRetryOptions {
  /**
   * La base está tomada y se va a volver a intentar, antes de la pausa: el primer momento en que el proceso no está
   * bloqueado por SQLite, para avisar que se espera (LIBRO-1). Un error suyo se ignora.
   */
  readonly onRetry?: () => void;
  /** Solo tests: la espera, sin esperar de verdad. */
  readonly pause?: (ms: number) => Promise<unknown>;
  /** Solo tests: de 0 (incluido) a 1 (excluido), como `Math.random`. */
  readonly random?: () => number;
  /**
   * Solo tests: el reloj del presupuesto, en ms. Por defecto `performance.now`, que no retrocede: con `Date.now`, un
   * cambio de hora del sistema hacia atrás alargaría el presupuesto sin tope. Uno que no avanza reintenta para siempre.
   */
  readonly now?: () => number;
  /**
   * Solo tests: otro presupuesto que `WRITE_RETRY_BUDGET_MS`, para no esperar 30 s con la base tomada. Finito y no
   * negativo; 0 es sin reintentos.
   */
  readonly budgetMs?: number;
}

/**
 * Corre la unidad de escritura entera y, si falla con `LocalDataError('locked')`, la vuelve a correr mientras no
 * pasaron `WRITE_RETRY_BUDGET_MS` desde el primer intento; pasado eso, sale el `locked` del último. Cualquier otro
 * error sale enseguida. Cada intento ya esperó hasta 5 s por sentencia en el driver, de a vueltas cortas
 * (`BUSY_SLICE_MS`, ARQ-30); entre uno y otro hay además una pausa al azar (`RETRY_PAUSE_MS`), sin bloquear el proceso,
 * para que los que esperan no vuelvan a la vez. Es solo para la base local: una emisión a ARCA nunca se reintenta así.
 *
 * Una base que otro movió después de abrirla (SQLITE_READONLY_DBMOVED, `isSqliteDatabaseMoved`: restaurar apartó la
 * que esta tenía abierta) también se vuelve a correr, enseguida y sin contar el presupuesto, hasta `MOVED_ATTEMPTS`
 * veces en total: el intento siguiente abre la que quedó (ARQ-37). Después sale como vino: `read-only`, o `unavailable`
 * con el 6922 (SQLITE_IOERR_VNODE) del SQLite de Apple, que usa bun en macOS.
 */
export async function withWriteRetry<T>(
  unit: () => Promise<T> | T,
  {
    budgetMs = WRITE_RETRY_BUDGET_MS,
    now = () => performance.now(),
    onRetry,
    pause = setTimeout,
    random = Math.random,
  }: WriteRetryOptions = {},
): Promise<T> {
  if (!Number.isFinite(budgetMs) || budgetMs < 0) {
    throw new RangeError(`El presupuesto del reintento tiene que ser un número finito de ms, 0 o más: ${budgetMs}.`);
  }

  const started = now();
  let moved = 0;

  for (;;) {
    try {
      return await unit();
    } catch (error) {
      if (isSqliteDatabaseMoved(error) && (moved += 1) < MOVED_ATTEMPTS) {
        continue;
      }

      if (!(error instanceof LocalDataError) || error.reason !== 'locked' || now() - started >= budgetMs) {
        throw error;
      }
    }

    try {
      onRetry?.();
    } catch {
      // Es un aviso: no cambia el reintento.
    }

    await pause(Math.round(RETRY_PAUSE_MS.min + random() * (RETRY_PAUSE_MS.max - RETRY_PAUSE_MS.min)));
  }
}
