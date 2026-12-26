import { closeSync, fchmodSync, ftruncateSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

const OWNER_ONLY = 0o600;

/**
 * Un registro nuevo, solo para el dueño: pisa el anterior y no pasa de `maxBytes`. Al llegar vuelve a empezar, con la
 * primera línea y un aviso: lo último es lo que hace falta para ver un error. Lo que no se puede escribir se pierde sin
 * cortar nada.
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
