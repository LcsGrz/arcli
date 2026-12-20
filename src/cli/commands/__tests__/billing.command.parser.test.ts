import { Command } from 'commander';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prepareBatch } from '../../../modules/billing/billing.batch-run';
import { type BillingDefaults, billingVoucherDefaults } from '../../../modules/billing/billing.defaults';
import { needsPadronLookup } from '../../../modules/billing/billing.padron';
import type { BillingCommandInput } from '../../../modules/billing/billing.schemas';
import { parseBillingCommandPlan, registerBillingOptions } from '../billing.command.parser';

const temporaryDirectories: string[] = [];

/** Un comprobante suelto por el camino de produccion: el plan de un solo input, sin lote. */
function parseSingleInput(
  command: Command,
  shortcut: Parameters<typeof parseBillingCommandPlan>[1],
  defaults?: BillingDefaults,
): BillingCommandInput {
  const plan = parseBillingCommandPlan(command, shortcut, defaults);

  expect(plan.isBatch).toBe(false);

  return plan.inputs[0] as BillingCommandInput;
}

/** Prepara un lote como `arcli` antes de emitir, sin consultar ARCA: el error es el `BatchValidationError` del comando. */
function prepareFileBatch(command: Command): Promise<BillingCommandInput[]> {
  const plan = parseBillingCommandPlan(command, 'fc');

  return prepareBatch({ inputs: plan.inputs, plan, resolve: async (input) => input });
}

function createCommand(args: string[]): Command {
  const command = new Command();

  registerBillingOptions(command);
  command.parse(['node', 'test', ...args], { from: 'node' });

  return command;
}

