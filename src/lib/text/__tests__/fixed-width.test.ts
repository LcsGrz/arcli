import { describe, expect, it } from 'vitest';

import { alpha, amount, latin1Lines, numeric, rate, toLatin1 } from '../fixed-width';

/*
 * Los campos de ancho fijo del Libro IVA Digital: "numéricos con ceros a la izquierda, alfanuméricos con blancos a la
 * derecha", importes de 13 enteros y 2 decimales, tipo de cambio de 4 enteros y 6 decimales, y archivos en ISO 8859-1
 * (Especificaciones del Libro IVA Digital, consideraciones generales y campos 9 y 18).
 */

describe('numeric', () => {
  it('completa con ceros a la izquierda, desde un número o desde un texto de dígitos', async () => {
    expect(numeric(3, 5)).toBe('00003');
    expect(numeric('30711111111', 20)).toBe('00000000030711111111');
    expect(numeric(0, 2)).toBe('00');
  });

  it('tira si no entra, si es negativo, si tiene decimales o si el texto no es solo dígitos', async () => {
    expect(() => numeric(123_456, 5)).toThrow();
    expect(() => numeric(-1, 5)).toThrow();
    expect(() => numeric(1.5, 5)).toThrow();
    expect(() => numeric('12-3', 5)).toThrow();
  });
});

describe('alpha', () => {
  it('completa con blancos a la derecha y tira si el texto no entra', async () => {
    expect(alpha('ACME', 10)).toBe('ACME      ');
    expect(alpha('', 3)).toBe('   ');
    expect(() => alpha('ACME S.A.', 4)).toThrow();
  });
});

describe('amount', () => {
  it('15 posiciones en centavos, sin coma ni punto', async () => {
    expect(amount(0)).toBe('000000000000000');
    expect(amount(17_625_000)).toBe('000000017625000');
    expect(amount(999_999_999_999_999)).toBe('999999999999999');
  });

  it('un negativo lleva el signo en la primera posición', async () => {
    expect(amount(-150)).toBe('-00000000000150');
  });

  it('tira con más de 13 enteros o con fracciones de centavo', async () => {
    expect(() => amount(1_000_000_000_000_000)).toThrow();
    expect(() => amount(-100_000_000_000_000)).toThrow();
    expect(() => amount(1.5)).toThrow();
  });
});

describe('rate', () => {
  it('4 enteros y 6 decimales sin separador, también para los pesos', async () => {
    expect(rate('1')).toBe('0001000000');
    expect(rate('1.000000')).toBe('0001000000');
    expect(rate('1452.123456')).toBe('1452123456');
    expect(rate('0.5')).toBe('0000500000');
    expect(rate('9999.999999')).toBe('9999999999');
  });

  it('tira con 10000 o más, con más de 6 decimales (no redondea) o con algo que no es un número', async () => {
    expect(() => rate('10000')).toThrow();
    expect(() => rate('1.1234567')).toThrow();
    expect(() => rate('-1')).toThrow();
    expect(() => rate('1,5')).toThrow();
    expect(() => rate('')).toThrow();
  });
});

describe('toLatin1', () => {
  it('lo que ya está en Latin-1 queda igual, con ñ, tildes y diéresis', async () => {
    expect(toLatin1('Peña Martínez, José Ü nº 5')).toEqual({ replaced: false, text: 'Peña Martínez, José Ü nº 5' });
  });

  it('una tilde aparte (NFD, como pega macOS) se junta con su letra y no cuenta como reemplazo', async () => {
    expect(toLatin1('Pe\u0301rez')).toEqual({ replaced: false, text: 'Pérez' });
  });

  it('lo que no está en Latin-1 pasa a su equivalente, o se saca', async () => {
    expect(toLatin1('Café € Norte')).toEqual({ replaced: true, text: 'Café EUR Norte' });
    expect(toLatin1('“La Esquina” — ‘Bar’')).toEqual({ replaced: true, text: '"La Esquina" - \'Bar\'' });
    expect(toLatin1('Ana🙂')).toEqual({ replaced: true, text: 'Ana' });
  });

  it('saca los caracteres de control: un salto de línea en un nombre cortaría el registro', async () => {
    const { replaced, text } = toLatin1('ACME\r\nS.A.\t\u0085');

    expect(replaced).toBe(true);
    expect(text).toMatch(/^ACME.*S\.A\./);
    // eslint-disable-next-line no-control-regex -- justamente busca caracteres de control
    expect(text).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
  });
});

describe('latin1Lines', () => {
  it('cada línea con CRLF, también la última, un byte por carácter', async () => {
    expect([...latin1Lines(['ab', 'ñ'])]).toEqual([0x61, 0x62, 0x0d, 0x0a, 0xf1, 0x0d, 0x0a]);
    expect(latin1Lines([])).toHaveLength(0);
  });

  it('tira con un carácter fuera de Latin-1 en vez de escribir otro', async () => {
    expect(() => latin1Lines(['Café €'])).toThrow();
  });
});
