import { win32 } from 'node:path';

/**
 * Un programa de Windows por su ruta: por el nombre solo, Windows busca primero en la carpeta actual y correría uno que
 * esté ahí. `env`, las variables del proceso.
 */
export const windowsProgram = (env: Readonly<Record<string, string | undefined>>, ...path: readonly string[]): string =>
  win32.join(env['SystemRoot'] ?? 'C:\\Windows', ...path);
