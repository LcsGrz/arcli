import { homedir } from 'node:os';
import { join, sep } from 'node:path';

/** Entre comillas simples o dobles, las dos iguales. */
const QUOTED = /^(['"]).*\1$/;

/**
 * Una ruta como la leen los flags, los argumentos y la config: sin las comillas que la envuelven y con `~` como la
 * carpeta personal, que la terminal no cambia entre comillas ni en `--exportar=~/x.csv`. Una `\` queda como está: la
 * terminal ya sacó los escapes, así que es parte del nombre.
 */
export function expandTypedPath(value: string): string {
  const path = QUOTED.test(value) ? value.slice(1, -1) : value;
  // En Windows, también `~\`.
  const isHome = path === '~' || path.startsWith('~/') || path.startsWith(`~${sep}`);

  return isHome ? join(homedir(), path.slice(1)) : path;
}

/**
 * Una ruta escrita o arrastrada a la terminal: macOS la pega con espacios escapados (`Mis\ archivos/a.crt `), VS Code
 * y Windows entre comillas (`'Mis archivos/a.crt'`), y a mano se escribe con `~`.
 */
export function normalizeDroppedPath(value: string, platform: NodeJS.Platform): string {
  const path = value.trim();
  // Entre comillas no hay escapes, y en Windows la barra invertida es el separador.
  const isEscaped = platform !== 'win32' && !QUOTED.test(path);

  return expandTypedPath(isEscaped ? path.replace(/\\(.)/g, '$1') : path);
}
