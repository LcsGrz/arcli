import { describe, expect, it } from 'vitest';

import { fromQr } from '../voucher-check';
import {
  parseVoucherCheckTotal,
  parseVoucherCheckTypeCode,
  voucherCheckReceiverOptions,
} from '../voucher-check-questions';

/** Un QR de ARCA de una Factura A sin receptor. */
const QR_WITHOUT_RECEIVER = `https://www.arca.gob.ar/fe/qr/?p=${Buffer.from(
  JSON.stringify({
    codAut: 76463926585341,
    ctz: 1,
    cuit: 30709965812,
    fecha: '2026-11-10',
    importe: 12100,
    moneda: 'PES',
    nroCmp: 1234,
    nroDocRec: 0,
    ptoVta: 3,
    tipoCmp: 1,
    tipoCodAut: 'E',
    tipoDocRec: 99,
    ver: 1,
  }),
).toString('base64')}`;

const available = (kind: string, total: number) =>
  voucherCheckReceiverOptions(kind, total)
    .filter((option) => option.unavailable === undefined)
    .map((option) => option.document);

describe('preguntas de constatar', () => {
  it('el código de "Otro, por código" es un número de 1 a 999, y su error no habla de atajos', () => {
    expect(parseVoucherCheckTypeCode(' 051 ')).toBe('51');
    expect(() => parseVoucherCheckTypeCode('fa')).toThrow(/código de ARCA, un número de 1 a 999/);
    expect(() => parseVoucherCheckTypeCode('0')).toThrow(/^(?![\s\S]*atajo)/);
  });

  it('el monto acepta 0 y el formato argentino', () => {
    expect(parseVoucherCheckTotal('0')).toBe(0);
    expect(parseVoucherCheckTotal('1.500,50')).toBe(1500.5);
    expect(() => parseVoucherCheckTotal('1500.50')).toThrow(/El monto "1500.50" no es válido/);
  });

  it('el receptor que se puede informar sale de las reglas de WSCDC', () => {
    expect(available('fa', 100)).toEqual(['cuit']);
    expect(available('51', 100)).toEqual(['cuit']);
    expect(available('fceb', 100)).toEqual(['cuit']);
    expect(available('fb', 10_000_000)).toEqual([null, 'cuit', 'cuil', 'dni']);
    expect(available('fb', 10_000_001)).toEqual(['cuit', 'cuil', 'dni']);
    // Turismo: CUIT o DNI, no CUIL.
    expect(available('195', 100)).toEqual([null, 'cuit', 'dni']);
    // La E la decide ARCA.
    expect(available('fe', 100)).toEqual([null, 'cuit', 'cuil', 'dni']);
  });

  it('el motivo de una opción no disponible es siempre el texto de la pregunta, sin flags', () => {
    const reasons = Array.from({ length: 999 }, (_, index) => String(index + 1)).flatMap((kind) =>
      [0, 10_000_001].flatMap((total) => voucherCheckReceiverOptions(kind, total).map((option) => option.unavailable)),
    );

    expect(reasons.filter((reason) => reason !== undefined && /`|--/.test(reason))).toEqual([]);
  });

  it('a un QR sin receptor, la pregunta le suma qué hacer, sin flags; el comando, su sugerencia con flags', () => {
    expect(() => fromQr(QR_WITHOUT_RECEIVER, 'question')).toThrow(
      'La factura A se constata con el CUIT del receptor. Con lo que trae el QR no se puede constatar. Volvé, elegí "Cargar los datos" y escribí el documento del receptor.',
    );
    expect(() => fromQr(QR_WITHOUT_RECEIVER)).toThrow(
      expect.objectContaining({
        message: 'La factura A se constata con el CUIT del receptor. Con lo que trae el QR no se puede constatar.',
        suggestion: expect.stringContaining('`--qr`'),
      }),
    );
  });
});
