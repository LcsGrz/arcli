import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { repoDir } from './paths.mjs';

/** El nombre de una grabacion a partir de su GIF o su `.cast` (`/assets/demo/consultar.gif` es `consultar`). */
export const castName = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');

/** Columnas, filas y duracion en segundos de un asciicast v2: lo que el sitio necesita antes de bajarlo. */
export function castInfo(text) {
  const lines = text.trim().split('\n');
  const { height, width } = JSON.parse(lines[0]);
  const [duration] = JSON.parse(lines[lines.length - 1]);

  return { cols: width, duration, rows: height };
}

/** Las grabaciones de `docs/assets/demo`, por nombre. */
export function readCasts(folder = join(repoDir, 'docs/assets/demo')) {
  const files = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.cast')) : [];

  return Object.fromEntries(files.map((name) => [castName(name), castInfo(readFileSync(join(folder, name), 'utf8'))]));
}
