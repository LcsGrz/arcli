import { describe, expect, it, vi } from 'vitest';

import { bold, colorize, stripAnsi } from '../../primitives/text';
import { formatTableRows } from '../tableRows';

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
