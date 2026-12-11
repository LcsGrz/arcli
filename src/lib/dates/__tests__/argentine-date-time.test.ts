import { describe, expect, it } from 'vitest';

import { formatArgentineDate, formatArgentineDateTime } from '../argentine-date-time';

describe('formatArgentineDateTime (DATOS-1)', () => {
  it('muestra día y hora en Argentina (UTC-3), con ceros a la izquierda', () => {
    expect(formatArgentineDateTime('2026-12-01T12:14:00.000Z')).toBe('01/12/2026 09:14');
  });

  it('pasada la medianoche UTC sigue siendo el día anterior en Argentina, y la medianoche es 00', () => {
    expect(formatArgentineDateTime(new Date('2026-12-01T02:05:00.000Z'))).toBe('30/11/2026 23:05');
    expect(formatArgentineDateTime('2026-12-01T03:00:00.000Z')).toBe('01/12/2026 00:00');
  });
});

describe('formatArgentineDate', () => {
  it('muestra el día en Argentina de un instante, como Date o como ISO', () => {
    expect(formatArgentineDate(new Date('2026-12-01T02:05:00.000Z'))).toBe('30/11/2026');
    expect(formatArgentineDate('2026-12-01T03:00:00.000Z')).toBe('01/12/2026');
  });

  it('una fecha sin hora es ese día, sin correrse por la zona', () => {
    expect(formatArgentineDate('2026-10-09')).toBe('09/10/2026');
  });

  it('un texto que no es una fecha queda igual', () => {
    expect(formatArgentineDate('pronto')).toBe('pronto');
  });

  it('solo toma como fecha AAAA-MM-DD o un ISO con hora: lo demás queda igual, sin pasar por new Date', () => {
    expect(formatArgentineDate('2026-10')).toBe('2026-10');
    expect(formatArgentineDate('2026')).toBe('2026');
    expect(formatArgentineDate('9/10/2026')).toBe('9/10/2026');
  });

  it('un día que no existe queda igual', () => {
    expect(formatArgentineDate('2026-02-31')).toBe('2026-02-31');
    expect(formatArgentineDate('2026-13-01')).toBe('2026-13-01');
  });
});
