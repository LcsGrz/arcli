import { describe, expect, it } from 'vitest';

import { useTerminal } from '../../../testing/terminal-layout';
import { stripAnsi } from '../../../ui/primitives';
import { formatVoucherListingPanel, originsLegend, type VoucherListRow } from '../voucher-list.presenter';

/**
 * La pantalla de `ultimos` elegida en la galería de la 2.7 (docs/backlog/tanda-ui-2-7.md, "`ultimos`"): tabla con
 * Número, Fecha, Receptor y Total, el CAE afuera con el `consultar` que lo muestra, y la leyenda de lo traído de ARCA.
 */

const row = (number: string, receiver: string, total: string): VoucherListRow => ({
  cae: '76483920115734',
  date: '03/12/2026',
  number,
  receiver,
  total,
});

const ROWS: VoucherListRow[] = [
  row('00003-00001240', 'CUIT 30-71111111-1', '$ 242.000'),
  row('00003-00001239', 'Consumidor final', '$ 18.750,50'),
  { cae: '76483920098812', number: '00003-00001238', unreadable: true },
  row('00003-00001237', 'CUIT 27-22222222-8', '1.500 USD'),
];

const panel = (legend: readonly string[] = []) =>
  stripAnsi(
    formatVoucherListingPanel(
      { pointOfSale: 3, rows: ROWS, title: 'Últimas', voucherKind: { shortcut: 'fc' } },
      legend,
    ),
  ).split('\n');

/** Las líneas de adentro del panel, sin bordes ni espacios a los costados. */
const inside = (lines: readonly string[]) => lines.map((line) => line.replace(/^[\s|│]+|[\s|│]+$/g, ''));

describe('originsLegend', () => {
  it('cuántos se trajeron de ARCA y se guardaron, en singular o plural; ninguno, sin leyenda', () => {
    expect(originsLegend(0)).toEqual([]);
    expect(originsLegend(1)).toEqual(['1 traído de ARCA y guardado en esta computadora']);
    expect(originsLegend(3)).toEqual(['3 traídos de ARCA y guardados en esta computadora']);
  });
});