function writeJsonInput(content: Record<string, unknown>): string {
  const directory = mkdtempSync(join(tmpdir(), 'arcli-billing-cli-'));
  const inputPath = join(directory, 'comprobante.json');

  temporaryDirectories.push(directory);
  writeFileSync(
    inputPath,
    JSON.stringify({
      concepto: 'servicios',
      ivaReceptor: 'consumidor-final',
      montoTotal: 1000,
      numeroDocumento: 0,
      tipoDocumento: 'consumidor-final',
      ...content,
    }),
    'utf8',
  );

  return inputPath;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('billing.command.parser', () => {
  it('never rounds the JSON total: keeps 2 decimals and rejects more', () => {
    const parse = (montoTotal: number) =>
      parseSingleInput(createCommand(['--cargar', writeJsonInput({ montoTotal })]), 'fc');

    expect(parse(100.55).totalAmount).toBe(100.55);
    expect(parse(1234.5).totalAmount).toBe(1234.5);
    expect(() => parse(1.005)).toThrow(/hasta 2 decimales/);
    expect(() => parse(100.555)).toThrow(/hasta 2 decimales/);
  });

  it('stops values that do not fit in the WSFEv1 fields, from flags or from --cargar (REGLAS-18)', () => {
    const parse = (args: string[]) => parseSingleInput(createCommand(['--cs', '--ir-cf', ...args]), 'ncb');
    const associated = ['--ac', 'fb', '--apv', '1', '--ar', '1'];

    expect(parse(['--monto', '9999999999999,99', ...associated]).totalAmount).toBe(9_999_999_999_999.99);
    expect(() => parse(['--monto', '10000000000000', ...associated])).toThrow(
      'El monto supera el máximo de ARCA: hasta 13 enteros (9.999.999.999.999,99).',
    );
    expect(() => parse(['--cargar', writeJsonInput({ montoTotal: 10_000_000_000_000 }), ...associated])).toThrow(
      /El monto supera el máximo de ARCA/,
    );
    expect(() => parse(['--monto', '100', '--exento', '10000000000000', ...associated])).toThrow(
      /El importe exento supera el máximo de ARCA/,
    );

    expect(parse(['--monto', '100', '--pv', '99998', ...associated]).pointOfSale).toBe(99_998);
    expect(() => parse(['--monto', '100', '--pv', '99999', ...associated])).toThrow(
      'El punto de venta va de 1 a 99998: ARCA rechaza 99999 (error 10004).',
    );
    expect(() => parse(['--cargar', writeJsonInput({ puntoVenta: 100_000 }), ...associated])).toThrow(/error 10004/);

    expect(() => parse(['--monto', '100', '--ac', 'fb', '--apv', '99999', '--ar', '1'])).toThrow(
      'El punto de venta del comprobante asociado va de 1 a 99998: ARCA rechaza 99999 (error 10058).',
    );
    expect(parse(['--monto', '100', '--ac', 'fb', '--apv', '1', '--ar', '99999999']).associatedVoucher?.numero).toBe(
      99_999_999,
    );
    expect(() => parse(['--monto', '100', '--ac', 'fb', '--apv', '1', '--ar', '100000000'])).toThrow(
      'El número del comprobante asociado va de 1 a 99999999: ARCA rechaza 100000000 (error 10059).',
    );
    expect(() =>
      parse(['--cargar', writeJsonInput({ comprobanteAsociado: { atajo: 'fb', numero: 100_000_000, puntoVenta: 1 } })]),
    ).toThrow(/error 10059/);
  });

  it('defaults to safe dry-run when emit is absent', () => {
    const command = createCommand(['--monto', '1000']);
    const input = parseSingleInput(command, 'fa', {
      defaultConcept: 'servicios',
      defaultCurrencyCode: 'ARS',
      defaultExchangeRate: 1,
      defaultIvaCondition: 'consumidor-final',
    });

    expect(input.dryRun).toBe(true);
    expect(input.emit).toBe(false);
  });

  it('uses configured emit default when the user omits execution flags', () => {
    const command = createCommand(['--monto', '1000']);
    const plan = parseBillingCommandPlan(command, 'fa', {
      defaultConcept: 'servicios',
      defaultCurrencyCode: 'ARS',
      defaultEmit: true,
      defaultExchangeRate: 1,
      defaultIvaCondition: 'consumidor-final',
    });

    expect(plan.modeSource).toBe('default');
    expect(plan.inputs[0]?.emit).toBe(true);
    expect(plan.inputs[0]?.dryRun).toBe(false);
  });

  it('marks file mode when execution flags come from json input', () => {
    const directory = mkdtempSync(join(tmpdir(), 'arcli-billing-cli-'));

    temporaryDirectories.push(directory);

    const inputPath = join(directory, 'voucher-emit.json');

    writeFileSync(
      inputPath,
      JSON.stringify({
        concepto: 'servicios',
        emitir: true,
        ivaReceptor: 'consumidor-final',
        montoTotal: 1000,
        numeroDocumento: 0,
        previsualizar: false,
        tipoDocumento: 'consumidor-final',
      }),
      'utf8',
    );

    const command = createCommand(['--cargar', inputPath]);
    const plan = parseBillingCommandPlan(command, 'fa');

    expect(plan.modeSource).toBe('file');
    expect(plan.inputs[0]?.emit).toBe(true);
    expect(plan.inputs[0]?.dryRun).toBe(false);
  });

  it('uses emit when explicitly requested', () => {
    const command = createCommand(['--monto', '1000', '--emitir']);
    const input = parseSingleInput(command, 'fa', {
      defaultConcept: 'servicios',
      defaultCurrencyCode: 'ARS',
      defaultExchangeRate: 1,
      defaultIvaCondition: 'consumidor-final',
    });

    expect(input.emit).toBe(true);
    expect(input.dryRun).toBe(false);
  });

  it('rejects mixing emit and preview at the same time', () => {
    const command = createCommand(['--monto', '1000', '--emitir', '--previsualizar', '--cs', '--ir-cf']);

    expect(() => parseSingleInput(command, 'fa')).toThrow(/Usá `--emitir` o `--previsualizar`/);
  });

  describe('a written flag wins over the file and the config', () => {
    it('previews with --previsualizar even if the config emits by default', () => {
      const input = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-cf', '--previsualizar']), 'fc', {
        defaultEmit: true,
      });

      expect(input.emit).toBe(false);
      expect(input.dryRun).toBe(true);
    });

    it('previews with --previsualizar even if the file says emitir', () => {
      const input = parseSingleInput(
        createCommand(['--cargar', writeJsonInput({ emitir: true }), '--previsualizar']),
        'fc',
      );

      expect(input.emit).toBe(false);
    });

    it('emits with --emitir even if the file says previsualizar', () => {
      const input = parseSingleInput(
        createCommand(['--cargar', writeJsonInput({ previsualizar: true }), '--emitir']),
        'fc',
      );

      expect(input.emit).toBe(true);
      expect(input.dryRun).toBe(false);
    });

    it('rejects a file that asks for emitir and previsualizar', () => {
      expect(() =>
        parseSingleInput(createCommand(['--cargar', writeJsonInput({ emitir: true, previsualizar: true })]), 'fc'),
      ).toThrow(/"emitir" o "previsualizar", pero no ambos/);
    });

    it('does not emit when the file only says previsualizar false', () => {
      const input = parseSingleInput(createCommand(['--cargar', writeJsonInput({ previsualizar: false })]), 'fc');

      expect(input.emit).toBe(false);
    });

    it('uses a single --alicuota instead of the file alicuotas', () => {
      const input = parseSingleInput(
        createCommand([
          '--cargar',
          writeJsonInput({ alicuotas: [{ monto: 1000, tasa: 21 }], ivaReceptor: 'responsable-inscripto' }),
          '--alicuota',
          'reducida',
          '--cuit',
          '20111111112',
          '--ir',
          'responsable-inscripto',
        ]),
        'fa',
      );

      expect(input.ivaRate).toBe('10.5');
      expect(input.ivaRateAmounts).toBeUndefined();
    });

    it('uses --cm instead of the file mismaMoneda', () => {
      const input = parseSingleInput(
        createCommand(['--cargar', writeJsonInput({ codigoMoneda: 'USD', mismaMoneda: true }), '--cm', '1.200']),
        'fc',
      );

      expect(input.sameCurrency).toBe(false);
      expect(input.exchangeRate).toBe(1200);
    });

    it('marks a cotizacionMoneda from the file, so the range error names the JSON key', () => {
      const fromFile = parseSingleInput(
        createCommand(['--cargar', writeJsonInput({ codigoMoneda: 'USD', cotizacionMoneda: 1200 })]),
        'fc',
      );
      const fromFlag = parseSingleInput(
        createCommand(['--cargar', writeJsonInput({ codigoMoneda: 'USD', cotizacionMoneda: 1200 }), '--cm', '1.300']),
        'fc',
      );

      expect(fromFile.fromFile).toContain('exchangeRate');
      expect(fromFlag.fromFile ?? []).not.toContain('exchangeRate');
    });

    it('uses --misma-moneda instead of the file cotizacionMoneda', () => {
      const input = parseSingleInput(
        createCommand(['--cargar', writeJsonInput({ codigoMoneda: 'USD', cotizacionMoneda: 1200 }), '--misma-moneda']),
        'fc',
      );

      expect(input.sameCurrency).toBe(true);
      expect(input.exchangeRate).toBeUndefined();
    });
  });

  it('parses --misma-moneda without applying the default exchange rate', () => {
    const command = createCommand(['--monto', '1000', '--cs', '--ir-cf', '--moneda', 'USD', '--misma-moneda']);
    const input = parseSingleInput(command, 'fc', { defaultExchangeRate: 1200 });

    expect(input.sameCurrency).toBe(true);
    expect(input.exchangeRate).toBeUndefined();
  });

  it('rejects --misma-moneda together with an explicit exchange rate', () => {
    const command = createCommand([
      '--monto',
      '1000',
      '--cs',
      '--ir-cf',
      '--moneda',
      'USD',
      '--misma-moneda',
      '--cm',
      '1200',
    ]);

    expect(() => parseSingleInput(command, 'fc')).toThrow(
      'Con `--misma-moneda` la cotización se toma de ARCA. Sacá `--cotizacion-moneda` o `--cm`.',
    );
  });

  it('names the JSON keys, not the flags, when mismaMoneda and cotizacionMoneda both come from --cargar', () => {
    const command = createCommand([
      '--monto',
      '1000',
      '--cs',
      '--ir-cf',
      '--cargar',
      writeJsonInput({ codigoMoneda: 'USD', cotizacionMoneda: 1200, mismaMoneda: true }),
    ]);

    expect(() => parseSingleInput(command, 'fc')).toThrow(
      'Con `"mismaMoneda": true` la cotización se toma de ARCA. Sacá `"cotizacionMoneda"` del JSON de `--cargar`.',
    );
  });

  it('applies the default exchange rate only to foreign currency', () => {
    const pesos = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-cf']), 'fc', {
      defaultExchangeRate: 1200,
    });
    const dollars = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-cf', '--moneda', 'USD']), 'fc', {
      defaultExchangeRate: 1200,
    });

    expect(pesos.exchangeRate).toBeUndefined();
    expect(dollars.exchangeRate).toBe(1200);
    expect(dollars.exchangeRateSource).toBe('config');
  });

  it('does not apply the config exchange rate of another foreign currency', () => {
    const euros = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-cf', '--moneda', 'EUR']), 'fc', {
      defaultCurrencyCode: 'USD',
      defaultExchangeRate: 1400,
    });

    expect(euros.exchangeRate).toBeUndefined();
  });

  it('combines the associated voucher from the file with a single flag instead of dropping it', () => {
    const input = parseSingleInput(
      createCommand([
        '--cargar',
        writeJsonInput({ comprobanteAsociado: { atajo: 'fc', numero: 5, puntoVenta: 1 } }),
        '--acuit',
        '20111111112',
      ]),
      'ncc',
    );

    expect(input.associatedVoucher).toMatchObject({ cuit: '20111111112', numero: 5, puntoVenta: 1, shortcut: 'fc' });
  });

  it('treats zero exempt and untaxed amounts in the file as absent', () => {
    const input = parseSingleInput(
      createCommand(['--cargar', writeJsonInput({ importeExento: 0, importeNoGravado: 0 })]),
      'fb',
    );

    expect(input.exemptAmount).toBeUndefined();
    expect(input.untaxedAmount).toBeUndefined();
  });

  it('"previsualizar": false in the file does not decide: the config does, and a terminal asks', () => {
    const plan = parseBillingCommandPlan(createCommand(['--cargar', writeJsonInput({ previsualizar: false })]), 'fc');

    expect(plan.modeSource).toBe('default');
  });

  it('a rate from --cm is not marked as coming from the config', () => {
    const input = parseSingleInput(
      createCommand(['--monto', '1000', '--cs', '--ir-cf', '--moneda', 'USD', '--cm', '1300']),
      'fc',
      { defaultExchangeRate: 1200 },
    );

    expect(input.exchangeRate).toBe(1300);
    expect(input.exchangeRateSource).toBeUndefined();
  });

  it('parses the payment due date from --vencimiento or --vto', () => {
    const long = parseSingleInput(
      createCommand(['--monto', '1000', '--cs', '--ir-cf', '--vencimiento', '10/04']),
      'fc',
    );
    const short = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-cf', '--vto', '11/04']), 'fc');

    expect(long.paymentDueDate).toBe('10/04');
    expect(short.paymentDueDate).toBe('11/04');
  });

  it('applies the configured CBU only to FCE invoices', () => {
    const defaults = billingVoucherDefaults({ aliasCbu: 'mi.alias.cbu', cbu: '0110599520000012345678' });
    const fce = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-ri']), 'fcea', defaults);
    const regular = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-ri']), 'fa', defaults);

    expect(fce.cbu).toBe('0110599520000012345678');
    expect(fce.cbuAlias).toBe('mi.alias.cbu');
    expect(regular.cbu).toBeUndefined();
    expect(regular.cbuAlias).toBeUndefined();
  });

  it('a FCE without --cbu, with saved accounts and no default one, names them and how to choose one', () => {
    const defaults = billingVoucherDefaults({
      cuentas: [
        { cbu: '0110599520000012345678', nombre: 'nacion' },
        { cbu: '0170099220000067797370', nombre: 'galicia' },
      ],
    });
    const parse = (shortcut: 'fa' | 'fcea', flags: string[] = []) =>
      parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-ri', ...flags]), shortcut, defaults);

    expect(() => parse('fcea')).toThrow(
      expect.objectContaining({
        code: 'INPUT_VALIDATION_ERROR',
        message: expect.stringContaining('ninguna de las cuentas guardadas es la predeterminada'),
        suggestion:
          'Elegí una con `--cuenta <nombre>`, o la predeterminada con `arcli config establecer cuenta <nombre>`. Las guardadas: nacion (0110599520000012345678), galicia (0170099220000067797370).',
      }),
    );
    // Con --cbu, o fuera de la FCE, las cuentas guardadas no cuentan.
    expect(parse('fcea', ['--cbu', '0170099220000067797370']).cbu).toBe('0170099220000067797370');
    expect(parse('fa').cbu).toBeUndefined();
  });

  it.each(['20-11111111-2', '20.11111111.2', '20 11111111 2', ' 20111111112 '])(
    'accepts --cuit %j with dashes, dots or spaces',
    (cuit) => {
      const input = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-rm', '--cuit', cuit]), 'fc');

      expect(input).toMatchObject({ documentNumber: 20111111112, documentType: 'cuit' });
    },
  );

  it('accepts a 22-digit --cbu and rejects any other length or characters', () => {
    const parse = (cbu: string) =>
      parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-ri', '--cbu', cbu]), 'fcea');

    expect(parse('0110599520000012345678').cbu).toBe('0110599520000012345678');
    expect(parse(' 0110599520000012345678 ').cbu).toBe('0110599520000012345678');
    expect(() => parse('011059952000001234567')).toThrow(/22 dígitos/);
    expect(() => parse('01105995200000123456789')).toThrow(/22 dígitos/);
    expect(() => parse('0110-5995-2000-0012-3456-78')).toThrow(/22 dígitos/);
    expect(() => parse('011059952000001234567a')).toThrow(/22 dígitos/);
  });

  it.each([
    ['0110599420000012345678', /bloque de banco y sucursal/],
    ['0110599520000012345677', /bloque de la cuenta/],
  ])('rejects a CBU %j with a wrong check digit, from --cbu or from --cargar', (cbu, reason) => {
    const parse = (args: string[]) =>
      parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-ri', ...args]), 'fcea');

    expect(() => parse(['--cbu', cbu])).toThrow(reason);
    expect(() => parse(['--cargar', writeJsonInput({ cbu })])).toThrow(reason);
    expect(parse(['--cargar', writeJsonInput({ cbu: '0110599520000012345678' })]).cbu).toBe('0110599520000012345678');
  });

  it('parses FCE flags', () => {
    const input = parseSingleInput(
      createCommand([
        '--monto',
        '1000',
        '--cs',
        '--ir-ri',
        '--ac',
        'fcea',
        '--apv',
        '3',
        '--ar',
        '7',
        '--afecha',
        '10/03',
        '--anulacion',
      ]),
      'ncea',
    );

    expect(input.cancellation).toBe(true);
    expect(input.associatedVoucher?.fecha).toBe('10/03');
  });

  it('normalizes the transfer mode and rejects unknown values', () => {
    const input = parseSingleInput(
      createCommand(['--monto', '1000', '--cs', '--ir-ri', '--transferencia', 'ADC']),
      'fcea',
    );

    expect(input.transferMode).toBe('adc');
    expect(() =>
      parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-ri', '--transferencia', 'xyz']), 'fcea'),
    ).toThrow(expect.objectContaining({ issues: [expect.objectContaining({ path: ['transferMode'] })] }));
  });

  it('parses the IVA rate and the exempt and untaxed amounts', () => {
    const input = parseSingleInput(
      createCommand([
        '--monto',
        '1000',
        '--cs',
        '--ir-ri',
        '--alicuota',
        '10,5',
        '--exento',
        '100',
        '--nogravado',
        '50',
      ]),
      'fa',
    );

    expect(input.ivaRate).toBe('10.5');
    expect(input.exemptAmount).toBe(100);
    expect(input.untaxedAmount).toBe(50);
  });

  it('applies the configured IVA rate only to letters A and B', () => {
    const defaults = { defaultIvaRate: '10.5' as const };
    const letterA = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-ri']), 'fa', defaults);
    const letterC = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--ir-cf']), 'fc', defaults);
    const explicit = parseSingleInput(
      createCommand(['--monto', '1000', '--cs', '--ir-ri', '--alicuota', '27']),
      'fa',
      defaults,
    );

    expect(letterA.ivaRate).toBe('10.5');
    expect(letterC.ivaRate).toBeUndefined();
    expect(explicit.ivaRate).toBe('27');
  });

  it('parses the associated period from long and short flags', () => {
    const long = parseSingleInput(
      createCommand(['--monto', '1000', '--cs', '--ir-cf', '--periodo-desde', '1/2', '--periodo-hasta', '28/2']),
      'ncb',
    );
    const short = parseSingleInput(
      createCommand(['--monto', '1000', '--cs', '--ir-cf', '--pd', '1/2', '--ph', '28/2']),
      'ncb',
    );

    expect(long.associatedPeriod).toEqual({ desde: '1/2', hasta: '28/2' });
    expect(short.associatedPeriod).toEqual({ desde: '1/2', hasta: '28/2' });
  });

  it('parses several alicuotas with aliases and computes the total', () => {
    const input = parseSingleInput(
      createCommand(['--cs', '--ir-ri', '--alicuota', 'general:1210', '--alicuota', '10,5:552,50', '--exento', '50']),
      'fa',
    );

    expect(input.ivaRateAmounts).toEqual([
      { amount: 1210, rate: '21' },
      { amount: 552.5, rate: '10.5' },
    ]);
    expect(input.ivaRate).toBeUndefined();
    expect(input.totalAmount).toBe(1812.5);
  });

  it.each([
    ['--monto', '1.500,50', 'totalAmount', 1500.5],
    ['--monto', '15.000', 'totalAmount', 15000],
    ['--exento', '1500,5', 'exemptAmount', 1500.5],
    ['--nogravado', '2.000', 'untaxedAmount', 2000],
  ] as const)('reads %s %s with the Argentine format', (flag, value, field, expected) => {
    const args = flag === '--monto' ? [flag, value] : ['--monto', '100.000', flag, value];
    const input = parseSingleInput(createCommand([...args, '--cs', '--ir-ri']), 'fa');

    expect(input[field]).toBe(expected);
  });

  it('accepts up to 6 decimals in the exchange rate', () => {
    const input = parseSingleInput(
      createCommand(['--monto', '100', '--cs', '--ir-ri', '--moneda', 'USD', '--cm', '1.452,123456']),
      'fa',
    );

    expect(input.exchangeRate).toBe(1452.123456);
  });

  it.each([
    [['--monto', '1500.50'], /`--monto` "1500.50" no es válido: usá coma para los decimales/],
    [['--monto', '12abc'], /`--monto` "12abc" no es válido: usá punto para miles y coma para decimales/],
    [['--monto', '1500,555'], /`--monto` "1500,555" no es válido: usá hasta 2 decimales/],
    [
      ['--monto', '1500 50'],
      /`--monto` "1500 50" no es válido: no puede tener espacios entre los números\. En PowerShell, un monto con coma va entre comillas: "1500,50"\.$/,
    ],
    [['--monto', '100', '--cm', '1452 5'], /`--cm` "1452 5" no es válido: no puede tener espacios/],
    [['--monto', '100', '--exento', '10.5'], /`--exento` "10.5" no es válido/],
    [['--monto', '100', '--cm', '1452.5'], /`--cm` "1452.5" no es válido/],
  ])('rejects amounts that are not in the Argentine format: %j', (args, message) => {
    expect(() => createCommand(args)).toThrow(message);
  });

  it.each([
    [
      ['--ac', 'fa', '--at', '1'],
      /^Usá `--ac` o `--at` para identificar el comprobante asociado, pero no ambos a la vez\.$/,
    ],
    [
      ['--concepto', 'servicios', '--cs'],
      /^Usá `--concepto` o un flag corto de concepto \(`--cs`, `--cp`, `--csp`\), pero no ambos\.$/,
    ],
    [
      ['--concepto', 'productos', '--cp'],
      /^Usá `--concepto` o un flag corto de concepto \(`--cs`, `--cp`, `--csp`\), pero no ambos\.$/,
    ],
    [
      ['--concepto', 'productos-servicios', '--csp'],
      /^Usá `--concepto` o un flag corto de concepto \(`--cs`, `--cp`, `--csp`\), pero no ambos\.$/,
    ],
    [
      ['--iva-receptor', 'consumidor-final', '--ir', 'exento'],
      /^`--iva-receptor` y `--ir` son el mismo dato y llegaron con valores distintos \("consumidor-final" y "exento"\): dejá uno\.$/,
    ],
    [
      ['--ir', 'consumidor-final', '--ir-cf'],
      /^Usá `--iva-receptor`, `--ir` o un flag corto `--ir-\*`, pero no varios a la vez\.$/,
    ],
    [
      ['--iva-receptor', 'responsable-inscripto', '--ir-ri'],
      /^Usá `--iva-receptor`, `--ir` o un flag corto `--ir-\*`, pero no varios a la vez\.$/,
    ],
  ])('rejects mutually exclusive flags: %j', (flags, message) => {
    const command = createCommand(['--monto', '1000', ...flags]);

    expect(() =>
      parseSingleInput(command, 'nca', {
        defaultConcept: 'servicios',
        defaultIvaCondition: 'consumidor-final',
      }),
    ).toThrow(message);
  });

  // Un alias con su flag largo y el mismo valor es el mismo dato: no es un error.
  it.each([
    [['--iva-receptor', 'responsable-inscripto', '--ir', 'responsable-inscripto']],
    [['--ir', 'responsable-inscripto', '--iva-receptor', 'responsable-inscripto', '--cs']],
  ])('accepts --iva-receptor and --ir with the same value: %j', (flags) => {
    const input = parseSingleInput(createCommand(['--monto', '1000', '--cs', '--cuit', '20111111112', ...flags]), 'fa');

    expect(input).toMatchObject({ ivaCondition: 'responsable-inscripto' });
  });

  it('rejects an alicuota amount that is not in the Argentine format', () => {
    expect(() =>
      parseSingleInput(
        createCommand(['--cs', '--ir-ri', '--alicuota', 'general:1210', '--alicuota', 'reducida:552.50']),
        'fa',
      ),
    ).toThrow(/`--alicuota` "reducida:552.50": el monto no es válido: usá coma para los decimales/);
    expect(() =>
      parseSingleInput(
        createCommand(['--cs', '--ir-ri', '--alicuota', 'general:1210', '--alicuota', 'reducida:552 50']),
        'fa',
      ),
    ).toThrow(/el monto no es válido: no puede tener espacios entre los números\. En PowerShell/);
  });

  it('sums several alicuotas without floating point errors', () => {
    const input = parseSingleInput(
      createCommand(['--cs', '--ir-ri', '--alicuota', 'general:100,1', '--alicuota', 'reducida:200,2']),
      'fa',
    );

    expect(input.totalAmount).toBe(300.3);
  });

  it('accepts a single alicuota by alias', () => {
    const input = parseSingleInput(
      createCommand(['--monto', '110,5', '--cs', '--ir-ri', '--alicuota', 'reducida']),
      'fa',
    );

    expect(input.ivaRate).toBe('10.5');
  });

  it('rejects mixing a single alicuota with TASA:MONTO pairs', () => {
    expect(() =>
      parseSingleInput(
        createCommand(['--monto', '100', '--cs', '--ir-ri', '--alicuota', '21', '--alicuota', '10.5:50']),
        'fa',
      ),
    ).toThrow(/No mezcles `--alicuota TASA` con `--alicuota TASA:MONTO`/);
    expect(() =>
      parseSingleInput(
        createCommand(['--monto', '100', '--cs', '--ir-ri', '--alicuota', '21', '--alicuota', '27']),
        'fa',
      ),
    ).toThrow(/Para varias alícuotas usá `--alicuota TASA:MONTO`/);
  });

  it('loads base data from a JSON file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'arcli-billing-cli-'));

    temporaryDirectories.push(directory);

    const inputPath = join(directory, 'voucher.json');

    writeFileSync(
      inputPath,
      JSON.stringify({
        codigoMoneda: 'USD',
        comprobanteAsociado: {
          atajo: 'fc',
          cuit: '20123456786',
          numero: 10,
          puntoVenta: 3,
        },
        concepto: 'productos',
        cotizacionMoneda: 1200,
        ivaReceptor: 'consumidor-final',
        montoTotal: 9999,
        numeroDocumento: 12345678,
        puntoVenta: 7,
        tipoDocumento: 'dni',
      }),
      'utf8',
    );

    const command = createCommand(['--cargar', inputPath]);
    const input = parseSingleInput(command, 'fb');

    expect(input.concept).toBe('productos');
    expect(input.documentType).toBe('dni');
    expect(input.documentNumber).toBe(12345678);
    expect(input.pointOfSale).toBe(7);
    expect(input.totalAmount).toBe(9999);
    expect(input.currencyCode).toBe('USD');
    expect(input.exchangeRate).toBe(1200);
    expect(input.associatedVoucher?.shortcut).toBe('fc');
  });

  it('in a batch, collects every invalid item instead of failing on the first one', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'arcli-billing-cli-'));

    temporaryDirectories.push(directory);

    const inputPath = join(directory, 'lote.json');

    writeFileSync(
      inputPath,
      JSON.stringify([
        { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 100 },
        { concepto: 'servicios', ivaReceptor: 'consumidor-final' },
        { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 300 },
        { concepto: 'servicios', ivaReceptor: 'no-existe', montoTotal: 400 },
      ]),
      'utf8',
    );

    const plan = parseBillingCommandPlan(createCommand(['--cargar', inputPath]), 'fc');

    expect(plan.total).toBe(4);
    expect(plan.inputIndexes).toEqual([1, 3]);
    expect(plan.inputs.map((input) => input.totalAmount)).toEqual([100, 300]);
    expect(plan.invalidItems.map((item) => item.index)).toEqual([2, 4]);
    expect(plan.invalidItems[0]?.message).toContain('monto');
    await expect(prepareFileBatch(createCommand(['--cargar', inputPath]))).rejects.toThrow(
      /2 de 4 comprobantes del lote tienen errores/,
    );
  });

  it('loads multiple voucher inputs from a JSON array', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'arcli-billing-cli-'));

    temporaryDirectories.push(directory);

    const inputPath = join(directory, 'voucher-array.json');

    writeFileSync(
      inputPath,
      JSON.stringify([
        {
          concepto: 'servicios',
          ivaReceptor: 'consumidor-final',
          montoTotal: 1000,
          numeroDocumento: 0,
          tipoDocumento: 'consumidor-final',
        },
        {
          concepto: 'productos',
          ivaReceptor: 'consumidor-final',
          montoTotal: 2000,
          numeroDocumento: 12345678,
          tipoDocumento: 'dni',
        },
      ]),
      'utf8',
    );

    const command = createCommand(['--cargar', inputPath]);
    const inputs = await prepareFileBatch(command);

    expect(inputs).toHaveLength(2);
    expect(inputs[0]?.totalAmount).toBe(1000);
    expect(inputs[1]?.totalAmount).toBe(2000);
  });

  it('accepts concept aliases from flags', () => {
    const command = createCommand(['-m', '1000', '--concepto', 'productos-servicios']);
    const input = parseSingleInput(command, 'fa', { defaultIvaCondition: 'consumidor-final' });

    expect(input.concept).toBe('productos-servicios');
  });

  it('uses the configured default concept when the command omits it', () => {
    const command = createCommand(['--monto', '1000']);
    const input = parseSingleInput(command, 'fa', {
      defaultConcept: 'servicios',
      defaultCurrencyCode: 'ARS',
      defaultExchangeRate: 1,
      defaultIvaCondition: 'consumidor-final',
    });

    expect(input.concept).toBe('servicios');
  });

  it('fails when no concept is provided anywhere', () => {
    const command = createCommand(['--monto', '1000']);

    expect(() => parseSingleInput(command, 'fa', { defaultIvaCondition: 'consumidor-final' })).toThrow(
      /Falta el concepto/,
    );
  });

  it('keeps document number undefined when the user does not provide it', () => {
    const command = createCommand(['-m', '1000', '--concepto', 'servicios', '--ir-cf']);
    const input = parseSingleInput(command, 'fa');

    expect(input.documentNumber).toBeUndefined();
  });

  it('accepts renamed aliases for common billing options', () => {
    const command = createCommand([
      '-m',
      '2500',
      '--cs',
      '--cfinal',
      '--ir-cf',
      '--pv',
      '9',
      '--mda',
      'USD',
      '--cm',
      '1234',
      '--sd',
      '01-03-2026',
      '--sh',
      '31-03-2026',
    ]);
    const input = parseSingleInput(command, 'fc');

    expect(input.pointOfSale).toBe(9);
    expect(input.currencyCode).toBe('USD');
    expect(input.exchangeRate).toBe(1234);
    expect(input.sameCurrency).toBe(false);
    expect(input.serviceStartDate).toBe('01-03-2026');
    expect(input.serviceEndDate).toBe('31-03-2026');
    expect(input.documentType).toBe('consumidor-final');
  });

  it('accepts associated voucher aliases', () => {
    const command = createCommand([
      '--monto',
      '5000',
      '--cs',
      '--cfinal',
      '--ir-cf',
      '--ac',
      'fc',
      '--apv',
      '3',
      '--ar',
      '120',
      '--acuit',
      '20-33333333-4',
    ]);
    const input = parseSingleInput(command, 'ncc');

    expect(input.associatedVoucher).toEqual({
      cuit: '20333333334',
      numero: 120,
      puntoVenta: 3,
      shortcut: 'fc',
      tipo: undefined,
    });
  });

  it('rejects an --acuit with a wrong check digit', () => {
    expect(() => createCommand(['--monto', '5000', '--acuit', '20-33333333-5'])).toThrow(
      /`--acuit` "20-33333333-5" no es válido: el dígito verificador/,
    );
  });

  // El motivo de `parseCuit` empieza en minúscula y sin sujeto ("el dígito verificador…"), así que el
  // mensaje no puede pegarlo detrás de "El CUIT del comprobante asociado" sin quedar con doble sujeto.
  it('rejects an associated CUIT from --cargar with a wrong check digit, in one sentence', () => {
    const associated = { atajo: 'fc', cuit: '20-33333333-5', numero: 120, puntoVenta: 3 };

    expect(() =>
      parseSingleInput(createCommand(['--cargar', writeJsonInput({ comprobanteAsociado: associated })]), 'ncc'),
    ).toThrow(
      'El CUIT del comprobante asociado no es válido: el dígito verificador no coincide; revisá que esté bien escrito.',
    );
  });

  describe('PDF flags', () => {
    const defaults = { defaultConcept: 'servicios' as const, defaultIvaCondition: 'consumidor-final' as const };

    it('reads, overrides and explicitly omits the sale condition', () => {
      const parse = (args: string[]) => parseSingleInput(createCommand(['--monto', '1000', ...args]), 'fc', defaults);

      expect(parse(['--cv', 'contado']).saleCondition).toBe('contado');
      expect(parse(['--cargar', writeJsonInput({ condicionVenta: 'cheque' })]).saleCondition).toBe('cheque');
      expect(parse(['--cargar', writeJsonInput({ condicionVenta: null })]).saleCondition).toBeNull();
      expect(parse(['--cargar', writeJsonInput({ condicionVenta: null }), '--cv', 'cheque']).saleCondition).toBe(
        'cheque',
      );
      expect(parse(['--sin-condicion-venta']).saleCondition).toBeNull();
      expect(
        parse(['--cargar', writeJsonInput({ condicionVenta: 'cheque' }), '--sin-condicion-venta']).saleCondition,
      ).toBeNull();
      expect(parse([]).saleCondition).toBeUndefined();
    });

    it('marca los datos con aviso que vinieron del JSON de --cargar, salvo los que pisa un flag', () => {
      const parse = (args: string[]) => parseSingleInput(createCommand(['--monto', '1000', ...args]), 'fc', defaults);
      const file = writeJsonInput({
        condicionVenta: 'cheque',
        descripcion: 'Servicio',
        dia: 10,
        receptorDomicilio: 'Calle 1',
        receptorNombre: 'Cliente SA',
      });

      expect(parse(['--cargar', file]).fromFile).toEqual([
        'dueDay',
        'pdfDescription',
        'receiverAddress',
        'receiverName',
        'saleCondition',
      ]);
      expect(parse(['--cargar', file, '--descripcion', 'Otra', '--sin-condicion-venta']).fromFile).toEqual([
        'dueDay',
        'receiverAddress',
        'receiverName',
      ]);
      expect(parse(['--descripcion', 'Otra']).fromFile).toBeUndefined();
      expect(parse(['--cargar', writeJsonInput({ condicionVenta: null })]).fromFile).toBeUndefined();
    });

    it('rejects a sale condition together with --sin-condicion-venta', () => {
      expect(() =>
        parseSingleInput(
          createCommand(['--monto', '1000', '--cv', 'contado', '--sin-condicion-venta']),
          'fc',
          defaults,
        ),
      ).toThrow(/`--condicion-venta`\/`--cv` o `--sin-condicion-venta`/);
    });

    it('reads --exportar-pdf, its alias and the PDF-only data', () => {
      const input = parseSingleInput(
        createCommand([
          '--monto',
          '1000',
          '--exportar-pdf',
          '--descripcion',
          'Servicios de octubre',
          '--condicion-venta',
          'Otros medios de pago electrónico',
          '--receptor-nombre',
          'Cliente SA',
          '--receptor-domicilio',
          'Calle 1',
        ]),
        'fc',
        defaults,
      );

      expect(input).toMatchObject({
        pdf: true,
        pdfDescription: 'Servicios de octubre',
        receiverAddress: 'Calle 1',
        receiverName: 'Cliente SA',
        saleCondition: 'Otros medios de pago electrónico',
      });
      expect(parseSingleInput(createCommand(['--monto', '1000', '--pdf']), 'fc', defaults).pdf).toBe(true);
      expect(parseSingleInput(createCommand(['--monto', '1000', '--sin-pdf']), 'fc', defaults).pdf).toBe(false);
      expect(parseSingleInput(createCommand(['--monto', '1000']), 'fc', defaults).pdf).toBeUndefined();
    });

    it('rejects --exportar-pdf together with --sin-pdf', () => {
      expect(() => parseSingleInput(createCommand(['--monto', '1000', '--pdf', '--sin-pdf']), 'fc', defaults)).toThrow(
        /`--exportar-pdf` o `--sin-pdf`/,
      );
    });
  });
});

