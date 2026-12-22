import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach } from 'vitest';

/**
 * Cada test del archivo con su carpeta de datos: uno que deja una venta sin confirmar no frena, ni hace esperar, al que
 * emite la misma después. Van adentro del HOME temporal del setup, que las borra.
 */
export function useFreshDataDirectory(): void {
  beforeEach(() => {
    process.env.ARCLI_CONFIG_DIR = mkdtempSync(join(process.env.HOME!, 'datos-'));
  });
}
