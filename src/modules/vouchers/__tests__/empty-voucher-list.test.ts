import { describe, expect, it } from 'vitest';

import { stripAnsi } from '../../../ui/primitives';
import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND, EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import { formatExportVoucherListAsText } from '../../export/export.history.presenter';
import { formatEmptyVoucherList, formatVoucherListAsText } from '../voucher-history.presenter';

/*
 * La lista vacía de `ultimos` y del selector del asistente dice lo mismo, con el mismo aviso gris, en todas las
 * familias: facturas, FCE, recibos y notas de A, B y C, y la E con sus notas.
 */
describe('la lista vacía, en todas las familias', () => {
  const report = { environment: 'testing', pointOfSale: 4 } as const;

  it.each([
    ['fb', 'No hay facturas B emitidas en el punto de venta 4.'],
    ['fcea', 'No hay facturas de crédito electrónica A emitidas en el punto de venta 4.'],
    ['rc', 'No hay recibos C emitidos en el punto de venta 4.'],
    ['nca', 'No hay notas de crédito A emitidas en el punto de venta 4.'],
  ] as const)('%s: "No hay …" en el aviso de la lista vacía', (shortcut, text) => {
    const voucherKind = VOUCHER_KIND_MAP[shortcut];
    const output = formatVoucherListAsText({ ...report, voucherKind, vouchers: [] });

    expect(output).toBe(formatEmptyVoucherList(voucherKind, 4));
    expect(stripAnsi(output).replace(/\s+/g, ' ')).toContain(text);
  });

  it.each([
    [EXPORT_VOUCHER_KIND, 'No hay facturas de exportación E emitidas en el punto de venta 4.'],
    [EXPORT_DEBIT_NOTE_KIND, 'No hay notas de débito de exportación E emitidas en el punto de venta 4.'],
    [EXPORT_CREDIT_NOTE_KIND, 'No hay notas de crédito de exportación E emitidas en el punto de venta 4.'],
  ])('$shortcut: el mismo aviso que A, B y C', (voucherKind, text) => {
    const output = formatExportVoucherListAsText({ ...report, voucherKind, vouchers: [] });

    expect(output).toBe(formatEmptyVoucherList(voucherKind, 4));
    expect(stripAnsi(output).replace(/\s+/g, ' ')).toContain(text);
  });
});
