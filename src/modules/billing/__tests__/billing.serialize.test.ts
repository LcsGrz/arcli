import { describe, expect, it } from 'vitest';

import { VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import { serializeBillingBatch, serializeBillingOutput, serializeBillingResult } from '../billing.serialize';
import type { BillingExecutionResult } from '../billing.types.internal';
import type { UnnumberedVoucherRequest } from '../voucher-request';

import { emitWithBillingAnswer } from './billing-answer.fixture';

/** El `--json` de A, B, C y FCE. El de la E, en `export.serialize.test.ts`. */

const ANSWER = {
  cae: '75123456789012',
  caeFchVto: '20260611',
  response: {
    Events: { Evt: [{ Code: 39, Msg: 'Corte programado' }, 'suelto'] },
    FeDetResp: {
      FECAEDetResponse: [{ CbteDesde: 42, Observaciones: { Obs: [{ Code: 10, Msg: 'Ojo' }] }, Resultado: 'A' }],
    },
  },
};

const RESPONSE = await emitWithBillingAnswer(ANSWER);
const PAYLOAD = { CbteTipo: 11, ImpTotal: 1000, PtoVta: 3 } as UnnumberedVoucherRequest;

function result(overrides: Partial<BillingExecutionResult> = {}): BillingExecutionResult {
  return {
    dryRun: false,
    environment: 'testing',
    payload: PAYLOAD,
    response: RESPONSE,
    voucherKind: VOUCHER_KIND_MAP.fc,
    voucherNumber: 42,
    ...overrides,
  };
}

describe('serializeBillingResult', () => {
  it('el resumen de lo emitido, clave por clave y en orden', () => {
    const json = serializeBillingResult(result());

    expect(json).toStrictEqual({
      atajo: 'fc',
      avisos: [],
      cae: '75123456789012',
      caeVencimiento: '20260611',
      comprobante: 'Factura C',
      deprecado: ['`Code` y `Msg` de `errores` y `eventos` se sacan en la 3.0.0: usá `codigo` y `mensaje`.'],
      entorno: 'testing',
      errores: [],
      estado: 'observado',
      // El que no vino como `{ Code, Msg }` ya sale en castellano, sin las claves deprecadas.
      eventos: [
        { Code: 39, codigo: 39, mensaje: 'Corte programado', Msg: 'Corte programado' },
        { codigo: null, mensaje: 'suelto' },
      ],
      guardadoLocal: null,
      numero: 42,
      observacion: 'Ojo',
      observaciones: ['Ojo'],
      previsualizacion: false,
      puntoVenta: 3,
      resultado: 'A',
      solicitud: { ...PAYLOAD, CbteDesde: 42, CbteHasta: 42 },
      sugerencias: RESPONSE.suggestions,
      tipoArca: 11,
    });
    expect(Object.keys(json).slice(10)).toEqual([
      'guardadoLocal',
      'observaciones',
      'observacion',
      'numero',
      'puntoVenta',
      'solicitud',
      'previsualizacion',
      'resultado',
      'sugerencias',
      'tipoArca',
    ]);
  });

  it('sin número, `numero` es null y la solicitud va como está', () => {
    const json = serializeBillingResult(result({ dryRun: true, voucherNumber: undefined }));

    expect(json).toMatchObject({ numero: null, previsualizacion: true });
    expect(json.solicitud).toBe(PAYLOAD);
  });

  it('--bruto suma `respuesta` al final, sin sacar nada', () => {
    const summary = serializeBillingResult(result());

    expect(summary).not.toHaveProperty('respuesta');
    expect(serializeBillingResult(result(), { raw: true })).toStrictEqual({ ...summary, respuesta: ANSWER });
  });
});

describe('serializeBillingOutput', () => {
  it('uno solo sale como objeto; de un lote, como array aunque sea uno', () => {
    expect(serializeBillingOutput([result()], {})).toEqual(serializeBillingResult(result()));
    expect(serializeBillingOutput([result()], { batch: true, raw: true })).toEqual(
      serializeBillingBatch([result()], { raw: true }),
    );
    expect(serializeBillingOutput([result(), result()], {})).toHaveLength(2);
  });

  it('en un lote, cada uno empieza con su atajo, su índice y su comprobante', () => {
    const [first, second] = serializeBillingBatch([result(), result({ warnings: ['ojo'] })]);

    expect(Object.keys(first ?? {}).slice(0, 4)).toEqual(['atajo', 'indice', 'comprobante', 'avisos']);
    expect(first).toMatchObject({ indice: 1 });
    expect(second).toMatchObject({ avisos: ['ojo'], indice: 2 });
  });
});
