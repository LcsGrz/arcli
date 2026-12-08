import { describe, expect, it } from 'vitest';

import { InputValidationError } from '../../../lib/errors/app-error';
import { getVoucherKindByShortcut } from '../../billing/voucher-kind-map';
import {
  applyHabitualChanges,
  billingHabitualFor,
  billingHabitualOf,
  exportHabitualOf,
  habitualFamilyOf,
  parseHabitualInput,
} from '../client-habitual';

import { companyClient, foreignClient } from './client-store.fixtures';

/** Los valores habituales de un cliente guardado: validar lo escrito, la familia, vaciar y leer lo guardado. */

function errorOf(run: () => unknown): InputValidationError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(InputValidationError);

    return error as InputValidationError;
  }

  throw new Error('no falló');
}

describe('parseHabitualInput', () => {
  it('normaliza con las reglas de facturar: concepto por alias, alícuota con coma, moneda y incoterm en mayúsculas', () => {
    expect(
      parseHabitualInput({
        values: {
          alicuotaIva: '10,5',
          codigoMoneda: 'dol',
          concepto: 's',
          condicionVenta: ' Contado ',
          idioma: '2',
          incoterm: 'fob',
          tipoExpo: '1',
        },
      }).values,
    ).toEqual({
      alicuotaIva: '10.5',
      codigoMoneda: 'DOL',
      concepto: 'servicios',
      condicionVenta: 'Contado',
      idioma: 2,
      incoterm: 'FOB',
      tipoExpo: 1,
    });
  });

  it.each([
    ['alicuotaIva', '22', '`--alicuota` "22" no es válida.'],
    ['concepto', 'otros', '`--concepto` "otros" no existe.'],
    [
      'codigoMoneda',
      'dolar',
      '`--moneda` "dolar" no es válida: tiene que ser un código de 3 caracteres, como PES, DOL o USD.',
    ],
    ['tipoExpo', '3', '`--tipo-expo` "3" no es válido: usá 1 (bienes), 2 (servicios) o 4 (otros).'],
    ['idioma', 'ingles', '`--idioma` "ingles" no es válido.'],
    ['descripcion', '  ', '`--descripcion` no puede estar vacío.'],
  ] as const)('%s "%s" es un error de entrada con su campo', (key, raw, message) => {
    const error = errorOf(() => parseHabitualInput({ values: { [key]: raw } }));

    expect(error.message).toBe(message);
    expect(error.details).toEqual({ campo: key });
  });

  it('cambiar y vaciar el mismo valor a la vez es un error', () => {
    const error = errorOf(() => parseHabitualInput({ clear: ['codigoMoneda'], values: { codigoMoneda: 'DOL' } }));

    expect(error.message).toBe('`--sin-moneda` y `--moneda` juntos no: o se cambia o se vacía.');
  });
});

