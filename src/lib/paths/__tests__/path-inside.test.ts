import { posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';

import { pathInside } from '../path-inside';

describe('pathInside', () => {
  it.each([
    ['adentro', 'C:\\Users\\Ana\\claves\\a.key', 'claves\\a.key'],
    ['adentro, con otras mayúsculas', 'c:\\users\\ANA\\a.key', 'a.key'],
    ['afuera', 'C:\\certificados\\a.key', undefined],
    ['la carpeta de otra persona que empieza igual', 'C:\\Users\\Ana2\\a.key', undefined],
    ['otra unidad', 'D:\\claves\\a.key', undefined],
    ['una carpeta de red', '\\\\servidor\\claves\\a.key', undefined],
    ['la carpeta misma', 'C:\\Users\\Ana', undefined],
  ])('en Windows, %s', (_name, path, expected) => {
    expect(pathInside('C:\\Users\\Ana', path, win32)).toBe(expected);
  });

  it('un nombre que empieza con dos puntos está adentro', () => {
    expect(pathInside('/home/ana', '/home/ana/..clave', posix)).toBe('..clave');
    expect(pathInside('/home/ana', '/home/beto/clave', posix)).toBeUndefined();
  });
});
