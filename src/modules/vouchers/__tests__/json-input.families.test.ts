import { describe, expect, it } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { parseBillingJsonInput } from '../../billing/billing.json-input';
import { readExportJsonInput } from '../../export/export.json-input';

/** La validación del JSON de `--cargar`: el mismo error y las mismas pistas en las dos familias. */

/** Los flags que en las dos familias nombran la misma clave. */
const COMMON_HINTS = {
  ac: 'comprobanteAsociado.atajo',
  acuit: 'comprobanteAsociado.cuit',
  apv: 'comprobanteAsociado.puntoVenta',
  ar: 'comprobanteAsociado.numero',
  at: 'comprobanteAsociado.tipo',
  cm: 'cotizacionMoneda',
  exportarpdf: 'pdf',
  fecha: 'fechaComprobante',
  mda: 'codigoMoneda',
  moneda: 'codigoMoneda',
  monto: 'montoTotal',
  pv: 'puntoVenta',
  sinpdf: 'pdf',
};

function failureOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('no falló');
}

describe.each([
  ['A, B y C', parseBillingJsonInput],
  ['E', readExportJsonInput],
])('el JSON de --cargar en %s', (family, parse) => {
  // `monto` es una clave deprecada de la E: ahí no es un error.
  const hints = Object.entries(COMMON_HINTS).filter(([flag]) => family !== 'E' || flag !== 'monto');

  it.each(hints)('la clave %s sugiere %s', (flag, key) => {
    expect(failureOf(() => parse({ [flag]: 'x' }))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: `En el JSON de \`--cargar\`: La clave "${flag}" no existe: ¿quisiste decir "${key}"?`,
    });
  });

  it('informa todos los problemas, con la clave de cada uno en los detalles', () => {
    expect(failureOf(() => parse({ codigoMoneda: 7, inventada: 1, montoTotal: '10' }))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campos: [{ ruta: ['codigoMoneda'] }, { ruta: ['montoTotal'] }, { ruta: ['inventada'] }] },
      error:
        'En el JSON de `--cargar`: "codigoMoneda" tiene que ser un texto y llegó 7. "montoTotal" tiene que ser un número y llegó el texto "10". Escribilo sin comillas. La clave "inventada" no existe.',
    });
  });

  it('un JSON bien escrito sale igual', () => {
    const input = { codigoMoneda: 'USD', comprobanteAsociado: { numero: 1 }, cotizacionMoneda: 1400, pdf: false };

    expect(parse(input)).toEqual(input);
  });
});