describe('applyHabitualChanges', () => {
  it('un cliente de acá guarda en abc y uno del exterior en e', () => {
    expect(habitualFamilyOf(companyClient())).toBe('abc');
    expect(habitualFamilyOf(foreignClient())).toBe('e');
    expect(applyHabitualChanges(undefined, 'abc', { clear: [], values: { concepto: 'servicios' } })).toEqual({
      abc: { concepto: 'servicios' },
    });
    expect(applyHabitualChanges(undefined, 'e', { clear: [], values: { incoterm: 'FOB' } })).toEqual({
      e: { incoterm: 'FOB' },
    });
  });

  it('un valor de la otra familia es un error que dice cuáles van', () => {
    const error = errorOf(() => applyHabitualChanges(undefined, 'abc', { clear: [], values: { incoterm: 'FOB' } }));

    expect(error.message).toBe('`--incoterm` es un valor habitual de la factura E, y este cliente no es del exterior.');
    expect(error.details).toEqual({ campo: 'incoterm' });

    expect(
      errorOf(() => applyHabitualChanges(undefined, 'e', { clear: [], values: { alicuotaIva: '21' } })).message,
    ).toBe('`--alicuota` es un valor habitual de A, B y C, y este cliente es del exterior: se le factura con la E.');
  });

  it('en la E, la forma de pago y la descripción con los largos de WSFEX (C50 y 1770)', () => {
    const error = errorOf(() =>
      applyHabitualChanges(undefined, 'e', { clear: [], values: { formaPago: 'y'.repeat(51) } }),
    );

    expect(error.message).toBe(
      'La forma de pago no puede tener más de 50 caracteres y tiene 51: ARCA lo rechaza. Acortá `--forma-pago`.',
    );
    expect(error.details).toEqual({ campo: 'formaPago' });
    expect(
      errorOf(() => applyHabitualChanges(undefined, 'e', { clear: [], values: { descripcion: 'x'.repeat(4001) } }))
        .details,
    ).toEqual({ campo: 'descripcion' });
    expect(applyHabitualChanges(undefined, 'e', { clear: [], values: { formaPago: 'y'.repeat(50) } })).toEqual({
      e: { formaPago: 'y'.repeat(50) },
    });
  });

  it('cambia sobre lo que tenía y vacía en las dos familias; sin ninguno queda undefined', () => {
    const current = { abc: { codigoMoneda: 'DOL', concepto: 'servicios' }, e: { codigoMoneda: 'DOL' } };

    expect(applyHabitualChanges(current, 'abc', { clear: ['codigoMoneda'], values: { alicuotaIva: '21' } })).toEqual({
      abc: { alicuotaIva: '21', concepto: 'servicios' },
    });
    expect(applyHabitualChanges(current, 'abc', { clear: ['codigoMoneda', 'concepto'], values: {} })).toBeUndefined();
  });
});

describe('lo guardado al facturar', () => {
  it('solo las claves que conoce, con valores válidos: lo de una versión más nueva o roto no se usa', () => {
    const client = companyClient({
      valoresPorDefecto: {
        abc: { alicuotaIva: '22', codigoMoneda: 'DOL', concepto: 'servicios', futuro: true },
        e: { idioma: 'x', incoterm: 'FOB' },
      },
    });

    expect(billingHabitualOf(client)).toEqual({ codigoMoneda: 'DOL', concepto: 'servicios' });
    expect(exportHabitualOf(client)).toEqual({ incoterm: 'FOB' });
  });

  it('solo texto, o número en el idioma y el tipo: un objeto, una lista o un booleano no se usan', () => {
    const client = companyClient({
      valoresPorDefecto: {
        abc: { alicuotaIva: 21, codigoMoneda: ['DOL'], concepto: { a: 1 }, condicionVenta: true, descripcion: 'Abono' },
        e: { formaPago: 7, idioma: '2', incoterm: ['FOB'], tipoExpo: 1 },
      },
    });

    expect(billingHabitualOf(client)).toEqual({ descripcion: 'Abono' });
    expect(exportHabitualOf(client)).toEqual({ tipoExpo: 1 });
  });

  it('un texto de la E más largo que lo que acepta WSFEX no se usa', () => {
    const client = foreignClient({
      valoresPorDefecto: { e: { descripcion: 'x'.repeat(4001), formaPago: 'y'.repeat(51), incoterm: 'FOB' } },
    });

    expect(exportHabitualOf(client)).toEqual({ incoterm: 'FOB' });
  });

  it('la alícuota no va en la C (no discrimina IVA, 10071) y queda para avisar; en A y B sí', () => {
    const habitual = { alicuotaIva: '21', concepto: 'servicios' };

    expect(billingHabitualFor(habitual, getVoucherKindByShortcut('fc'))).toEqual({
      ignored: ['alicuotaIva'],
      values: { concepto: 'servicios' },
    });
    expect(billingHabitualFor(habitual, getVoucherKindByShortcut('rc'))).toMatchObject({ ignored: ['alicuotaIva'] });
    expect(billingHabitualFor(habitual, getVoucherKindByShortcut('fa'))).toEqual({ ignored: [], values: habitual });
    expect(billingHabitualFor(habitual, getVoucherKindByShortcut('fb'))).toEqual({ ignored: [], values: habitual });
  });
});
