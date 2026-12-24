import { Command } from 'commander';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import { fakeBillingGateway } from '../../../testing/arca-gateways';
import type { CliArcaRuntime } from '../../arca-runtime';
import { registerBillingCommandOptions } from '../billing.command.options';
import { type BillingCommandGateways, executeBillingCommand } from '../billing.command.shared';

/**
 * Los lotes de `ejemplos/` (ver `ejemplos/README.md`), por el comando `fc --cargar` real y sin red: los validos
 * pasan la validacion local y el de errores se corta entero antes de llamar a ARCA. Si cambias un lote, cambia
 * este test; si cambia un mensaje o un codigo, el lote de errores tiene que seguir mostrando cada caso.
 */
const example = (file: string) => fileURLToPath(new URL(`../../../../ejemplos/${file}`, import.meta.url));

vi.mock('../../spinner', () => ({ startSpinner: () => ({ stop: vi.fn() }) }));

function gateways(): BillingCommandGateways {
  return {
    billing: fakeBillingGateway(),
    fce: { getObligation: vi.fn() } as never,
    fceRegistry: { getVoucherState: vi.fn(async () => undefined) },
    history: { getLastNumber: vi.fn(async () => 0), getVoucher: vi.fn(async () => undefined) },
    padron: { getTaxpayer: vi.fn(async () => null) },
  };
}

const runtime = {
  certificateNotices: [],
  config: arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 3 }),
  context: { cuit: 20111111112 },
  cuit: 20111111112,
  environment: 'testing',
  outputJson: true,
  outputRaw: false,
  pointOfSale: 3,
} as unknown as CliArcaRuntime;

let stdout = '';

async function cargar(
  file: string,
  flags: readonly string[],
  used: BillingCommandGateways = gateways(),
): Promise<BillingCommandGateways> {
  const command = new Command('fc');

  registerBillingCommandOptions(command);
  command.parse(['node', 'fc', '--cargar', example(file), ...flags]);
  await executeBillingCommand(command, 'fc', {}, { createGateways: () => used, resolveRuntime: () => runtime });

  return used;
}

/** Ninguna llamada a ARCA: ni emitir, ni el numero siguiente, ni la cotizacion, ni el padron. */
function expectNoArcaCalls(used: BillingCommandGateways): void {
  expect(used.billing.createVoucher).not.toHaveBeenCalled();
  expect(used.billing.getNextVoucherNumber).not.toHaveBeenCalled();
  expect(used.billing.getQuotation).not.toHaveBeenCalled();
  expect(used.history.getLastNumber).not.toHaveBeenCalled();
  expect(used.padron.getTaxpayer).not.toHaveBeenCalled();
}

beforeEach(() => {
  stdout = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout += String(chunk);

    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
});

describe('lotes validos de ejemplos/', () => {
  it.each([
    ['lote-facturas.json', 3],
    ['lote-facturas-50.json', 50],
  ])('%s pasa la validacion local: la vista previa trae sus %i comprobantes y no emite', async (file, total) => {
    const used = await cargar(file, ['--previsualizar']);
    const results = JSON.parse(stdout) as Array<{ atajo: string; estado: string; indice: number }>;

    expect(results.map((result) => result.indice)).toEqual(Array.from({ length: total }, (_, index) => index + 1));
    expect(results.every((result) => result.atajo === 'fc' && result.estado === 'previsualizacion')).toBe(true);
    expect(used.billing.createVoucher).not.toHaveBeenCalled();
    expect(process.exitCode ?? 0).toBe(0);
  });
});

describe('lote-con-errores.json', () => {
  /** Lo que tiene mal cada uno (el #1 y el #5 son validos), con un pedazo del mensaje que lo identifica. */
  const EXPECTED_ERRORS: ReadonlyArray<readonly [indice: number, fragmento: string]> = [
    [2, 'el dígito verificador no coincide'],
    [3, 'tiene que ser mayor a 0'],
    [4, 'tiene que ser mayor a 0'],
    [6, 'La factura C requiere documento del receptor'],
    [7, 'Tipo de documento tiene un valor no soportado'],
    [8, 'está fuera de rango para la factura C'],
    [9, 'La clave "importe" no existe'],
    [10, 'IVA receptor tiene un valor no soportado'],
  ];

  it('con --emitir da BATCH_VALIDATION_ERROR con cada indice y su codigo, sin llamar a ARCA', async () => {
    const used = gateways();

    await expect(cargar('lote-con-errores.json', ['--emitir'], used)).rejects.toMatchObject({
      code: 'BATCH_VALIDATION_ERROR',
      details: {
        comprobantes: EXPECTED_ERRORS.map(([indice, fragmento]) => ({
          codigo: 'INPUT_VALIDATION_ERROR',
          error: expect.stringContaining(fragmento),
          indice,
        })),
      },
      message: expect.stringContaining('8 de 10 comprobantes del lote tienen errores. No se emitió ninguno.'),
    });
    expectNoArcaCalls(used);
    expect(stdout).toBe('');
  });
});
