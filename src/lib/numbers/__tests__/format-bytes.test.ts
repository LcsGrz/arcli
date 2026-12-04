import { describe, expect, it } from 'vitest';

import { formatBytes } from '../format-bytes';

/**
 * DATOS-1 (docs/backlog/diseno-libro-1-4.md, "JSON"): `formatBytes`, el tamaño de una base o una copia como lo lee
 * una persona: `830 B`, `56 KB`, `1,2 MB`, con coma decimal. Va en src/lib/numbers/format-bytes.ts y en la tabla de
 * formatos de docs/design-system.md. Se supone base 1024 (`56 KB` son 57.344 bytes), como `ls -h` y el Explorador de
 * Windows.
 */

describe('formatBytes (DATOS-1)', () => {
  it.each([
    [0, '0 B'],
    [830, '830 B'],
    [1024, '1 KB'],
    [56 * 1024, '56 KB'],
    [Math.round(1.2 * 1024 * 1024), '1,2 MB'],
  ])('%i bytes se ven como %s', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });

  it('los decimales van con coma, nunca con punto', () => {
    expect(formatBytes(Math.round(3.5 * 1024 * 1024))).toBe('3,5 MB');
    expect(formatBytes(Math.round(1.2 * 1024 * 1024))).not.toContain('.');
  });

  it('desde 10 de la unidad, sin decimales; y lo que redondea a 1024 pasa a la unidad siguiente', () => {
    expect(formatBytes(Math.round(12.7 * 1024))).toBe('13 KB');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024 * 1024 - 100)).toBe('1 MB');
    expect(formatBytes(5 * 1024 ** 3)).toBe('5 GB');
  });

  // TB es la unidad más grande: de ahí no se pasa, ni al dividir ni al redondear (no hay `1 undefined`).
  it('desde TB no hay unidad siguiente: queda en TB aunque pase de 1024', () => {
    expect(formatBytes(2 * 1024 ** 5)).toBe('2048 TB');
    expect(formatBytes(1024 ** 5 - 1)).toBe('1024 TB');
  });

  it('los bytes van enteros, sin decimales aunque el número los traiga', () => {
    expect(formatBytes(1.5)).toBe('2 B');
    expect(formatBytes(9.4)).toBe('9 B');
  });
});
