import { describe, expect, it } from 'vitest';

import { formatArgentineDateTime } from '../argentine-date-time';

describe('formatArgentineDateTime (DATOS-1)', () => {
  it('muestra día y hora en Argentina (UTC-3), con ceros a la izquierda', () => {
    expect(formatArgentineDateTime('2026-12-01T12:14:00.000Z')).toBe('01/12/2026 09:14');
  });

  it('pasada la medianoche UTC sigue siendo el día anterior en Argentina, y la medianoche es 00', () => {
    expect(formatArgentineDateTime(new Date('2026-12-01T02:05:00.000Z'))).toBe('30/11/2026 23:05');
    expect(formatArgentineDateTime('2026-12-01T03:00:00.000Z')).toBe('01/12/2026 00:00');
  });
});
