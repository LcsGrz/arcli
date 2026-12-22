import { describe, expect, it } from 'vitest';

import { upcomingModule } from '../../../testing/upcoming-module';

/** El lector de CSV con `;` (`src/lib/text/csv.ts`): las celdas de cada fila y la línea del archivo donde está. */
interface CsvModule {
  readonly readCsv: (text: string) => ReadonlyArray<{ readonly cells: readonly string[]; readonly line: number }>;
}

const readCsv = async (text: string) => (await upcomingModule<CsvModule>('lib/text/csv.ts')).readCsv(text);

describe('readCsv', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['LF', 'a;b\n1;2\n'],
    ['CRLF', 'a;b\r\n1;2\r\n'],
    ['sin salto al final', 'a;b\n1;2'],
    ['con BOM', '\uFEFFa;b\n1;2\n'],
    ['BOM y comillas en la primera', '\uFEFF"a";"b"\r\n"1";"2"\r\n'],
  ])('%s: las mismas celdas', async (_name, text) => {
    expect(await readCsv(text)).toEqual([
      { cells: ['a', 'b'], line: 1 },
      { cells: ['1', '2'], line: 2 },
    ]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('entre comillas, el `;` y las comillas dobles son parte del dato', async () => {
    const [row] = await readCsv('"PEREZ; HIJOS";"BAR ""EL SOL""";fin\n');

    expect(row?.cells).toEqual(['PEREZ; HIJOS', 'BAR "EL SOL"', 'fin']);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('las celdas vacías quedan, también la última', async () => {
    const rows = await readCsv('a;;c;\n;;;\n');

    expect(rows.map(({ cells }) => cells)).toEqual([
      ['a', '', 'c', ''],
      ['', '', '', ''],
    ]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('una línea en blanco no es una fila, pero cuenta para el número de las que siguen', async () => {
    expect(await readCsv('a\n\nb\n')).toEqual([
      { cells: ['a'], line: 1 },
      { cells: ['b'], line: 3 },
    ]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('un archivo vacío no tiene filas', async () => {
    expect(await readCsv('')).toEqual([]);
  });
});
