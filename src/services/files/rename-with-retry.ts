import { renameSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';

export interface RenameRetry {
  /** Cuántas veces se prueba en total, la primera incluida. */
  readonly attempts: number;
  /** La espera entre un intento y el siguiente; después del último no se espera. */
  readonly pauseMs: number;
  /** Si con este error vale la pena volver a probar. Sin definir, con cualquiera. */
  readonly retries?: (error: NodeJS.ErrnoException) => boolean;
}

/**
 * `renameSync` que vuelve a probar: en Windows un antivirus u otro programa que tiene abierto el archivo un momento
 * hace fallar el rename (`EPERM`, `EBUSY`). Un error que no se reintenta, o el del último intento, sale tal cual.
 */
export async function renameWithRetry(from: string, to: string, retry: RenameRetry): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameSync(from, to);

      return;
    } catch (error) {
      if (attempt >= retry.attempts || retry.retries?.(error as NodeJS.ErrnoException) === false) {
        throw error;
      }
    }

    await pause(retry.pauseMs);
  }
}
