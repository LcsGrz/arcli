import { describe, expect, it } from 'vitest';

import { toSingleLine } from '../single-line';

describe('toSingleLine', () => {
  it.each(['\n', '\r', '\r\n', '\r\n\r\n', '\t', '\0', '\u0085', '\u2028', '\u2029'])(
    '%j pasa a un espacio',
    (jump) => {
      expect(toSingleLine(`Acme${jump}SA${jump}`)).toBe('Acme SA');
    },
  );

  it('un texto de una línea queda igual', () => {
    expect(toSingleLine('Peña & Hijos 👍')).toBe('Peña & Hijos 👍');
  });
});