describe('IVA receptor y padron', () => {
  const parse = (args: string[], defaults: Parameters<typeof parseBillingCommandPlan>[2] = {}) =>
    parseBillingCommandPlan(createCommand(['--monto', '1000', '--cs', ...args]), 'fa', defaults).inputs[0];

  it('con un CUIT y sin --ir deja la consulta al padron, aunque no haya default', () => {
    expect(parse(['--cuit', '20201797064'], { lookupIvaConditionInPadron: true })).toMatchObject({
      documentType: 'cuit',
      ivaConditionSource: 'missing',
    });
  });

  it('marca el IVA de la config para que el padron lo pueda corregir', () => {
    expect(
      parse(['--cuit', '20201797064'], { defaultIvaCondition: 'consumidor-final', lookupIvaConditionInPadron: true }),
    ).toMatchObject({ ivaCondition: 'consumidor-final', ivaConditionSource: 'default' });
  });

  it('con consultarPadron=false el IVA de la config es definitivo y no se consulta', () => {
    const input = parse(['--cuit', '20201797064'], {
      defaultIvaCondition: 'responsable-inscripto',
      lookupIvaConditionInPadron: false,
    });

    expect(input).toMatchObject({ ivaCondition: 'responsable-inscripto' });
    expect(input && needsPadronLookup(input)).toBe(false);
  });

  it('un --ir explicito no se marca y no se consulta', () => {
    expect(
      parse(['--cuit', '20201797064', '--ir-ri'], { lookupIvaConditionInPadron: true })?.ivaConditionSource,
    ).toBeUndefined();
  });

  it('--cfinal implica IVA consumidor final, aunque la config diga otro', () => {
    const parseC = (args: string[], defaults: Parameters<typeof parseBillingCommandPlan>[2] = {}) =>
      parseBillingCommandPlan(createCommand(['--monto', '1000', '--cs', ...args]), 'fc', defaults).inputs[0];

    expect(parseC(['--cfinal'])).toMatchObject({ ivaCondition: 'consumidor-final', ivaConditionSource: undefined });
    expect(parseC(['--consumidor-final'], { defaultIvaCondition: 'responsable-monotributo' })).toMatchObject({
      ivaCondition: 'consumidor-final',
    });
    expect(parseC(['--cfinal', '--ir-rm'])?.ivaCondition).toBe('responsable-monotributo');
  });

  it('tipoDocumento consumidor-final en el JSON implica IVA consumidor final', () => {
    const input = parseSingleInput(
      createCommand([
        '--cargar',
        writeJsonInput({ concepto: 'servicios', montoTotal: 100, tipoDocumento: 'consumidor-final' }),
      ]),
      'fc',
      { defaultIvaCondition: 'responsable-inscripto' },
    );

    expect(input.ivaCondition).toBe('consumidor-final');
  });

  it('sin padron, o con DNI, falta el IVA receptor como antes', () => {
    expect(() => parse(['--cuit', '20201797064'])).toThrow(/Falta IVA receptor/);
    expect(() => parse(['--dni', '12345678'], { lookupIvaConditionInPadron: true })).toThrow(/Falta IVA receptor/);
  });
});

