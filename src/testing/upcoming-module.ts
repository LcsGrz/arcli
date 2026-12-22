import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect } from 'vitest';

/**
 * Un módulo que los tests piden antes de que exista (tests primero): sin él, el test falla diciendo cuál falta y no con
 * un error de import, que tiraría abajo el archivo entero. `path`, desde `src/`. Al implementarlo, va un import común.
 */
export async function upcomingModule<T>(path: string): Promise<T> {
  const file = resolve('src', path);

  expect(existsSync(file), `falta src/${path}`).toBe(true);

  return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as T;
}
