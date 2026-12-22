import { rmSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';

const ATTEMPTS = 10;
const PAUSE_MS = 100;
const BUSY = new Set(['EBUSY', 'ENOTEMPTY', 'EPERM']);

/**
 * Borra una carpeta temporal de un test. En Windows, un proceso recién cortado puede seguir usándola un momento
 * (EBUSY, EPERM): se reintenta. A mano y no con `maxRetries` de `rmSync`, que bun no implementa.
 */
export async function removeFolder(folder: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      rmSync(folder, { force: true, recursive: true });

      return;
    } catch (error) {
      if (attempt >= ATTEMPTS || !BUSY.has(String((error as NodeJS.ErrnoException).code))) throw error;
      await pause(PAUSE_MS);
    }
  }
}
