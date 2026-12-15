import { afterEach, describe, expect, it } from 'vitest';

import { originsLegend } from '../../../modules/vouchers/voucher-list.presenter';
import { stripAnsi } from '../../../ui';
import { legendSeparators } from '../invoice-picker';

describe('legendSeparators (la leyenda del selector de comprobantes)', () => {
  const columns = Object.getOwnPropertyDescriptor(process.stdout, 'columns');

  afterEach(() => {
    if (columns) {
      Object.defineProperty(process.stdout, 'columns', columns);
    } else {
      Reflect.deleteProperty(process.stdout, 'columns');
    }
  });

  it('en una terminal angosta parte la leyenda en líneas parejas y centradas, como la de `ultimos`', () => {
    Object.defineProperty(process.stdout, 'columns', { configurable: true, value: 45 });

    const rows = legendSeparators(originsLegend(3)).map((row) => stripAnsi(row.separator));

    // El corte simple dejaba "computadora" sola en la segunda línea.
    expect(rows.map((row) => row.trim())).toEqual(['3 traídos de ARCA y guardados', 'en esta computadora']);
    expect(rows.every((row) => row.trim() !== '')).toBe(true);
  });

  it('una línea en blanco de la leyenda no queda como Separator vacío', () => {
    expect(legendSeparators(['Algo', '', 'Otra cosa']).map((row) => row.separator)).not.toContain('');
  });
});
