import { describe, expect, it } from 'vitest';

import { readSheet, unzip } from '../../../testing/read-xlsx';
import { type SheetCell, writeXlsx } from '../xlsx';
import { isZip } from '../zip';

const sheetOf = (titles: readonly string[], ...rows: ReadonlyArray<ReadonlyArray<SheetCell | undefined>>) =>
  unzip(writeXlsx('Hoja', titles, rows))['xl/worksheets/sheet1.xml'] ?? '';
const text = (value: string): SheetCell => ({ kind: 'text', text: value });

describe('writeXlsx', () => {
  it('es un ZIP con la hoja y su nombre, y el mismo contenido da el mismo archivo', () => {
    const file = writeXlsx('Clientes', ['Nombre'], [[text('Ana')]]);

    expect(isZip(file)).toBe(true);
    expect(unzip(file)['xl/workbook.xml']).toContain('<sheet name="Clientes"');
    expect(writeXlsx('Clientes', ['Nombre'], [[text('Ana')]]).equals(file)).toBe(true);
  });

  it('los títulos quedan fijos y con filtro sobre toda la lista, también pasada la columna Z', () => {
    const titles = Array.from({ length: 28 }, (_, index) => `T${index}`);
    const sheet = sheetOf(titles, titles.map(text));

    expect(sheet).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
    expect(sheet).toContain('<autoFilter ref="A1:AB2"/>');
    expect(sheet).toContain('<c r="Z2"');
    expect(sheet).toContain('<c r="AA2"');
  });

  it.each([
    ['19000301', 61],
    ['20240229', 45_351],
    ['20261231', 46_387],
  ])('el %s es el día %i de Excel', (day, serial) => {
    expect(readSheet(writeXlsx('Hoja', ['Fecha'], [[{ day, kind: 'date' }]]))[1]).toEqual({ A2: `fecha ${serial}` });
  });

  it('saca los caracteres de control que rompen el archivo y deja el tabulador y el salto de línea', () => {
    expect(readSheet(writeXlsx('Hoja', ['Nota'], [[text('a\u0000\u0008\u001f\uffffb\tc\nd')]]))[1]).toEqual({
      A2: 'texto ab\tc\nd',
    });
  });

  it('el ancho sigue a lo más largo de la columna, con un tope', () => {
    const widths = [
      ...sheetOf(['A', 'B', 'C'], [text('x'.repeat(20)), text('x'.repeat(500)), undefined]).matchAll(/ width="(\d+)"/g),
    ];

    expect(widths.map(([, width]) => width)).toEqual(['21', '60', '4']);
  });
});
