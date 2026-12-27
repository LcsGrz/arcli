import {
  closeSync,
  constants,
  fchmodSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { fieldsOf } from '../../lib/objects/fields-of';

const OWNER_ONLY = 0o600;

/**
 * Un registro nuevo, solo para el dueño: pisa el anterior y no pasa de `maxBytes`. Al llegar vuelve a empezar, con la
 * primera línea y un aviso: lo último es lo que hace falta para ver un error. Lo que no se puede escribir se pierde sin
 * cortar nada.
 *
 * @internal Exportado para los tests.
 */
export function openCappedLog(path: string, maxBytes: number): (line: string) => void {
  mkdirSync(dirname(path), { mode: 0o700, recursive: true });

  const file = openSync(path, 'w', OWNER_ONLY);
  let first: string | undefined;
  let size = 0;

  if (process.platform !== 'win32') {
    try {
      // Uno que ya estaba conserva sus permisos: se fijan antes de escribir.
      fchmodSync(file, OWNER_ONLY);
    } catch (error) {
      closeSync(file);
      throw error;
    }
  }

  function append(text: string): void {
    size += writeSync(file, text, size);
  }

  return (line) => {
    const text = `${line}\n`;

    try {
      if (size + Buffer.byteLength(text) > maxBytes) {
        ftruncateSync(file, 0);
        size = 0;
        append(`${first ?? ''}(se borró lo anterior: el archivo llegó a su tope)\n`);
      }

      first ??= text;
      append(text);
    } catch {
      // Disco lleno: el registro no puede cortar lo que se está haciendo.
    }
  };
}

/**
 * Suma líneas a un registro que sigue de una corrida a la otra, solo para el dueño. Al pasar de `maxBytes` se queda con
 * la última mitad.
 */
export function appendCappedLog(path: string, lines: readonly string[], maxBytes: number): void {
  const added = `${lines.join('\n')}\n`;
  // Abierto una sola vez, para leer y escribir el mismo archivo. Sin O_APPEND: en Windows no deja truncar.
  const file = openSync(path, constants.O_RDWR | constants.O_CREAT, OWNER_ONLY);

  try {
    const saved = readFileSync(file);

    if (saved.byteLength + Buffer.byteLength(added) <= maxBytes) {
      writeSync(file, added, saved.byteLength);

      return;
    }

    const last = saved.subarray(-Math.floor(maxBytes / 2)).toString('utf8');

    ftruncateSync(file, 0);
    // Desde la primera línea entera.
    writeSync(file, `${last.slice(last.indexOf('\n') + 1)}${added}`, 0);
  } finally {
    closeSync(file);
  }
}

const SESSION_LOG = /^debug-(\d+)\.log$/;

/** Si el proceso sigue abierto. Sin permiso para preguntar, es de otro usuario y está. */
function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return fieldsOf(error).code === 'EPERM';
  }
}

/**
 * El registro de esta sesión, con el número de su proceso en el nombre: dos abiertas a la vez no se pisan. Antes borra
 * los de las que ya cerraron, así no se juntan.
 */
export function openSessionLog(
  folder: string,
  maxBytes: number,
  pid = process.pid,
): { readonly path: string; readonly write: (line: string) => void } {
  const path = join(folder, `debug-${pid}.log`);
  const write = openCappedLog(path, maxBytes);

  for (const name of readdirSync(folder)) {
    const owner = Number(SESSION_LOG.exec(name)?.[1] ?? pid);

    if (owner !== pid && !isRunning(owner)) {
      try {
        rmSync(join(folder, name));
      } catch {
        // Lo borra la próxima.
      }
    }
  }

  return { path, write };
}
