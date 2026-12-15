import { describe, expect, it, vi } from 'vitest';

import { bold, colorize, stripAnsi, visibleWidth } from '../../primitives/text';
import { alignCells, formatTableRows } from '../tableRows';

describe('formatTableRows', () => {
  it('alinea cada columna con la más ancha, incluido el encabezado, y deja la última sin rellenar', () => {
    expect(
      formatTableRows(
        ['CÓDIGO', 'PAÍS'],
        [
          ['203', 'BRASIL'],
          ['212', 'ESTADOS UNIDOS'],
        ],
      ),
    ).toEqual({
      header: 'CÓDIGO  PAÍS',
      rows: ['203     BRASIL', '212     ESTADOS UNIDOS'],
    });
  });

  it('una columna con align end va a la derecha, con su título', () => {
    expect(
      formatTableRows(
        ['Número', 'Total'],
        [
          ['1', '$ 242.000'],
          ['2', '$ 9.800'],
        ],
        { align: ['start', 'end'] },
      ),
    ).toEqual({
      header: 'Número      Total',
      rows: ['1       $ 242.000', '2         $ 9.800'],
    });
  });

  it('los colores no cuentan para el ancho', () => {
    const { rows } = formatTableRows(['CUIT', 'PAÍS'], [[colorize('55000002126', 'muted'), 'ESTADOS UNIDOS']]);

    expect(stripAnsi(rows[0] ?? '')).toBe('55000002126  ESTADOS UNIDOS');
  });

  it('con color, el encabezado sale en negrita y las filas no', () => {
    vi.stubEnv('NO_COLOR', '');
    vi.stubEnv('FORCE_COLOR', '1');

    try {
      const { header, rows } = formatTableRows(['CÓDIGO', 'PAÍS'], [['203', 'BRASIL']]);

      expect(header).toBe(bold('CÓDIGO  PAÍS'));
      expect(header).not.toBe('CÓDIGO  PAÍS');
      expect(rows).toEqual(['203     BRASIL']);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('alignCells', () => {
  it('mide el ancho visible: un nombre en chino ocupa dos columnas por letra y una tilde NFD, ninguna', () => {
    const rows = alignCells([
      ['東京商事', '$ 1'],
      ['José'.normalize('NFD'), '$ 10'],
      ['ACME', '$ 100'],
    ]);

    // La primera columna mide 8 (los cuatro caracteres chinos): los importes empiezan todos en la columna 10.
    expect(rows.map((row) => visibleWidth(row.slice(0, row.indexOf('$'))))).toEqual([10, 10, 10]);
    expect(rows.map((row) => visibleWidth(row))).toEqual([13, 14, 15]);
  });

  it('con width recorta la columna shrink con … y el resto queda entero', () => {
    const rows = alignCells(
      [
        ['00001', 'Compañía Internacional del Atlántico Sur', '$ 1.500'],
        ['00002', 'ACME', '$ 9'],
      ],
      { align: ['start', 'start', 'end'], shrink: 1, width: 30 },
    );

    expect(rows).toEqual(['00001  Compañía Inte…  $ 1.500', '00002  ACME                $ 9']);
    expect(rows.map((row) => visibleWidth(row))).toEqual([30, 30]);
  });

  it('lo que igual no entra se recorta al final de la fila', () => {
    const [row = ''] = alignCells([['00001', 'ACME', '$ 1.500']], { shrink: 1, width: 12 });

    expect(visibleWidth(row)).toBeLessThanOrEqual(12);
    expect(row).toMatch(/^00001 {2}A.*…$/);
  });

  it('con stretch reparte lo que sobra a los dos lados del separador; una celda vacía al final no deja separador', () => {
    expect(
      alignCells(
        [
          ['a', 'b'],
          ['a', ''],
        ],
        { gap: ' · ', stretch: true, width: 9 },
      ),
    ).toEqual(['a   ·   b', 'a']);
  });
});
