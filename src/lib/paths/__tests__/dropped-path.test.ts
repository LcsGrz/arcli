import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

import { expandTypedPath, normalizeDroppedPath } from '../dropped-path';

describe('expandTypedPath', () => {
  it.each([
    ['~', homedir()],
    ['~/Mis archivos/a.json', join(homedir(), 'Mis archivos/a.json')],
    // En Windows, `~\\a.json`.
    [`~${sep}a.json`, join(homedir(), 'a.json')],
    ['"~/a.json"', join(homedir(), 'a.json')],
    ["'/tmp/Mis archivos/a.json'", '/tmp/Mis archivos/a.json'],
    // La terminal ya sacó los escapes: esta barra es parte del nombre.
    ['/tmp/Mis\\ archivos/a.json', '/tmp/Mis\\ archivos/a.json'],
    ['~ana/a.json', '~ana/a.json'],
    ['a.json', 'a.json'],
  ])('%s', (value, expected) => {
    expect(expandTypedPath(value)).toBe(expected);
  });
});

describe('normalizeDroppedPath', () => {
  it.each([
    ['/Users/ana/Mis\\ archivos/arcli.crt ', '/Users/ana/Mis archivos/arcli.crt'],
    ["'/Users/ana/Mis archivos/arcli.crt'", '/Users/ana/Mis archivos/arcli.crt'],
    ['"/Users/ana/arcli.crt"', '/Users/ana/arcli.crt'],
    ['  /tmp/arcli.crt  ', '/tmp/arcli.crt'],
  ])('cleans %s', (input, expected) => {
    expect(normalizeDroppedPath(input, 'darwin')).toBe(expected);
  });

  it('expands ~', () => {
    expect(normalizeDroppedPath('~/Descargas/arcli.crt', 'darwin')).toBe(join(homedir(), 'Descargas/arcli.crt'));
  });

  it('keeps backslashes as separators on Windows', () => {
    expect(normalizeDroppedPath('C:\\Users\\ana\\arcli.crt', 'win32')).toBe('C:\\Users\\ana\\arcli.crt');
  });
});
