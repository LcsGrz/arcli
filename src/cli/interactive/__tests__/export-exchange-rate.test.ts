import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sdk } from '../../__tests__/clock.fixture';
import { serializeCliError } from '../../error-output';

import { EXPORT_RECEIVER, FE_GOODS, JSON_FE_GOODS } from './input-parity.fixture';
import {
  DO_NOT_EMIT,
  EMIT,
  expectFinished,
  invoiceFlow,
  NO_OPTIONALS,
  type OnePathRun,
  runAssistant,
  runCommand,
  useOnePathFixture,
} from './one-path.fixture';
import { singleExportItem } from './script';

/** La cotización escrita de una E: el aviso si no se pudo comparar y qué dato nombra el error, por cada entrada. */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../prompts', async (original) =>
  (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>()),
);

const profile = useOnePathFixture();

const cargar = (voucher: object): string[] => {
  const path = join(profile.temporaryDirectory('arcli-cotizacion-'), 'comprobante.json');

  writeFileSync(path, JSON.stringify(voucher));

  return ['--cargar', path];
};
const text = ({ after, before }: OnePathRun) => stripVTControlCharacters([...before, ...after].join(''));
const preview = ({ before }: OnePathRun) =>
  stripVTControlCharacters(before.join('')).replace(/[\u2500-\u257f\s]+/g, ' ');

describe('en bienes, si ARCA no contesta la cotización', () => {
  const NOT_COMPARED =
    'No se pudo comparar la cotización con la de ARCA (socket hang up): la puede rechazar si no está entre el 2 % y el 400 % de la oficial (error 1667).';

  beforeEach(() => {
    sdk.wsfex.getParamMonConCotizacion.mockRejectedValue(new Error('socket hang up'));
  });

  it.each<[string, () => string[]]>([
    ['--cm', () => [...FE_GOODS, '--cm', '1450']],
    ['--cargar', () => ['fe', ...cargar({ ...JSON_FE_GOODS, cotizacionMoneda: 1450 })]],
  ])('%s: sale en `avisos` del --json', async (_name, args) => {
    const result = await runCommand([...args(), '--previsualizar', '--json'], { steps: [] });

    expect(result.error).toBeUndefined();
    expect(JSON.parse(text(result))).toMatchObject({ avisos: [NOT_COMPARED], solicitud: { Moneda_ctz: 1450 } });
  });

  it('la vista previa avisa y se puede emitir igual', async () => {
    const steps = [EMIT];
    const result = await runCommand([...FE_GOODS, '--cm', '1450'], { steps });

    expectFinished(result, steps);
    expect(preview(result)).toContain(NOT_COMPARED);
    expect(result.requests).toEqual([expect.objectContaining({ Moneda_ctz: 1450 })]);
  });

  it('el asistente avisa en la vista previa', async () => {
    const steps = [
      ...EXPORT_RECEIVER,
      [/Qué exportás/, 'Bienes'],
      [/Moneda del comprobante/, 'Dólar'],
      [/Cómo te pagan/, 'En pesos'],
      [/^Cotización/, '1450'],
      ...singleExportItem('100', 'Repuestos'),
      [/Incoterm/, 'FOB'],
      [/Permisos de embarque/, ''],
      [/Forma de pago/, 'Transferencia Internacional'],
      NO_OPTIONALS,
      DO_NOT_EMIT,
    ] as const;
    const result = await runAssistant(invoiceFlow, { steps });

    expectFinished(result, steps);
    expect(preview(result)).toContain(NOT_COMPARED);
  });
});

describe('una cotización que no va nombra de dónde vino', () => {
  const FLAG = /`--(?:cm|cotizacion-moneda)`/;
  const KEY = '`"cotizacionMoneda"` del JSON de `--cargar`';
  const SERVICES = { ...JSON_FE_GOODS, incoterm: undefined, tipoExpo: 2 };
  const CASES: ReadonlyArray<readonly [string, object, number]> = [
    ['cero', JSON_FE_GOODS, 0],
    ['con más de 6 decimales', JSON_FE_GOODS, 1200.1234567],
    ['distinta de 1 en pesos', { ...JSON_FE_GOODS, codigoMoneda: 'PES' }, 1200],
    ['distinta de la de aduana en servicios', SERVICES, 900],
  ];
  const shown = ({ error }: OnePathRun) => {
    const { error: message, sugerencia } = serializeCliError(error);

    return [message, sugerencia].filter(Boolean).join(' ');
  };

  it.each(CASES)('%s, en el JSON: la clave, no el flag', async (_name, voucher, cotizacionMoneda) => {
    const result = await runCommand(['fe', ...cargar({ ...voucher, cotizacionMoneda }), '--previsualizar'], {
      steps: [],
    });

    expect(serializeCliError(result.error).codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(shown(result)).toContain(KEY);
    expect(shown(result)).not.toMatch(FLAG);
  });

  it.each(CASES)('%s, en --cm sobre el JSON: el flag', async (_name, voucher, rate) => {
    const args = ['fe', ...cargar({ ...voucher, cotizacionMoneda: 1450 }), `--cm=${rate}`, '--previsualizar'];
    const result = await runCommand(args, { steps: [] });

    expect(shown(result)).toMatch(FLAG);
    expect(shown(result)).not.toContain('cotizacionMoneda');
  });

  it.each<[string, (rate: number) => string[], string]>([
    ['del JSON', (cotizacionMoneda) => ['fe', ...cargar({ ...JSON_FE_GOODS, cotizacionMoneda })], KEY],
    ['de --cm', (rate) => [...FE_GOODS, `--cm=${rate}`], '`--cm`'],
  ])('fuera de rango en bienes, el aviso nombra la %s', async (_name, args, named) => {
    const result = await runCommand([...args(9000), '--previsualizar', '--json'], { steps: [] });
    const { avisos } = JSON.parse(text(result)) as { readonly avisos: readonly string[] };

    expect(avisos).toEqual([expect.stringContaining(`(error 1667): revisá ${named}.`)]);
  });

  it('en una nota de servicios, distinta de la del asociado', async () => {
    const note = {
      comprobanteAsociado: { numero: 1, puntoVenta: 3 },
      cotizacionMoneda: 900,
      items: JSON_FE_GOODS.items,
    };

    sdk.wsfex.getCmp.mockImplementation(async (...args: unknown[]) => {
      const answer = (await originalGetCmp?.(...args)) as { FEXGetCMPResult: { FEXResultGet: object } };

      Object.assign(answer.FEXGetCMPResult.FEXResultGet, { Moneda_ctz: 1450, Moneda_Id: 'DOL' });

      return structuredClone(answer);
    });

    const fromFile = await runCommand(['nce', ...cargar(note), '--previsualizar'], { steps: [] });
    const fromFlag = await runCommand(['nce', ...cargar(note), '--cm', '950', '--previsualizar'], { steps: [] });

    expect(shown(fromFile)).toContain('error 2053');
    expect(shown(fromFile)).toContain(KEY);
    expect(shown(fromFlag)).toContain('Sacá `--cotizacion-moneda`');
  });

  let originalGetCmp: ((...args: unknown[]) => unknown) | undefined;

  beforeEach(() => {
    originalGetCmp = sdk.wsfex.getCmp.getMockImplementation();
  });
});
