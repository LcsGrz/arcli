import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { openCappedLog } from '../capped-log';

let folder = '';

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'arcli-registro-'));
});
afterEach(() => rmSync(folder, { force: true, recursive: true }));

const read = (path: string) => readFileSync(path, 'utf8');

it('pisa el anterior y lo deja solo para el dueño', () => {
  const path = join(folder, 'debug.log');

  writeFileSync(path, 'de antes\n', { mode: 0o644 });

  const write = openCappedLog(path, 1000);

  write('uno');
  write('dos');

  expect(read(path)).toBe('uno\ndos\n');
  if (process.platform !== 'win32') {
    expect(statSync(path).mode & 0o777).toBe(0o600);
  }
});

it('crea la carpeta si falta', () => {
  const path = join(folder, 'nueva', 'debug.log');

  openCappedLog(path, 1000)('uno');

  expect(read(path)).toBe('uno\n');
});

it('al llegar al tope se queda con la primera línea y lo último', () => {
  const path = join(folder, 'debug.log');
  const write = openCappedLog(path, 200);

  write('inicio');
  for (let index = 0; index < 100; index += 1) {
    write(`paso ${index}`);
    expect(statSync(path).size).toBeLessThanOrEqual(200);
  }

  expect(read(path)).toMatch(/^inicio\n\(se borró lo anterior.*\)\n(?:paso \d+\n)*paso 99\n$/);
});
