import { describe, expect, it } from 'vitest';

import { getVoucherKindByShortcut } from '../../catalog/voucher-kind-map';
import {
  optionalAmountValidator,
  validateAmount,
  validateAssociatedVoucher,
  validateBillingDate,
  validateCbu,
  validateCuil,
  validateCuit,
  validateCurrencyCode,
  validateDate,
  validateDni,
  validateExchangeRate,
  validateExportItemPrice,
  validateExportUnitCode,
  validateExportVoucherDate,
  validateIssuingPointOfSale,
  validateOptionalCbuAlias,
  validateOptionalDate,
  validatePointOfSale,
  validatePositiveInteger,
} from '../validators';

describe('validateCurrencyCode (ARQ-22)', () => {
  it.each(['EUR', 'eur', ' eur ', '060', 'ARS', 'DOL'])('acepta "%s"', (value) => {
    expect(validateCurrencyCode(value)).toBe(true);
  });

  it.each(['', '  ', 'EU', 'EURO', '60', 'U$'])('rechaza "%s" por el largo', (value) => {
    expect(validateCurrencyCode(value)).toMatch(/^La moneda no es válida: tiene que tener 3 caracteres\./);
  });

  it.each(['U$S', 'E R', 'E-R', 'ñan'])('rechaza "%s", de 3 caracteres, por lo que lleva', (value) => {
    expect(validateCurrencyCode(value)).toMatch(/^La moneda no es válida: solo puede tener letras y números\./);
  });
});

describe('validatePositiveInteger', () => {
  const validateNumber = validatePositiveInteger('El número');

  it.each(['1', '45'])('acepta %s', (value) => {
    expect(validateNumber(value)).toBe(true);
  });

  it.each(['0', '-1', '1,5', 'abc', ''])('rechaza %s nombrando el dato', (value) => {
    expect(validateNumber(value)).toBe('El número tiene que ser un número entero positivo.');
  });

  it('el punto de venta usa la misma regla', () => {
    expect(validatePointOfSale('0')).toBe('El punto de venta tiene que ser un número entero positivo.');
    expect(validatePointOfSale('4')).toBe(true);
    // El de una consulta no tiene tope; el que emite y el del asociado, el de ARCA.
    expect(validatePointOfSale('99999')).toBe(true);
    expect(validateIssuingPointOfSale.wsfe('99998')).toBe(true);
    expect(validateIssuingPointOfSale.wsfe('99999')).toBe(
      'El punto de venta va de 1 a 99998: ARCA rechaza 99999 (error 10004).',
    );
    expect(validateAssociatedVoucher.pointOfSale('99999')).toBe(
      'El punto de venta del comprobante asociado va de 1 a 99998: ARCA rechaza 99999 (error 10058).',
    );
    expect(validateAssociatedVoucher.number('99999999')).toBe(true);
  });
});

describe('validateOptionalDate', () => {
  it('vacío vale; si no, tiene que ser una fecha', () => {
    expect(validateOptionalDate('  ', new Date(2026, 9, 20))).toBe(true);
    expect(validateOptionalDate('15/10/2026', new Date(2026, 9, 20))).toBe(true);
    expect(validateOptionalDate('32/10/2026', new Date(2026, 9, 20))).toMatch(/Fecha inválida/);
  });
});

describe('validateCbu', () => {
  it('usa la misma regla que `--cbu`: 22 dígitos y los dos verificadores', () => {
    expect(validateCbu('0110599520000012345678')).toBe(true);
    expect(validateCbu('123')).toMatch(/22 dígitos/);
    expect(validateCbu('0110599420000012345678')).toMatch(/bloque de banco y sucursal/);
    expect(validateCbu('0110599520000012345677')).toMatch(/bloque de la cuenta/);
  });
});

describe('validateDni', () => {
  it.each(['543210', '12.345.678', '1234567'])('acepta %s', (value) => {
    expect(validateDni(value)).toBe(true);
  });

  it.each(['12345', '123456789'])('rechaza %s', (value) => {
    expect(validateDni(value)).toBe('El DNI no es válido: debe tener de 6 a 8 dígitos.');
  });
});