describe('--cargar JSON validation', () => {
  function writeRawJson(content: unknown): string {
    const directory = mkdtempSync(join(tmpdir(), 'arcli-billing-cli-'));
    const inputPath = join(directory, 'comprobante.json');

    temporaryDirectories.push(directory);
    writeFileSync(inputPath, JSON.stringify(content), 'utf8');

    return inputPath;
  }

  it('rejects a point of sale written as text instead of using the one in the config', () => {
    expect(() => parseSingleInput(createCommand(['--cargar', writeJsonInput({ puntoVenta: '3' })]), 'fc')).toThrow(
      /"puntoVenta" tiene que ser un número/,
    );
  });

  it('rejects a misspelled key instead of ignoring it', () => {
    expect(() =>
      parseSingleInput(createCommand(['--cargar', writeJsonInput({ vencimiento: '10-04-2026' })]), 'fc'),
    ).toThrow(/"vencimiento"/);
  });

  it('reports invalid JSON items of a batch with their index', async () => {
    const inputPath = writeRawJson([
      { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 100 },
      { concepto: 'servicios', ivaReceptor: 'consumidor-final', montototal: 200 },
      { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 300, puntoVenta: '3' },
    ]);
    const plan = parseBillingCommandPlan(createCommand(['--cargar', inputPath]), 'fc');

    expect(plan.inputIndexes).toEqual([1]);
    expect(plan.invalidItems.map((item) => item.index)).toEqual([2, 3]);
    expect(plan.invalidItems[0]?.message).toContain('"montototal"');
    expect(plan.invalidItems[1]?.message).toContain('"puntoVenta"');
    await expect(prepareFileBatch(createCommand(['--cargar', inputPath]))).rejects.toThrow(
      /2 de 3 comprobantes del lote tienen errores/,
    );
  });

  it('treats a one-item array as a batch and reports its errors with the index', async () => {
    const inputPath = writeRawJson([{ concepto: 'servicios', ivaReceptor: 'consumidor-final', montototal: 100 }]);
    const plan = parseBillingCommandPlan(createCommand(['--cargar', inputPath]), 'fc');

    expect(plan.isBatch).toBe(true);
    expect(plan.total).toBe(1);
    expect(plan.inputs).toEqual([]);
    expect(plan.invalidItems.map((item) => item.index)).toEqual([1]);
    await expect(prepareFileBatch(createCommand(['--cargar', inputPath]))).rejects.toThrow(
      /1 de 1 comprobante del lote tiene errores/,
    );
  });

  it('treats a valid one-item array as a batch', () => {
    const inputPath = writeRawJson([{ concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 100 }]);
    const plan = parseBillingCommandPlan(createCommand(['--cargar', inputPath]), 'fc');

    expect(plan.isBatch).toBe(true);
    expect(plan.inputs.map((input) => input.totalAmount)).toEqual([100]);
  });

  it('keeps a JSON object as a single voucher with its original error', () => {
    const inputPath = writeRawJson({ concepto: 'servicios', ivaReceptor: 'consumidor-final', montototal: 100 });

    expect(() => parseBillingCommandPlan(createCommand(['--cargar', inputPath]), 'fc')).toThrow(/"montototal"/);
    expect(() => parseBillingCommandPlan(createCommand(['--cargar', inputPath]), 'fc')).not.toThrow(/lote/);
  });

  it('does not treat flags without --cargar as a batch', () => {
    const plan = parseBillingCommandPlan(createCommand(['--monto', '100', '--cs', '--ir-cf']), 'fc');

    expect(plan.isBatch).toBe(false);
  });

  it('rejects an empty batch instead of falling back to flags', () => {
    expect(() =>
      parseSingleInput(createCommand(['--cargar', writeRawJson([]), '--monto', '100', '--cs', '--ir-cf']), 'fc'),
    ).toThrow(/vacío/);
  });
});

