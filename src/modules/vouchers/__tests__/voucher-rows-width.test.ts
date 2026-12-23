import { describe, expect, it } from 'vitest';

import { plainText, useTerminal } from '../../../testing/terminal-layout';
import { statusBarWidth } from '../../../ui/components';
import { uiSymbol, visibleWidth } from '../../../ui/primitives';
import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import { formatExportVoucherListAsText, formatExportVoucherPickerRows } from '../../export/export.history.presenter';
import type { ExportIssuedVoucher } from '../../export/export.types';
import type { IssuedVoucher } from '../voucher-history';
import { formatVoucherListAsText, formatVoucherPickerRows } from '../voucher-history.presenter';

/*
 * Las listas de comprobantes (A/B/C y E) y las filas de sus selectores salen de una sola función de filas
 * (`alignCells`): miden el ancho visible, no `length`, y recortan con `…` lo que no entra. Con un cliente en chino
 * (dos columnas por carácter), uno con tildes NFD (la tilde no ocupa columna) y uno largo, a 40 y a 140 columnas.
 */

const CJK = '東京貿易株式会社';
const NFD = 'José Núñez e Hijos'.normalize('NFD');
const LONG = 'Compañía Internacional de Exportaciones del Atlántico Sur Sociedad Anónima';

const EXPORT_VOUCHER: ExportIssuedVoucher = {
  activities: [620100],
  arcaType: 19,
  cae: '76463926585300',
  caeExpiration: '20260405',
  clientAddress: '123 Main St',
  clientName: 'ACME LLC',
  currencyCode: 'DOL',
  date: '20260326',
  destinationCountry: 212,
  exchangeRate: 1452.5,
  exportType: 2,
  number: 8,
  pointOfSale: 4,
  result: 'A',
  total: 1500.5,
};

const exportVouchers = [CJK, NFD, LONG, 'ACME LLC'].map((clientName, index) => ({
  ...EXPORT_VOUCHER,
  clientName,
  number: 8 - index,
  total: [1500.5, 98_000, 12.3, 2_178_000][index] ?? 1,
}));

const VOUCHER: IssuedVoucher = {
  cae: '86400940834444',
  currency: 'PES',
  date: '20261001',
  documentNumber: 20123456786,
  documentTypeCode: 80,
  ivaAmount: 0,
  netAmount: 1000,
  number: 12,
  total: 1000,
};

const ellipsis = () => uiSymbol('ellipsis');
const lines = (text: string) => plainText(text).split('\n');
const wider = (text: readonly string[], width: number) => text.filter((line) => visibleWidth(line) > width);
/** Columnas visibles hasta `marker` en `row`: donde empieza esa columna en la pantalla. */
const columnOf = (row: string, marker: string) => visibleWidth(row.slice(0, row.indexOf(marker)));

describe.each([40, 140])('a %i columnas', (columns) => {
  const terminal = useTerminal();
  const pickerWidth = () => statusBarWidth() - 2;

  it('la lista de la E: ninguna línea pasa del ancho y los totales quedan enteros', () => {
    terminal.set({ color: 'no-color', columns });

    const screen = lines(
      formatExportVoucherListAsText({
        environment: 'testing',
        pointOfSale: 4,
        voucherKind: EXPORT_VOUCHER_KIND,
        vouchers: exportVouchers,
      }),
    );
    const text = screen.join('\n');

    expect(wider(screen, columns)).toEqual([]);

    for (const total of ['1.500,50 USD', '98.000 USD', '12,30 USD', '2.178.000 USD']) {
      expect(screen.some((line) => line.trimEnd().endsWith(total))).toBe(true);
    }

    // El largo se recorta; el chino y el NFD, si entran, van enteros.
    expect(text).not.toContain(LONG);
    expect(text).toContain(`Compañía${columns === 40 ? '' : ' Internacional'}`);
    expect(text).toContain(ellipsis());
  });

  it('las filas del selector de la E: entran en el ancho y las columnas quedan alineadas en pantalla', () => {
    terminal.set({ color: 'no-color', columns });

    const width = pickerWidth();
    const rows = formatExportVoucherPickerRows(exportVouchers, ` ${uiSymbol('separator')} `, width);

    expect(rows).toHaveLength(4);
    expect(wider(rows, width)).toEqual([]);

    if (columns === 140) {
      // A lo ancho, todas llegan al borde, con el total y el CAE alineados en pantalla y el largo recortado con `…`.
      expect(rows.map((row) => visibleWidth(row))).toEqual([width, width, width, width]);
      expect(new Set(rows.map((row) => columnOf(row, ' · CAE'))).size).toBe(1);
      expect(new Set(rows.map((row) => columnOf(row, ' USD')))).toEqual(new Set([columnOf(rows[0] ?? '', ' USD')]));
      expect(rows[0]).toContain(CJK);
      expect(rows[1]).toContain(NFD);
      expect(rows[2]).toContain(`Compañía Internacional${ellipsis()}`);
    } else {
      // Angosta: sin CAE ni fecha, el número, el cliente recortado y el total entero.
      rows.forEach((row, index) => {
        expect(row.startsWith(`00004-0000000${8 - index}`)).toBe(true);
        expect(row).not.toContain('CAE');
        expect(row).toContain(ellipsis());
      });
      expect(rows.map((row) => row.slice(row.lastIndexOf(uiSymbol('separator')) + 1).trim())).toEqual([
        '1.500,50 USD',
        '98.000 USD',
        '12,30 USD',
        '2.178.000 USD',
      ]);
    }
  });

  it('la lista de A/B/C: ninguna línea pasa del ancho', () => {
    terminal.set({ color: 'no-color', columns });

    const screen = lines(
      formatVoucherListAsText({
        environment: 'testing',
        pointOfSale: 3,
        voucherKind: VOUCHER_KIND_MAP.fa,
        vouchers: [VOUCHER, { ...VOUCHER, documentNumber: 0, documentTypeCode: 99, number: 11, total: 1_234_567.89 }],
      }),
    );

    expect(wider(screen, columns)).toEqual([]);
    expect(screen.some((line) => line.trimEnd().endsWith('$ 1.234.567,89'))).toBe(true);
  });

  it('las filas del selector de A/B/C: entran en el ancho', () => {
    terminal.set({ color: 'no-color', columns });

    const width = pickerWidth();
    const rows = formatVoucherPickerRows(3, [VOUCHER, { ...VOUCHER, cae: undefined, number: 13 }], ' · ', width);

    expect(wider(rows, width)).toEqual([]);
    expect(rows[0]?.startsWith('00003-00000012')).toBe(true);
  });
});
