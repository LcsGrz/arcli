import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderKeyValueRows, resolveKeyValueLabelWidth } from '../renderKeyValue';
import { colorize, stripAnsi, toneText } from '../text';

describe('renderKeyValueRows', () => {
  it('alinea los valores en una columna, con la etiqueta más larga si no se pasa ancho', () => {
    const lines = renderKeyValueRows([
      ['CUIT', '20-33333333-4'],
      ['Punto de venta', 3],
    ]).map(stripAnsi);

    expect(lines).toEqual(['CUIT            20-33333333-4', 'Punto de venta  3']);
  });

  it('alinea la columna con etiquetas con emoji, CJK o é NFD', () => {
    const lines = renderKeyValueRows([
      ['🧾 Total', '1'],
      ['東京', '2'],
      ['Razén', '3'],
    ]).map(stripAnsi);

    expect(lines).toEqual(['🧾 Total  1', '東京      2', 'Razén     3']);
  });

  it('sangra las filas y no muestra las que no tienen valor', () => {
    const lines = renderKeyValueRows(
      [
        ['Alias', ''],
        ['CUIT', '20-11111111-2'],
        ['Fecha', undefined],
        ['Nota', null],
        ['Cero', 0],
      ],
      { indent: 2 },
    ).map(stripAnsi);

    expect(lines).toEqual(['  CUIT  20-11111111-2', '  Cero  0']);
  });
});

describe('renderKeyValueRows: el tono de la etiqueta lo pone el panel', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const rows = [
    ['CUIT', '20-33333333-4'],
    ['Punto de venta', 3],
  ] as const;

  it('en una ficha, por defecto, atenúa las etiquetas', () => {
    vi.stubEnv('FORCE_COLOR', '1');

    expect(renderKeyValueRows(rows)[0]).toBe(`${colorize('CUIT          ', 'muted')}  20-33333333-4`);
  });

  it('en el comprobante las deja en negrita', () => {
    vi.stubEnv('FORCE_COLOR', '1');

    expect(renderKeyValueRows(rows, { panel: 'ticket' })[0]).toBe(
      `${toneText('CUIT          ', 'neutral')}  20-33333333-4`,
    );
  });

  it('sin color, la ficha y el comprobante salen iguales, byte a byte', () => {
    vi.stubEnv('NO_COLOR', '1');

    expect(renderKeyValueRows(rows)).toEqual(renderKeyValueRows(rows, { panel: 'ticket' }));
    expect(renderKeyValueRows(rows)).toEqual(['CUIT            20-33333333-4', 'Punto de venta  3']);
  });
});

describe('resolveKeyValueLabelWidth', () => {
  it('usa la misma proporción del panel en todas las pantallas del mismo ancho', () => {
    expect(resolveKeyValueLabelWidth('standard', [['CUIT', '']])).toBe(
      resolveKeyValueLabelWidth('standard', [['Punto de venta', '']]),
    );
  });

  it('no corta una etiqueta más larga que la columna', () => {
    const label = 'Una etiqueta bastante más larga que la columna';

    expect(resolveKeyValueLabelWidth('standard', [[label, '']])).toBe(label.length);
  });
});
