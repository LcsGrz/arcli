import { describe, expect, it } from 'vitest';

import { hasPlaceRange, ofPlace, placeLabel, placeList } from '../batch-place';

/** Una planilla con la fila 3 en blanco. */
const ROWS = [2, 4, 5, 6, 7];

describe('el lugar de un comprobante del lote', () => {
  it('con un JSON, su índice; con una planilla, su fila', () => {
    expect([placeLabel(2, undefined), ofPlace(2, undefined)]).toEqual(['#2', '#2']);
    expect([placeLabel(2, ROWS), ofPlace(2, ROWS)]).toEqual(['fila 4', 'de la fila 4']);
  });

  it('varios juntos: los rangos son de las filas, no de los índices', () => {
    expect(placeList([1, 2, 3], undefined)).toBe('#1 a #3');
    expect(placeList([1, 2, 3], ROWS)).toBe('las filas 2, 4 y 5');
    expect(placeList([1, 2, 3, 4], ROWS)).toBe('las filas 2 y 4 a 6');
    expect(placeList([2], ROWS)).toBe('la fila 4');
    expect([hasPlaceRange([1, 2, 3], undefined), hasPlaceRange([1, 2, 3], ROWS)]).toEqual([true, false]);
  });
});
