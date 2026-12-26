import { Command } from 'commander';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { VoucherShortcut } from '../../../modules/catalog/voucher-kind.types';
import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { billingAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway } from '../../../testing/arca-gateways';
import type { CliArcaRuntime } from '../../arca-runtime';
import { registerBillingCommandOptions } from '../billing.command.options';
import {
  type BillingCommandDependencies,
  type BillingCommandGateways,
  executeBillingCommand,
} from '../billing.command.shared';

const spinner = { stop: vi.fn() };

// En una terminal el comando muestra un spinner; aca se ve si se detiene siempre.
vi.mock('../../spinner', () => ({ startSpinner: () => spinner }));

/** Lo que devuelve wsfe al autorizar, recortado a lo que lee arcli. */
function authorization(result: 'A' | 'R') {
  return {
    cae: result === 'A' ? '75123456789012' : '',
    caeFchVto: result === 'A' ? '20261130' : '',
    response: {
      FeDetResp: {
        FECAEDetResponse: [
          {
            CbteDesde: 42,
            CbteHasta: 42,
            ...(result === 'R'
              ? { Observaciones: { Obs: [{ Code: 10243, Msg: 'Condicion IVA receptor no valida' }] } }
              : {}),
            Resultado: result,
          },
        ],
      },
    },
  };
}

function gateways(overrides: Partial<BillingCommandGateways['billing']> = {}): BillingCommandGateways {
  return {
    billing: fakeBillingGateway({ createVoucher: vi.fn(async () => billingAnswer(authorization('A'))), ...overrides }),
    fce: { getObligation: vi.fn() } as never,
    fceRegistry: { getVoucherState: vi.fn(async () => undefined) },
    history: { getLastNumber: vi.fn(async () => 0), getVoucher: vi.fn(async () => undefined) },
    padron: { getTaxpayer: vi.fn(async () => null) },
  };
}

function runtime(outputJson: boolean, config: Record<string, unknown> = {}): CliArcaRuntime {
  return {
    certificateNotices: [],
    config: arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 3, ...config }),
    context: { cuit: 20111111112 },
    cuit: 20111111112,
    environment: 'testing',
    outputJson,
    outputRaw: false,
    pointOfSale: 3,
  } as unknown as CliArcaRuntime;
}

let stdout = '';
let directory = '';

async function run(
  args: readonly string[],
  options: {
    readonly config?: Record<string, unknown>;
    readonly gateways?: BillingCommandGateways;
    readonly json?: boolean;
    readonly shortcut?: VoucherShortcut;
  } = {},
): Promise<BillingCommandGateways> {
  const shortcut = options.shortcut ?? 'fc';
  const command = new Command(shortcut);
  const used = options.gateways ?? gateways();
  const dependencies: BillingCommandDependencies = {
    createGateways: () => used,
    resolveRuntime: () => runtime(options.json ?? true, options.config),
  };

  registerBillingCommandOptions(command);
  command.parse(['node', shortcut, ...args]);
  await executeBillingCommand(command, shortcut, {}, dependencies);

  return used;
}

const BASE = ['-m', '1000', '--cs', '--cfinal'];

beforeEach(() => {
  stdout = '';
  directory = mkdtempSync(join(tmpdir(), 'arcli-command-'));
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout += String(chunk);

    return true;
  });
  spinner.stop.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  rmSync(directory, { force: true, recursive: true });
});

