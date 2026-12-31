import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

import { assertArcaTestingReady } from './arca-guard';

/**
 * El `arcli` compilado contra ARCA testing, con tu config y tu certificado de testing. Solo local y a pedido
 * (`bun run build && bun run test:arca`): nunca en el CI, porque necesita credenciales. Todo corre con `--testing`, que el
 * helper agrega siempre, asi que no puede tocar produccion. Emite comprobantes de prueba, sin validez fiscal.
 */
const CLI = resolve('dist/cli/index.js');

/** CUITs de prueba de ARCA testing: uno con padron completo y uno obligado a recibir FCE. */
const PADRON_CUIT = '20201797064';
const FCE_OBLIGATED_CUIT = '30546689979';

/** Punto de venta de exportacion (WSFEX) de tu testing, con al menos una factura E. Sin la variable, se saltean. */
const EXPORT_POINT_OF_SALE = process.env.ARCLI_ARCA_PV_E?.trim();

function arcli(...args: string[]): { readonly code: number | null; readonly json: Record<string, unknown> } {
  const result = spawnSync(process.execPath, [CLI, ...args, '--testing', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0', NO_UPDATE_NOTIFIER: '1' },
    timeout: 90_000,
  });
  const output = result.status === 0 ? result.stdout : result.stderr || result.stdout;

  return { code: result.status, json: JSON.parse(output) as Record<string, unknown> };
}

beforeAll(() => {
  assertArcaTestingReady();
});

describe('ARCA testing', () => {
  it('estado: los servidores responden y la config está lista', () => {
    const { code, json } = arcli('estado');

    expect(code).toBe(0);
    expect(json).toMatchObject({
      entorno: 'testing',
      listo: true,
      servidores: { aplicacion: 'OK', autenticacion: 'OK', baseDeDatos: 'OK' },
    });
  });

  it('parametros: la tabla de alícuotas trae el 21%', () => {
    const { code, json } = arcli('parametros', 'alicuotas');

    expect(code).toBe(0);
    expect(json.valores).toEqual(expect.arrayContaining([expect.objectContaining({ descripcion: '21%', id: '5' })]));
  });

  it('padron: el CUIT de prueba trae nombre y condición frente al IVA', () => {
    const { code, json } = arcli('padron', PADRON_CUIT);

    expect(code).toBe(0);
    expect(json).toMatchObject({ entorno: 'testing', nombre: expect.any(String) });
    expect(json.condicionIva).toBeTruthy();
  });

  it('fce obligado: el CUIT de prueba está obligado desde un monto', () => {
    const { code, json } = arcli('fce', 'obligado', FCE_OBLIGATED_CUIT);

    expect(code).toBe(0);
    expect(json).toMatchObject({ montoDesde: expect.any(Number), obligado: true });
  });

  it('fce estado: las FCE emitidas, con su estado', () => {
    const { code, json } = arcli('fce', 'estado');

    expect(code).toBe(0);
    expect(json).toMatchObject({ comprobantes: expect.any(Array), entorno: 'testing', recibidas: false });

    for (const comprobante of json.comprobantes as unknown[]) {
      expect(comprobante).toMatchObject({
        comprobante: expect.any(String),
        estado: expect.stringMatching(/^(pendiente|recibido|aceptado|rechazado|informado)$/),
        estadoDesde: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        fecha: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        numero: expect.any(Number),
        puntoVenta: expect.any(Number),
        receptor: { cuit: expect.stringMatching(/^\d{11}$/) },
        tipoArca: expect.any(Number),
        total: expect.any(Number),
      });
    }
  });

  it('vista previa de una Factura C: consulta ARCA y no emite', () => {
    const { code, json } = arcli('fc', '-m', '1000', '--cs', '--cfinal', '--previsualizar');

    expect(code).toBe(0);
    expect(json).toMatchObject({ cae: null, estado: 'previsualizacion', previsualizacion: true });
  });

  it('emite una Factura C de prueba y la encuentra con consultar', () => {
    const emitted = arcli('fc', '-m', '1', '--cs', '--cfinal', '--emitir');

    expect(emitted.code).toBe(0);
    expect(emitted.json).toMatchObject({ estado: 'aprobado', cae: expect.stringMatching(/^\d{14}$/) });

    const { numero, puntoVenta } = emitted.json as { numero: number; puntoVenta: number };
    const found = arcli('consultar', 'fc', String(numero), '--pv', String(puntoVenta));

    expect(found.code).toBe(0);
    expect(found.json).toMatchObject({ cae: emitted.json.cae, numero, resultado: 'A' });
  });

  it('el lote de ejemplo con errores no emite ninguno, ni los válidos', () => {
    const lastNumber = () =>
      (arcli('ultimos', 'fc', '--cantidad', '1').json.comprobantes as Array<{ numero: number }>)[0]?.numero ?? 0;
    const before = lastNumber();
    const { code, json } = arcli('fc', '--cargar', resolve('ejemplos/lote-con-errores.json'), '--emitir');

    expect(code).not.toBe(0);
    expect(json).toMatchObject({ codigo: 'BATCH_VALIDATION_ERROR' });
    expect(
      (json.detalles as { comprobantes: Array<{ indice: number }> }).comprobantes.map((item) => item.indice),
    ).toEqual([2, 3, 4, 6, 7, 8, 9, 10]);
    expect(lastNumber()).toBe(before);
  });
});

describe.skipIf(!EXPORT_POINT_OF_SALE)('ARCA testing: la E (ARCLI_ARCA_PV_E)', () => {
  const pv = EXPORT_POINT_OF_SALE ?? '';

  it('ultimos fe lista las facturas E y la vista previa sin --numero usa la que sigue', () => {
    const recent = arcli('ultimos', 'fe', '--pv', pv, '--cantidad', '1');

    expect(recent.code).toBe(0);

    const [last] = recent.json.comprobantes as Array<{ numero: number }>;

    expect(last).toBeDefined();

    const preview = arcli(
      'fe',
      '-m',
      '100',
      '--receptor-nombre',
      'ACME LLC',
      '--receptor-domicilio',
      '123 Main St',
      '--pais-destino',
      '212',
      '--actividad',
      '620100',
      '--pv',
      pv,
      '--previsualizar',
    );

    expect(preview.code).toBe(0);
    expect(preview.json).toMatchObject({ estado: 'previsualizacion', numero: (last?.numero ?? 0) + 1 });
  });

  it('una nota de crédito E sobre la última factura E toma sus datos en la vista previa', () => {
    const recent = arcli('ultimos', 'fe', '--pv', pv, '--cantidad', '1');
    const [invoice] = recent.json.comprobantes as Array<{ cliente: string; numero: number }>;
    const preview = arcli('nce', '-m', '1', '--ar', String(invoice?.numero), '--pv', pv, '--previsualizar');

    expect(preview.code).toBe(0);
    expect(preview.json).toMatchObject({
      atajo: 'nce',
      estado: 'previsualizacion',
      exportacion: { cliente: invoice?.cliente, comprobanteAsociado: { atajo: 'fe', numero: invoice?.numero } },
    });
  });
});
