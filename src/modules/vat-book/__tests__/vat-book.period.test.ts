import { describe, expect, it } from 'vitest';

import { InputValidationError } from '../../../lib/errors/app-error';
import { parseVatBookPeriod } from '../vat-book.period';

/** 15/12/2026 al mediodía de Buenos Aires. */
const NOW = new Date('2026-12-15T15:00:00Z');

describe('parseVatBookPeriod', () => {
  it('sin valor es el mes anterior; en enero, diciembre del año anterior', () => {
    expect(parseVatBookPeriod(undefined, NOW)).toEqual({
      desde: '2026-11-01',
      hasta: '2026-11-30',
      periodo: '2026-11',
    });
    expect(parseVatBookPeriod(undefined, new Date('2027-01-10T15:00:00Z')).periodo).toBe('2026-12');
  });

  it.each(['02/2024', '2024-02', '202402', '2/2024', ' 02/2024 '])('%s es febrero de 2024, bisiesto', (raw) => {
    expect(parseVatBookPeriod(raw, NOW)).toEqual({ desde: '2024-02-01', hasta: '2024-02-29', periodo: '2024-02' });
  });

  it('mes-pasado es el anterior, también en enero', () => {
    expect(parseVatBookPeriod('mes-pasado', NOW).periodo).toBe('2026-11');
    expect(parseVatBookPeriod('Mes-Pasado', new Date('2027-01-10T15:00:00Z')).periodo).toBe('2026-12');
  });

  it.each(['mes', 'mes-actual'])('%s es el mes en curso, que no terminó', (raw) => {
    expect(() => parseVatBookPeriod(raw, NOW)).toThrow(/Diciembre de 2026 todavía no terminó/);
  });

  it.each(['13/2026', '00/2026', '2026-1', '2026/11', '11-2026', '0999-11', ''])('%j no es un mes', (raw) => {
    expect(() => parseVatBookPeriod(raw, NOW)).toThrow(InputValidationError);
  });

  it('el mes en curso no terminó y sugiere el anterior', () => {
    expect(() => parseVatBookPeriod('12/2026', NOW)).toThrow(/Diciembre de 2026 todavía no terminó/);

    expect(() => parseVatBookPeriod('2027-01', NOW)).toThrow(
      expect.objectContaining({ suggestion: expect.stringContaining('--periodo 11/2026') }),
    );
  });

  it('en enero, el mes en curso sugiere diciembre del año anterior', () => {
    expect(() => parseVatBookPeriod('01/2027', new Date('2027-01-10T15:00:00Z'))).toThrow(
      expect.objectContaining({ suggestion: 'Probá con un mes cerrado, como `--periodo 12/2026`.' }),
    );
  });
});
