import { describe, expect, it } from 'vitest';

import { stripAnsi } from '../../primitives';
import { savedRecordLines } from '../savedRecordLines';

const lines = (records: Parameters<typeof savedRecordLines>[0]) => savedRecordLines(records).map(stripAnsi);

describe('savedRecordLines', () => {
  it('alinea el alias, el nombre y lo de la derecha, y pone el detalle y el último uso debajo', () => {
    expect(
      lines([
        { alias: 'remera', aside: '$ 15.000', detail: [], name: 'Remera lisa' },
        { aside: '$ 4.500', detail: ['código YER-1'], lastUsedAt: '2026-11-15T15:00:00.000Z', name: 'Yerba' },
      ]),
    ).toEqual([
      'remera  Remera lisa  $ 15.000',
      '',
      '        Yerba        $ 4.500',
      '        Código YER-1 · usado el 15/11/2026',
    ]);
  });

  // Antes, una sola fila larga bajaba lo de la derecha de todas.
  it('un nombre que no deja lugar baja lo de la derecha solo en su fila', () => {
    const long = 'Servicio mensual de mantenimiento '.repeat(3).trim();

    expect(
      lines([
        { aside: '$ 15.000', detail: [], name: 'Remera lisa' },
        { aside: '$ 250.000', detail: ['código X'], name: long },
      ]),
    ).toEqual(['Remera lisa  $ 15.000', '', long, '$ 250.000 · código X']);
  });
});
