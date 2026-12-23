import { describe, expect, it } from 'vitest';

import { otherArcaVoucherName } from '../arca-voucher-types';
import { arcaVoucherName, isArcaVoucherType, isCreditNoteType, voucherKindOfType } from '../voucher-types';

const CODES = Array.from({ length: 999 }, (_, index) => index + 1);

describe('los comprobantes de la tabla de ARCA', () => {
  it('están los 133 de sus dos tablas, sin repetir los que emite ARCLI', () => {
    expect(CODES.filter(isArcaVoucherType)).toHaveLength(133);
    expect(CODES.filter((tipo) => voucherKindOfType(tipo) && otherArcaVoucherName(tipo))).toEqual([]);
  });

  it('restan las notas de crédito y ningún otro', () => {
    const named = CODES.filter((tipo) => /nota de crédito/i.test(arcaVoucherName(tipo)));

    expect(CODES.filter(isCreditNoteType)).toEqual(named);
    expect(named).toEqual([3, 8, 13, 21, 38, 43, 44, 48, 53, 90, 110, 112, 113, 114, 119, 197, 203, 208, 213]);
  });

  it.each([
    [1, 'Factura A'],
    [18, 'Liquidación de servicios públicos B'],
    [81, 'Tique factura A'],
    [999, 'Comprobante 999'],
  ])('%i es %s', (tipo, name) => {
    expect(arcaVoucherName(tipo)).toBe(name);
  });
});