describe('formatVoucherListingPanel', () => {
  const terminal = useTerminal();

  it('a lo ancho: encabezado, una línea por comprobante con el total a la derecha y sin CAE', () => {
    terminal.set({ columns: 72 });

    const lines = inside(panel());

    expect(lines).toContain('Número          Fecha       Receptor                  Total');
    expect(lines).toContain('00003-00001240  03/12/2026  CUIT 30-71111111-1    $ 242.000');
    expect(lines).toContain('00003-00001239  03/12/2026  Consumidor final    $ 18.750,50');
    expect(lines).toContain('00003-00001237  03/12/2026  CUIT 27-22222222-8    1.500 USD');
    expect(lines.join('\n')).not.toContain('76483920115734');
  });

  it('el que no se pudo leer, en su lugar con su CAE', () => {
    terminal.set({ columns: 72 });

    expect(inside(panel())).toContain('00003-00001238  No se pudieron leer sus datos · CAE 76483920098812');
  });

  it('la leyenda: primero lo traído de ARCA y después cómo ver el detalle con su CAE', () => {
    terminal.set({ columns: 92 });

    const legend = inside(panel(originsLegend(2)))
      .filter(Boolean)
      .slice(-2);

    expect(legend).toEqual([
      '2 traídos de ARCA y guardados en esta computadora',
      'El detalle de uno, con su CAE: `arcli consultar fc <número> --pv 3`.',
    ]);
  });

  it('a 40 columnas, si la tabla no entra, dos líneas por comprobante: nunca pasan de 40', () => {
    terminal.set({ ascii: true, columns: 40 });

    const lines = panel();
    const shown = inside(lines);

    expect(lines.every((line) => line.length <= 40)).toBe(true);
    // Sin encabezado y sin ninguna fila de tabla: cada número va solo o con su fecha.
    expect(shown.some((line) => line.startsWith('Número'))).toBe(false);
    expect(shown.filter((line) => /^\d{5}-\d{8}/.test(line))).toEqual([
      '00003-00001240 - 03/12/2026',
      '00003-00001239 - 03/12/2026',
      '00003-00001238',
      '00003-00001237 - 03/12/2026',
    ]);
    expect(shown).toContain('00003-00001240 - 03/12/2026');
    expect(shown).toContain('CUIT 30-71111111-1 - $ 242.000');
    expect(shown).toContain('No se pudieron leer sus datos');
    expect(shown).toContain('CAE 76483920098812');
  });

  it('a 68 columnas, una ilegible que no entra se parte debajo de su número sin cambiar la tabla', () => {
    terminal.set({ columns: 68 });

    const lines = panel();
    const shown = inside(lines);
    const unreadable = shown.indexOf('00003-00001238  No se pudieron leer sus datos');

    expect(lines.every((line) => line.length <= 68)).toBe(true);
    expect(shown).toContain('Número          Fecha       Receptor                  Total');
    expect(shown).toContain('00003-00001240  03/12/2026  CUIT 30-71111111-1    $ 242.000');
    expect(unreadable).toBeGreaterThan(0);
    expect(shown[unreadable + 1]).toBe('CAE 76483920098812');

    // La segunda línea arranca donde arranca el texto, en la columna de la fecha.
    const row = lines.findIndex((line) => line.includes('00003-00001238'));

    expect(lines[row + 1]?.indexOf('CAE')).toBe(lines[row]?.indexOf('No se pudieron'));
    expect(lines[row]?.indexOf('No se pudieron')).toBe(lines[row - 1]?.indexOf('03/12/2026'));
  });

  it('todos ilegibles: sin encabezado, cada uno con su texto al lado del número', () => {
    terminal.set({ columns: 92 });

    const shown = inside(
      stripAnsi(
        formatVoucherListingPanel({
          pointOfSale: 3,
          rows: [{ cae: '76483920098812', number: '00003-00001238', unreadable: true }],
          title: 'Últimas',
          voucherKind: { shortcut: 'fc' },
        }),
      ).split('\n'),
    );

    expect(shown.some((line) => line.startsWith('Número'))).toBe(false);
    expect(shown).toContain('00003-00001238  No se pudieron leer sus datos · CAE 76483920098812');
    expect(shown.join('\n')).not.toContain('arcli consultar');
  });

  it.each([72, 92])(
    'una E con un cliente de 60 letras, a %i columnas, recorta el nombre y no rompe la tabla',
    (columns) => {
      terminal.set({ columns });

      const name = 'Compañía Internacional de Servicios Informáticos y Afines LLC'.slice(0, 60);
      const lines = stripAnsi(
        formatVoucherListingPanel({
          pointOfSale: 4,
          rows: [
            { cae: '1', date: '30/10/2026', number: '00004-00000002', receiver: name, total: '1.500 USD' },
            { cae: '2', date: '30/10/2026', number: '00004-00000001', receiver: 'ACME LLC', total: '250.000,50 USD' },
          ],
          title: 'Últimas',
          voucherKind: { shortcut: 'fe' },
        }),
      ).split('\n');
      const shown = inside(lines);
      const first = shown.find((line) => line.startsWith('00004-00000002')) ?? '';
      const second = shown.find((line) => line.startsWith('00004-00000001')) ?? '';

      expect(name).toHaveLength(60);
      expect(lines.every((line) => line.length <= columns)).toBe(true);
      expect(shown.some((line) => line.startsWith('Número'))).toBe(true);
      expect(first).toMatch(/^00004-00000002 {2}30\/10\/2026 {2}Compañía .*… +1\.500 USD$/);
      // El total, a la derecha en las dos.
      expect(first.length).toBe(second.length);
    },
  );
});