describe('executeBillingCommand con --json', () => {
  it('la vista previa escribe un solo JSON en stdout y no emite', async () => {
    const used = await run([...BASE, '--previsualizar']);

    expect(JSON.parse(stdout)).toMatchObject({ estado: 'previsualizacion', previsualizacion: true });
    expect(used.billing.createVoucher).not.toHaveBeenCalled();
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('emitido y aprobado: un JSON con el CAE y exit 0', async () => {
    await run([...BASE, '--emitir']);

    expect(JSON.parse(stdout)).toMatchObject({ cae: '75123456789012', estado: 'aprobado' });
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('rechazado por ARCA: el resultado sale igual, con exit 2', async () => {
    await run([...BASE, '--emitir'], {
      gateways: gateways({ createVoucher: vi.fn(async () => billingAnswer(authorization('R'))) }),
    });

    expect(JSON.parse(stdout)).toMatchObject({ estado: 'rechazado' });
    expect(process.exitCode).toBe(2);
  });

  it('en moneda extranjera avisa la cotizacion oficial, como en el modo interactivo', async () => {
    await run([...BASE, '--moneda', 'USD', '--previsualizar']);

    expect(JSON.parse(stdout).avisos).toEqual([expect.stringContaining('cotización oficial')]);
  });

  it('un lote que se corta escribe los ya emitidos y despues falla con el indice', async () => {
    const path = join(directory, 'lote.json');
    const createVoucher = vi
      .fn()
      .mockImplementationOnce(async () => billingAnswer(authorization('A')))
      .mockRejectedValueOnce(new Error('socket hang up'));

    writeFileSync(
      path,
      JSON.stringify([
        {
          concepto: 'servicios',
          emitir: true,
          ivaReceptor: 'consumidor-final',
          montoTotal: 1000,
          tipoDocumento: 'consumidor-final',
        },
        {
          concepto: 'servicios',
          emitir: true,
          ivaReceptor: 'consumidor-final',
          montoTotal: 2000,
          tipoDocumento: 'consumidor-final',
        },
      ]),
    );

    await expect(run(['--cargar', path], { gateways: gateways({ createVoucher }) })).rejects.toMatchObject({
      code: 'BATCH_EMISSION_ERROR',
    });

    const written = JSON.parse(stdout) as unknown[];

    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ cae: '75123456789012' });
  });
});

describe('executeBillingCommand en una terminal', () => {
  it('detiene el spinner si la emision falla', async () => {
    const failing = gateways({ createVoucher: vi.fn(async () => Promise.reject(new Error('socket hang up'))) });

    await expect(run([...BASE, '--emitir'], { gateways: failing, json: false })).rejects.toMatchObject({
      code: 'EMISSION_UNCERTAIN',
    });
    expect(spinner.stop).toHaveBeenCalled();
  });
});

/** Las claves de la tabla "Caso simple" de docs/input-output.md, que es el contrato del `--json`. */
function documentedSummaryKeys(): string[] {
  const doc = readFileSync(new URL('../../../../docs/input-output.md', import.meta.url), 'utf8');
  const section = doc.split('### Caso simple')[1]?.split('\n### ')[0] ?? '';

  return [...section.matchAll(/^\| `(\w+)`/gm)].map((match) => match[1] as string);
}

/**
 * Opcionales: `clienteGuardado` solo con un cliente guardado (`--cliente`), `deprecado` solo con errores o eventos de
 * ARCA, `emisor` solo con mas de un CUIT, y `pdf` solo si se intento generar.
 */
const OPTIONAL_KEYS = new Set(['email', 'clienteGuardado', 'deprecado', 'emisor', 'pdf']);

/** El contrato tambien escrito aca, para que un cambio en la doc o en el codigo se vea en el diff del test. */
const SUMMARY_KEYS = [
  'atajo',
  'avisos',
  'cae',
  'caeVencimiento',
  'comprobante',
  'entorno',
  'errores',
  'estado',
  'eventos',
  'guardadoLocal',
  'numero',
  'observacion',
  'observaciones',
  'previsualizacion',
  'puntoVenta',
  'resultado',
  'solicitud',
  'sugerencias',
  'tipoArca',
];

const keysOf = (value: unknown): string[] => Object.keys(value as Record<string, unknown>).sort();

function writeBatch(items: number): string {
  const path = join(directory, 'lote.json');

  writeFileSync(
    path,
    JSON.stringify(
      Array.from({ length: items }, (_, position) => ({
        concepto: 'servicios',
        ivaReceptor: 'consumidor-final',
        montoTotal: 1000 * (position + 1),
        tipoDocumento: 'consumidor-final',
      })),
    ),
  );

  return path;
}

describe('contrato del --json (docs/input-output.md)', () => {
  it('la tabla de la doc lista las mismas claves que fija este test', () => {
    expect(
      documentedSummaryKeys()
        .filter((key) => !OPTIONAL_KEYS.has(key))
        .sort(),
    ).toEqual(SUMMARY_KEYS);
  });

  it('la vista previa trae exactamente las claves documentadas, sin numero ni resultado', async () => {
    await run([...BASE, '--previsualizar']);

    const json = JSON.parse(stdout);

    expect(keysOf(json)).toEqual(SUMMARY_KEYS);
    expect(json).toMatchObject({
      atajo: 'fc',
      cae: null,
      caeVencimiento: null,
      comprobante: 'Factura C',
      entorno: 'testing',
      errores: [],
      estado: 'previsualizacion',
      eventos: [],
      numero: null,
      previsualizacion: true,
      puntoVenta: 3,
      resultado: null,
      tipoArca: 11,
    });
  });

  it('un comprobante aprobado trae exactamente las claves documentadas, con el numero en la solicitud', async () => {
    await run([...BASE, '--emitir']);

    const json = JSON.parse(stdout);

    expect(keysOf(json)).toEqual(SUMMARY_KEYS);
    expect(json).toMatchObject({
      cae: '75123456789012',
      caeVencimiento: '20261130',
      estado: 'aprobado',
      numero: 42,
      previsualizacion: false,
      resultado: 'A',
      solicitud: { CbteDesde: 42, CbteHasta: 42 },
    });
  });

  it('--bruto suma solo `respuesta`, con la del SDK si se emitio', async () => {
    await run([...BASE, '--emitir', '--bruto']);

    const json = JSON.parse(stdout);

    expect(keysOf(json)).toEqual([...SUMMARY_KEYS, 'respuesta'].sort());
    expect(json.respuesta).toMatchObject({ cae: '75123456789012', caeFchVto: '20261130' });
  });

  it('--bruto en la vista previa: `respuesta` es el mensaje, no null', async () => {
    await run([...BASE, '--previsualizar', '--bruto']);

    expect(JSON.parse(stdout).respuesta).toEqual({
      mensaje: 'Sin emisión real. Usá `--emitir` para obtener una respuesta de ARCA.',
    });
  });

  it('un lote es un array: cada item suma `indice` desde 1 y, con --bruto, su `respuesta`', async () => {
    await run(['--cargar', writeBatch(2), '--previsualizar', '--bruto']);

    const json = JSON.parse(stdout) as unknown[];

    expect(json.map((item) => (item as { indice: number }).indice)).toEqual([1, 2]);
    json.forEach((item) => expect(keysOf(item)).toEqual([...SUMMARY_KEYS, 'indice', 'respuesta'].sort()));
  });

  it('un array de un solo elemento tambien es un lote', async () => {
    await run(['--cargar', writeBatch(1), '--previsualizar']);

    expect(JSON.parse(stdout)).toEqual([expect.objectContaining({ indice: 1 })]);
  });
});

describe('sin flag de emision no se emite (el comando entero, con --json)', () => {
  it('sin --emitir ni --previsualizar queda en vista previa y no llama a createVoucher', async () => {
    const used = await run(BASE);

    expect(JSON.parse(stdout)).toMatchObject({ estado: 'previsualizacion', previsualizacion: true });
    expect(used.billing.createVoucher).not.toHaveBeenCalled();
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('un lote sin "emitir" tampoco emite ninguno', async () => {
    const used = await run(['--cargar', writeBatch(2)]);

    expect(JSON.parse(stdout)).toEqual([
      expect.objectContaining({ estado: 'previsualizacion' }),
      expect.objectContaining({ estado: 'previsualizacion' }),
    ]);
    expect(used.billing.createVoucher).not.toHaveBeenCalled();
  });

  it('con emitir true en la config emite sin flags', async () => {
    const used = await run(BASE, { config: { output: { emitirPorDefecto: true } } });

    expect(JSON.parse(stdout)).toMatchObject({ estado: 'aprobado', previsualizacion: false });
    expect(used.billing.createVoucher).toHaveBeenCalledTimes(1);
  });

  it('--previsualizar le gana a emitir true en la config', async () => {
    const used = await run([...BASE, '--previsualizar'], { config: { output: { emitirPorDefecto: true } } });

    expect(JSON.parse(stdout)).toMatchObject({ estado: 'previsualizacion' });
    expect(used.billing.createVoucher).not.toHaveBeenCalled();
  });
});

/** Una factura C 3-12 de $ 800 y una FCE A 3-7 de $ 5.000, tal como las devuelve ARCA. */
function issued(overrides: Partial<IssuedVoucher> = {}): IssuedVoucher {
  return {
    currency: 'PES',
    date: '20260310',
    documentNumber: 0,
    documentTypeCode: 99,
    ivaAmount: 0,
    netAmount: 800,
    number: 12,
    result: 'A',
    total: 800,
    ...overrides,
  };
}

function withAssociated(voucher: IssuedVoucher | undefined): BillingCommandGateways {
  return { ...gateways(), history: { getLastNumber: vi.fn(async () => 12), getVoucher: vi.fn(async () => voucher) } };
}

const CREDIT_NOTE_C = [
  '-m',
  '1000',
  '--cs',
  '--cfinal',
  '--ac',
  'fc',
  '--apv',
  '3',
  '--ar',
  '12',
  '--acuit',
  '20111111112',
];
const CREDIT_NOTE_FCE = [
  ...['-m', '1000', '--cs', '--cuit', '30709965812', '--ir-ri', '--fecha', '18/03/2026'],
  ...['--ac', 'fcea', '--apv', '3', '--ar', '7'],
];

describe('notas con el asociado consultado en ARCA una vez, antes de la vista previa (REV-45, REV-46)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-18T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('la vista previa de una NC mayor que su factura ya es un error, con la sugerencia', async () => {
    const used = withAssociated(issued());

    await expect(run(CREDIT_NOTE_C, { gateways: used, shortcut: 'ncc' })).rejects.toMatchObject({
      code: 'INPUT_VALIDATION_ERROR',
      message: 'La nota de crédito por $ 1.000 no puede superar el total de la factura C 00003-00000012, de $ 800.',
      suggestion: 'Para anularla entera usá `--monto 800`.',
    });
    expect(used.history.getVoucher).toHaveBeenCalledTimes(1);
    expect(used.billing.createVoucher).not.toHaveBeenCalled();
  });

  it('una NC dentro del total se emite consultando el asociado una sola vez', async () => {
    const used = await run([...CREDIT_NOTE_C, '--emitir'], {
      gateways: withAssociated(issued({ total: 1000 })),
      shortcut: 'ncc',
    });

    expect(JSON.parse(stdout)).toMatchObject({ estado: 'aprobado' });
    expect(used.history.getVoucher).toHaveBeenCalledTimes(1);
    expect(used.billing.createVoucher).toHaveBeenCalledTimes(1);
  });

  it('si ARCA no responde, la NC se previsualiza igual, con un aviso', async () => {
    const used = {
      ...gateways(),
      history: {
        getLastNumber: vi.fn(async () => 12),
        getVoucher: vi.fn(async () => Promise.reject(new Error('timeout'))),
      },
    };

    await run(CREDIT_NOTE_C, { gateways: used, shortcut: 'ncc' });

    expect(JSON.parse(stdout)).toMatchObject({
      avisos: [expect.stringContaining('No se pudo verificar en ARCA que la nota de crédito no supere')],
      estado: 'previsualizacion',
    });
  });

  it('en un lote, una NC mayor que su factura sale en la vista previa con su indice', async () => {
    const path = join(directory, 'notas.json');
    const item = (montoTotal: number) => ({
      comprobanteAsociado: { atajo: 'fc', cuit: '20111111112', numero: 12, puntoVenta: 3 },
      concepto: 'servicios',
      ivaReceptor: 'consumidor-final',
      montoTotal,
      tipoDocumento: 'consumidor-final',
    });

    writeFileSync(path, JSON.stringify([item(500), item(5000)]));

    const used = withAssociated(issued());

    await expect(run(['--cargar', path], { gateways: used, shortcut: 'ncc' })).rejects.toMatchObject({
      code: 'BATCH_VALIDATION_ERROR',
      message: expect.stringContaining('#2: La nota de crédito por $ 5.000 no puede superar'),
    });
    expect(used.billing.createVoucher).not.toHaveBeenCalled();
  });

  it('la vista previa de una nota FCE sin --afecha ya trae la fecha del asociado', async () => {
    const used = await run(CREDIT_NOTE_FCE, {
      gateways: withAssociated(issued({ date: '20260305', documentNumber: 30709965812, number: 7, total: 5000 })),
      shortcut: 'ncea',
    });

    expect(JSON.parse(stdout)).toMatchObject({
      estado: 'previsualizacion',
      solicitud: { CbtesAsoc: [expect.objectContaining({ CbteFch: '20260305', Nro: 7, Tipo: 201 })] },
    });
    expect(used.history.getVoucher).toHaveBeenCalledWith(7, 3, 201);
  });

  it('una NC FCE de anulación avisa en `avisos` si el comprador no rechazó el asociado (10154)', async () => {
    const used = {
      ...withAssociated(issued({ date: '20260305', documentNumber: 30709965812, number: 7, total: 5000 })),
      fceRegistry: { getVoucherState: vi.fn(async () => 'Recepcionado' as const) },
    };

    await run([...CREDIT_NOTE_FCE, '--anulacion'], { gateways: used, shortcut: 'ncea' });

    expect(JSON.parse(stdout)).toMatchObject({
      avisos: [expect.stringContaining('ARCA la rechaza con el error 10154')],
      estado: 'previsualizacion',
    });
    expect(used.fceRegistry.getVoucherState).toHaveBeenCalledWith({
      arcaType: 201,
      cuit: 20111111112,
      number: 7,
      pointOfSale: 3,
    });
  });

  it('si ARCA rechaza la anulación con 10154, `sugerencias` explica que el comprador tiene que rechazar', async () => {
    const used = withAssociated(issued({ date: '20260305', documentNumber: 30709965812, number: 7, total: 5000 }));

    used.billing.createVoucher = vi.fn(async () =>
      billingAnswer({
        cae: '',
        caeFchVto: '',
        response: {
          Errors: { Err: [{ Code: 10154, Msg: 'Comprobante electronico autorizado, NO rechazado por el Comprador' }] },
          FeDetResp: { FECAEDetResponse: [{ CbteDesde: 42, CbteHasta: 42, Resultado: 'R' }] },
        },
      }),
    ) as never;

    await run([...CREDIT_NOTE_FCE, '--anulacion', '--emitir'], { gateways: used, shortcut: 'ncea' });

    expect(JSON.parse(stdout)).toMatchObject({
      estado: 'rechazado',
      sugerencias: [expect.stringContaining('el comprador haya rechazado antes el comprobante asociado')],
    });
    expect(process.exitCode).toBe(2);
  });

  it('una nota FCE sin --afecha se emite con la fecha del asociado, sin volver a consultarlo', async () => {
    const used = await run([...CREDIT_NOTE_FCE, '--emitir'], {
      gateways: withAssociated(issued({ date: '20260305', documentNumber: 30709965812, number: 7, total: 5000 })),
      shortcut: 'ncea',
    });

    expect(used.history.getVoucher).toHaveBeenCalledTimes(1);
    expect(used.billing.createVoucher).toHaveBeenCalledWith(
      expect.objectContaining({ CbtesAsoc: [expect.objectContaining({ CbteFch: '20260305', Nro: 7, Tipo: 201 })] }),
    );
  });
});

/** Lo que entró en #217 y #220, recorriendo el comando entero como lo escribe una persona, con ARCA mockeado. */
describe('reglas de ARCA con flags (#217, #220)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Miércoles 18/11/2026.
    vi.setSystemTime(new Date('2026-11-18T12:00:00-03:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('`fb --misma-moneda --fecha -2` pide la cotización del día hábil anterior a esa fecha (10038)', async () => {
    const used = await run(
      ['--cs', '-m', '10', '--cfinal', '--moneda', 'USD', '--misma-moneda', '--fecha', '-2', '--previsualizar'],
      { shortcut: 'fb' },
    );

    // La fecha es el lunes 16/11: ARCA busca hacia atrás desde el domingo 15.
    expect(used.billing.getQuotation).toHaveBeenCalledWith('DOL', '20261115');
    expect(JSON.parse(stdout)).toMatchObject({
      estado: 'previsualizacion',
      solicitud: { CanMisMonExt: 'S', CbteFch: '20261116', MonCotiz: 1000, MonId: 'DOL' },
    });
  });

  it('`--misma-moneda` con una fecha futura usa la cotización vigente', async () => {
    const used = await run(
      ['--cs', '-m', '10', '--cfinal', '--moneda', 'USD', '--misma-moneda', '--fecha', '+2', '--previsualizar'],
      { shortcut: 'fb' },
    );

    expect(used.billing.getQuotation).toHaveBeenCalledWith('DOL');
    expect(JSON.parse(stdout)).toMatchObject({ solicitud: { CbteFch: '20261120' } });
  });

  it('`fa --dni` frena con el 10013 y sugiere la Factura B', async () => {
    const used = gateways();

    await expect(
      run(['-m', '1210', '--cs', '--dni', '12345678', '--ir-ri'], { gateways: used, shortcut: 'fa' }),
    ).rejects.toMatchObject({
      code: 'INPUT_VALIDATION_ERROR',
      message: expect.stringContaining('ARCA rechaza un comprobante A con DNI (error 10013)'),
      suggestion: expect.stringContaining('emití el comprobante B (`fb`)'),
    });
    expect(used.billing.createVoucher).not.toHaveBeenCalled();
  });

  it('`--dni` de 6 dígitos pasa y de 5 es error', async () => {
    await run(['-m', '1210', '--cs', '--dni', '123456', '--ir-cf'], { shortcut: 'fb' });

    expect(JSON.parse(stdout)).toMatchObject({ solicitud: { DocNro: 123456, DocTipo: 96 } });
    await expect(run(['-m', '1210', '--cs', '--dni', '12345', '--ir-cf'], { shortcut: 'fb' })).rejects.toThrow(
      /de 6 a 8 dígitos/,
    );
  });

  it('una NC común sin `--acuit` va con el CUIT emisor en el asociado', async () => {
    const used = await run(['-m', '100', '--cs', '--cfinal', '--ac', 'fc', '--apv', '3', '--ar', '12'], {
      gateways: withAssociated(issued({ date: '20261110' })),
      shortcut: 'ncc',
    });

    expect(used.history.getVoucher).toHaveBeenCalledWith(12, 3, 11);
    expect(JSON.parse(stdout)).toMatchObject({
      estado: 'previsualizacion',
      solicitud: { CbtesAsoc: [expect.objectContaining({ Cuit: '20111111112', Nro: 12, PtoVta: 3, Tipo: 11 })] },
    });
  });

  it('el receptor con el CUIT de la config frena con el 10069', async () => {
    await expect(
      run(['-m', '1000', '--cs', '--cuit', '20111111112', '--ir-rm'], { shortcut: 'fc' }),
    ).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR', message: expect.stringContaining('error 10069') });
  });

  it('`fc --sd mes-pasado --sh mes-pasado --vto +10` manda las fechas resueltas, nunca la palabra (REV-28)', async () => {
    await run(['-m', '50.000', '--cs', '--cfinal', '--sd', 'mes-pasado', '--sh', 'mes-pasado', '--vto', '+10']);

    expect(JSON.parse(stdout)).toMatchObject({
      solicitud: { FchServDesde: '20261001', FchServHasta: '20261031', FchVtoPago: '20261128' },
    });
    expect(stdout).not.toMatch(/mes-pasado|\+10/);
  });
});
