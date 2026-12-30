import { describe, expect, it } from 'vitest';

import { InputValidationError } from '../../../lib/errors/app-error';
import { resolvePaymentDateFromDueDay } from '../billing.dates';

describe('resolvePaymentDateFromDueDay', () => {
  it.each([
    ['igual a hoy, es hoy', 15, '20261115', '20261115'],
    ['mayor que hoy, es este mes', 20, '20261115', '20261120'],
    ['menor que hoy, es el mes que viene', 5, '20261115', '20261205'],
    ['menor que hoy en diciembre, es enero del año que viene', 5, '20261231', '20270105'],
    ['el último día de un mes de 31', 31, '20261231', '20261231'],
    ['un 31 de enero, el mes que viene es febrero y no marzo', 28, '20270131', '20270228'],
    ['el 29 de febrero de un año bisiesto', 29, '20280210', '20280229'],
    ['el 29 de febrero bisiesto, desde fin de enero', 29, '20280131', '20280229'],
  ])('%s', (_case, dueDay, today, expected) => {
    expect(resolvePaymentDateFromDueDay(dueDay, today)).toBe(expected);
  });

  it.each([
    ['31 en un mes de 30', 31, '20261110', 'noviembre de 2026'],
    ['29 de febrero de un año común', 29, '20270210', 'febrero de 2027'],
    ['29 de febrero de un año común, desde fin de enero', 29, '20270131', 'febrero de 2027'],
    ['30 de febrero de un año bisiesto', 30, '20280131', 'febrero de 2028'],
  ])('un día que no existe es un error: %s', (_case, dueDay, today, month) => {
    expect(() => resolvePaymentDateFromDueDay(dueDay, today)).toThrow(
      new InputValidationError(`\`--dia ${dueDay}\` no existe en ${month}. Indicá la fecha exacta con \`--vto\`.`),
    );
  });
});
