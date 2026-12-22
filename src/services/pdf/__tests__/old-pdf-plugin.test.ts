import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { hasOldPdfPlugin, readOldPdfPlugin, removeOldPdfPlugin } from '../old-pdf-plugin';

let root = '';
let path = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'arcli-plugin-viejo-'));
  path = join(root, 'pdf');
});

afterEach(() => rmSync(root, { force: true, recursive: true }));

function fill(folder: string, bytes: number): void {
  mkdirSync(join(folder, 'browsers', 'chrome'), { recursive: true });
  writeFileSync(join(folder, 'browsers', 'chrome', 'binario'), Buffer.alloc(bytes));
}

describe('el plugin de PDF de antes', () => {
  it('si no está, no hay nada que medir ni que borrar', () => {
    expect(hasOldPdfPlugin(path)).toBe(false);
    expect(readOldPdfPlugin(path)).toEqual({ path });
    expect(() => removeOldPdfPlugin(path)).not.toThrow();
  });

  it('mide y borra la carpeta y lo que dejó una reinstalación cortada, y nada más', () => {
    fill(path, 1000);
    fill(`${path}.nuevo`, 200);
    fill(`${path}.anterior`, 30);
    fill(join(root, 'otro'), 4);

    expect(readOldPdfPlugin(path)).toEqual({ bytes: 1230, path });

    removeOldPdfPlugin(path);

    expect([path, `${path}.nuevo`, `${path}.anterior`].some((folder) => existsSync(folder))).toBe(false);
    expect(existsSync(join(root, 'otro', 'browsers', 'chrome', 'binario'))).toBe(true);
  });

  it('una reinstalación cortada sola también cuenta', () => {
    fill(`${path}.nuevo`, 5);

    expect(hasOldPdfPlugin(path)).toBe(true);
    expect(readOldPdfPlugin(path).bytes).toBe(5);
  });

  // En Windows crear un enlace pide permisos de administrador.
  it.skipIf(process.platform === 'win32')('no sigue los enlaces de la carpeta, al medir ni al borrar', () => {
    fill(join(root, 'afuera'), 1_000_000);
    fill(path, 1);
    symlinkSync(join(root, 'afuera'), join(path, 'enlace'));

    expect(readOldPdfPlugin(path).bytes).toBeLessThan(1000);

    removeOldPdfPlugin(path);

    expect(existsSync(join(root, 'afuera', 'browsers', 'chrome', 'binario'))).toBe(true);
  });
});