describe('billing.command.parser: fechas relativas', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 1/1/2027 a las 10 hs en Argentina.
    vi.setSystemTime(new Date('2027-01-01T13:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const BASE_FLAGS = ['--monto', '1000', '--cs', '--cfinal'];

  it('resuelve las palabras de los flags: un día o las puntas del mes', () => {
    const input = parseSingleInput(
      createCommand([...BASE_FLAGS, '--fecha', 'HOY', '--sd', 'mes-pasado', '--sh', 'Mes-Pasado', '--vto', '+10']),
      'fc',
    );

    expect(input).toMatchObject({
      billingDate: '01/01/2027',
      paymentDueDate: '11/01/2027',
      serviceEndDate: '31/12/2026',
      serviceStartDate: '01/12/2026',
    });
  });

  it('resuelve el período y la fecha del asociado de una nota', () => {
    const withPeriod = parseSingleInput(
      createCommand([...BASE_FLAGS, '--pd', 'mes-actual', '--ph', 'mes-actual']),
      'ncc',
    );
    const withAssociated = parseSingleInput(
      createCommand([...BASE_FLAGS, '--ac', 'fc', '--apv', '1', '--ar', '5', '--afecha', 'ayer']),
      'ncc',
    );

    expect(withPeriod.associatedPeriod).toEqual({ desde: '01/01/2027', hasta: '31/01/2027' });
    expect(withAssociated.associatedVoucher?.fecha).toBe('31/12/2026');
  });

  // TUI-18: el inventario de los flags de fecha, cada uno con su alias. Si se suma uno, va aca.
  it.each([
    ['-f', 'fc', [], (input: BillingCommandInput) => input.billingDate],
    ['--fecha', 'fc', [], (input: BillingCommandInput) => input.billingDate],
    ['--sd', 'fc', [], (input: BillingCommandInput) => input.serviceStartDate],
    ['--servicio-desde', 'fc', [], (input: BillingCommandInput) => input.serviceStartDate],
    ['--sh', 'fc', [], (input: BillingCommandInput) => input.serviceEndDate],
    ['--servicio-hasta', 'fc', [], (input: BillingCommandInput) => input.serviceEndDate],
    ['--vto', 'fc', [], (input: BillingCommandInput) => input.paymentDueDate],
    ['--vencimiento', 'fc', [], (input: BillingCommandInput) => input.paymentDueDate],
    ['--pd', 'ncc', [], (input: BillingCommandInput) => input.associatedPeriod?.desde],
    ['--periodo-desde', 'ncc', [], (input: BillingCommandInput) => input.associatedPeriod?.desde],
    ['--ph', 'ncc', [], (input: BillingCommandInput) => input.associatedPeriod?.hasta],
    ['--periodo-hasta', 'ncc', [], (input: BillingCommandInput) => input.associatedPeriod?.hasta],
    [
      '--afecha',
      'ncc',
      ['--ac', 'fc', '--apv', '1', '--ar', '5'],
      (input: BillingCommandInput) => input.associatedVoucher?.fecha,
    ],
  ] as const)('%s acepta hoy', (flag, shortcut, extra, read) => {
    const input = parseSingleInput(createCommand([...BASE_FLAGS, ...extra, flag, 'hoy']), shortcut);

    expect(read(input)).toBe('01/01/2027');
  });

  it('acepta las mismas palabras en las claves de fecha de --cargar', () => {
    const input = parseSingleInput(
      createCommand([
        '--cargar',
        writeJsonInput({
          fechaComprobante: '-1',
          servicioDesde: 'mes-actual',
          servicioHasta: 'mes-actual',
          vencimientoPago: '+5',
        }),
      ]),
      'fc',
    );

    expect(input).toMatchObject({
      billingDate: '31/12/2026',
      paymentDueDate: '06/01/2027',
      serviceEndDate: '31/01/2027',
      serviceStartDate: '01/01/2027',
    });
  });

  it('deja igual las fechas escritas a mano', () => {
    const input = parseSingleInput(createCommand([...BASE_FLAGS, '--sd', '1/12', '--sh', '31/12/2026']), 'fc');

    expect(input).toMatchObject({ serviceEndDate: '31/12/2026', serviceStartDate: '1/12' });
  });

  it('una palabra de mes en una fecha de un día es un error, también desde --cargar', () => {
    expect(() => parseSingleInput(createCommand([...BASE_FLAGS, '--vto', 'mes-pasado']), 'fc')).toThrow(
      /valen solo en desde y hasta/,
    );
    expect(() =>
      parseSingleInput(createCommand(['--cargar', writeJsonInput({ fechaComprobante: 'mes-actual' })]), 'fc'),
    ).toThrow(/valen solo en desde y hasta/);
  });
});
