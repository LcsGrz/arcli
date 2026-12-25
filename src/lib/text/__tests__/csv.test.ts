import { describe, expect, it } from 'vitest';

import { readCsv } from '../csv';

describe('readCsv', () => {
  it.each([
    ['LF', 'a;b\n1;2\n'],
    ['CRLF', 'a;b\r\n1;2\r\n'],
    ['sin salto al final', 'a;b\n1;2'],
    ['con BOM', '\uFEFFa;b\n1;2\n'],
    ['BOM y comillas en la primera', '\uFEFF"a";"b"\r\n"1";"2"\r\n'],
  ])('%s: las mismas celdas', (_name, text) => {
    expect(readCsv(text)).toEqual([
      { cells: ['a', 'b'], line: 1 },
      { cells: ['1', '2'], line: 2 },
    ]);
  });

  it('entre comillas, el `;` y las comillas dobles son parte del dato', () => {
    const [row] = readCsv('"PEREZ; HIJOS";"BAR ""EL SOL""";fin\n');

    expect(row?.cells).toEqual(['PEREZ; HIJOS', 'BAR "EL SOL"', 'fin']);
  });

  it('las celdas vacías quedan, también la última', () => {
    const rows = readCsv('a;;c;\n;;;\n');

    expect(rows.map(({ cells }) => cells)).toEqual([
      ['a', '', 'c', ''],
      ['', '', '', ''],
    ]);
  });

  it('una línea en blanco no es una fila, pero cuenta para el número de las que siguen', () => {
    expect(readCsv('a\n\nb\n')).toEqual([
      { cells: ['a'], line: 1 },
      { cells: ['b'], line: 3 },
    ]);
  });

  it('un archivo vacío no tiene filas', () => {
    expect(readCsv('')).toEqual([]);
  });

  it('unas comillas en el medio de un nombre, o sin cerrar, son parte del dato y no arrastran lo que sigue', () => {
    expect(readCsv('1;BAR "EL SOL";2\n1;"EL SOL;2\n1;"EL SOL" SRL;2\nfin;;\n').map(({ cells }) => cells)).toEqual([
      ['1', 'BAR "EL SOL"', '2'],
      ['1', '"EL SOL', '2'],
      ['1', '"EL SOL" SRL', '2'],
      ['fin', '', ''],
    ]);
  });
});