describe('lo que una persona tipea mal', () => {
  it.each([
    ['monto', validateAmount, ['abc', '1.5.00', '-10', '']],
    ['CUIT', validateCuit, ['20-12345678-0', '123', 'veinte']],
    ['CUIL', validateCuil, ['20123', 'x']],
    ['alias del CBU', validateOptionalCbuAlias, ['corto', 'con espacios no', 'ñandú.alias', 'a'.repeat(21)]],
    ['cotización', validateExchangeRate, ['abc', '1', '1,0', '1.234,5678901']],
  ] as const)('%s: rechaza lo invalido con un mensaje', (_, validate, values) => {
    for (const value of values) {
      expect(validate(value), value).toEqual(expect.any(String));
    }
  });

  it('acepta los formatos argentinos y los alias validos, y vacio en lo opcional', () => {
    expect(validateAmount('1.500,50')).toBe(true);
    expect(validateCuit('20-12345678-6')).toBe(true);
    expect(validateCuil('20123456786')).toBe(true);
    expect(validateOptionalCbuAlias('')).toBe(true);
    expect(validateOptionalCbuAlias('mi.alias-cbu')).toBe(true);
    const validate = optionalAmountValidator('El importe exento');

    expect(validate('  ')).toBe(true);
    expect(validate('x')).toEqual(expect.any(String));
    expect(validateExchangeRate('1.185,50')).toBe(true);
  });

  it('la fecha del comprobante usa la ventana del CLI segun el concepto', () => {
    const now = new Date('2026-11-18T15:00:00-03:00');
    const fc = getVoucherKindByShortcut('fc')!;

    expect(validateBillingDate('18/11/2026', 'productos', fc, now)).toBe(true);
    expect(validateBillingDate('31/02/2026', 'productos', fc, now)).toMatch(/Fecha inválida/);
    expect(validateBillingDate('01/01/2026', 'productos', fc, now)).toEqual(expect.any(String));
  });

  // TUI-18: las relativas, con la misma ventana que una fecha escrita a mano.
  it('acepta hoy, ayer, mañana, +N y -N, con la ventana de ARCA sobre la fecha resuelta', () => {
    const now = new Date('2026-11-18T15:00:00-03:00');
    const fc = getVoucherKindByShortcut('fc')!;

    expect(validateBillingDate('hoy', 'productos', fc, now)).toBe(true);
    expect(validateBillingDate('mañana', 'productos', fc, now)).toBe(true);
    expect(validateBillingDate('+1', 'productos', fc, now)).toBe(true);
    expect(validateBillingDate('-5', 'productos', fc, now)).toBe(true);
    expect(validateBillingDate('-6', 'productos', fc, now)).toEqual(expect.any(String));
    expect(validateExportVoucherDate('ayer', 2, now)).toBe(true);
    expect(validateDate('+1000', now)).toMatch(/hasta 999/);
    expect(validateDate('mes-pasado', now)).toMatch(/Fecha inválida/);
  });
});

describe('validateExportUnitCode: la unidad escrita sin la tabla de ARCA', () => {
  it.each(['1', '7', ' 5 '])('"%s" vale', (value) => {
    expect(validateExportUnitCode(value)).toBe(true);
  });

  it.each(['', 'litros', '1,5', '-3'])('"%s" no es un código', (value) => {
    expect(validateExportUnitCode(value)).toBe('La unidad tiene que ser un número entero positivo.');
  });

  it('la 0 va sin cantidad ni precio y ARCLI no la acepta (ARCA 1775)', () => {
    expect(validateExportUnitCode('0')).toBe(
      'La unidad 0 va sin cantidad ni precio (error 1775) y ARCLI no la acepta. Para un descuento usá la 99 (bonificación) y para una seña o anticipo, la 97.',
    );
  });

  it.each(['97', '99'])('la %s (seña o anticipo, bonificación) vale', (value) => {
    expect(validateExportUnitCode(value)).toBe(true);
  });
});

describe('validateExportItemPrice: el precio de un ítem contra su unidad, como en `--item`', () => {
  const item = (unit: number) => validateExportItemPrice({ description: 'Descuento', quantity: 1, unit });

  it('con una unidad común, 0 o más (1800)', () => {
    expect(item(7)('0')).toBe(true);
    expect(item(7)('1.500,50')).toBe(true);
    expect(item(7)('-10')).toMatch(/no puede ser negativo \(error 1800\)/);
  });

  it('la bonificación (99), negativa; la seña o anticipo (97), con cualquier signo (1810)', () => {
    expect(item(99)('-10')).toBe(true);
    expect(item(99)('10')).toMatch(/importe tiene que ser negativo.*error 1810/);
    expect(item(99)('0')).toMatch(/error 1810/);
    expect(item(97)('-10')).toBe(true);
    expect(item(97)('0')).toBe(true);
    expect(item(97)('10')).toBe(true);
  });

  it('con un formato inválido, dice por qué', () => {
    expect(item(7)('1.5')).toBe('El precio no es válido: usá coma para los decimales.');
  });
});
