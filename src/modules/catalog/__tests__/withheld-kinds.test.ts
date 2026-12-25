import { describe, expect, it } from 'vitest';

import type { VoucherShortcut } from '../voucher-kind.types';
import {
  getVoucherKindByArcaType,
  haveSameShortcut,
  isAmbiguousShortcut,
  issuedVoucherKind,
  isWithheld,
  VOUCHER_KIND_MAP,
  VOUCHER_SHORTCUTS,
  voucherKindsOf,
} from '../voucher-kind-map';
import { formatVoucherPlural, formatVoucherWithArticle } from '../voucher-names';
import { facturaASchema } from '../voucher-values';

const WITHHELD: ReadonlyArray<readonly [VoucherShortcut, number]> = [
  ['fa', 51],
  ['nda', 52],
  ['nca', 53],
  ['ra', 54],
];

describe('los A sujetos a retención', () => {
  it.each(WITHHELD)(
    '%s sale como %i solo con `sujeta-a-retencion`, y lo demás es el mismo comprobante',
    (shortcut, type) => {
      const common = VOUCHER_KIND_MAP[shortcut];
      const withheld = issuedVoucherKind(shortcut, 'sujeta-a-retencion');

      expect(withheld).toEqual({ ...common, arcaType: type, displayName: withheld.displayName });
      expect(getVoucherKindByArcaType(type)).toBe(withheld);
      expect(voucherKindsOf(shortcut)).toEqual([common, withheld]);
      expect([isWithheld(common), isWithheld(withheld)]).toEqual([false, true]);

      for (const facturaA of [undefined, 'comun', 'cbu-informada'] as const) {
        expect(issuedVoucherKind(shortcut, facturaA)).toBe(common);
      }
    },
  );

  it('ningún otro atajo cambia, con ningún valor', () => {
    const others = VOUCHER_SHORTCUTS.filter((shortcut) => !WITHHELD.some(([withheld]) => withheld === shortcut));

    expect(others).toHaveLength(VOUCHER_SHORTCUTS.length - 4);

    for (const shortcut of others) {
      expect(voucherKindsOf(shortcut)).toEqual([VOUCHER_KIND_MAP[shortcut]]);

      for (const facturaA of facturaASchema.options) {
        expect(issuedVoucherKind(shortcut, facturaA)).toBe(VOUCHER_KIND_MAP[shortcut]);
      }
    }
  });

  it('se nombran como los demás', () => {
    const kinds = WITHHELD.map(([, type]) => getVoucherKindByArcaType(type)!);

    expect(kinds.map(formatVoucherWithArticle)).toEqual([
      'la factura A sujeta a retención',
      'la nota de débito A sujeta a retención',
      'la nota de crédito A sujeta a retención',
      'el recibo A sujeto a retención',
    ]);
    expect(kinds.map(formatVoucherPlural)).toEqual([
      'facturas A sujetas a retención',
      'notas de débito A sujetas a retención',
      'notas de crédito A sujetas a retención',
      'recibos A sujetos a retención',
    ]);
  });

  it('comparten el atajo solo con su A común; un código sin atajo, con ninguno', () => {
    expect(haveSameShortcut(1, 51)).toBe(true);
    expect(haveSameShortcut(54, 4)).toBe(true);
    expect(haveSameShortcut(1, 53)).toBe(false);
    expect(haveSameShortcut(1, 6)).toBe(false);
    expect(haveSameShortcut(81, 81)).toBe(true);
    expect(haveSameShortcut(81, 82)).toBe(false);
    expect(haveSameShortcut(19, 19)).toBe(true);
  });

  it('el atajo no alcanza para el sujeto a retención, ni para el común de quien configuró la clave', () => {
    for (const facturaA of [undefined, ...facturaASchema.options]) {
      expect([51, 52, 53, 54].filter((type) => !isAmbiguousShortcut(type, facturaA))).toEqual([]);
      expect([1, 2, 3, 4].filter((type) => isAmbiguousShortcut(type, facturaA))).toEqual(
        facturaA === undefined ? [] : [1, 2, 3, 4],
      );
      expect([6, 11, 19, 81, 201, 203].filter((type) => isAmbiguousShortcut(type, facturaA))).toEqual([]);
    }
  });
});
