import type { Command } from 'commander';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { billingDefaultsFromConfig } from '../../../modules/billing/billing.defaults';
import { prepareBillingInput } from '../../../modules/billing/billing.prepare';
import type { BillingCommandInput } from '../../../modules/billing/billing.schemas';
import { BillingService } from '../../../modules/billing/billing.service';
import type { BillingGateway } from '../../../modules/billing/billing.types.internal';
import {
  EXPORT_CREDIT_NOTE_KIND,
  EXPORT_VOUCHER_KIND,
  type ExportVoucherKind,
} from '../../../modules/catalog/export-kinds';
import type { VoucherShortcut } from '../../../modules/catalog/voucher-kind.types';
import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import type { ExportGateway } from '../../../modules/export/export.gateway';
import { ExportService } from '../../../modules/export/export.service';
import type { ExportVoucherInput } from '../../../modules/export/export.types';
import { initialAdvancedOptions } from '../../../modules/interactive/billing-optionals';
import { buildEquivalentCommand } from '../../../modules/interactive/equivalent-command';
import { buildExportEquivalentCommand } from '../../../modules/interactive/export-equivalent-command';
import { buildExportInput } from '../../../modules/interactive/export-input';
import { buildExportNoteInput } from '../../../modules/interactive/export-note-input';
import { buildExportRepeatInput } from '../../../modules/interactive/export-repeat-input';
import { billingRuleEnv, buildInvoiceInput, invoiceFinalize } from '../../../modules/interactive/invoice-input';
import { buildNoteInput } from '../../../modules/interactive/note-input';
import { BACK, runWizard } from '../../../modules/interactive/wizard';
import type { PadronGateway } from '../../../modules/padron/padron';
import type { IssuedVoucher, VoucherHistoryGateway } from '../../../modules/vouchers/voucher-history';
import { billingRecordItems, itemExtras } from '../../../modules/vouchers/voucher-record-items';
import { systemClock } from '../../../services/time/system-clock';
import { NO_SALES_POINTS, WSFE_POINT_3 } from '../../../testing/arca-gateways';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import type { CliArcaRuntime } from '../../arca-runtime';
import { parseBillingCommandPlan } from '../../commands/billing.command.parser';
import { parseExportCommandPlan } from '../../commands/export.command.parser';
import { exportNoteSteps } from '../export-note.flow';
import { exportRepeatSteps } from '../export-repeat.flow';
import { invoiceSteps } from '../invoice.flow';
import { noteInputEnv, noteSteps } from '../note.flow';
import { repeatSteps } from '../repeat.flow';
import type { InteractiveSession } from '../session';

import { asEquivalentItems, captured, comparableInput, parseWithProgram } from './equivalent-command.parse';
import { issuedInvoice, localData, storedInvoice } from './local-first.fixture';
import {
  createScript,
  KEEP_EXPORT_ITEMS,
  noteExportItem,
  onlyChoices,
  type ScriptedAnswer,
  singleExportItem,
  TAB,
} from './script';

/**
 * Cada flujo del asistente termina mostrando el comando equivalente. Ese comando, pegado en la terminal, tiene que
 * pasar por el parser real y armar la misma solicitud a ARCA que armo el asistente: si no, el comando que se ofrece
 * para automatizar emite otra cosa (o no emite). Se prueba con las comillas de POSIX y de PowerShell.
 */

let script = createScript([]);

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof script.chooseFromFilterList>) =>
    script.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
    script.chooseStepWhileLoading(...args),
  editRowsStep: (...args: Parameters<typeof script.editRowsStep>) => script.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));

vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);

vi.mock('../../commands/export.command', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../commands/export.command')>()),
  executeExportCommand: async (command: Command, options: { voucherKind?: ExportVoucherKind } = {}) => {
    captured.push({ command, exportKind: options.voucherKind ?? EXPORT_VOUCHER_KIND });
  },
}));

vi.mock('../../commands/billing.command.shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../commands/billing.command.shared')>()),
  executeBillingCommand: async (command: Command, shortcut: VoucherShortcut) => {
    captured.push({ command, shortcut });
  },
}));

const NOW = new Date('2026-11-18T15:00:00-03:00');

const config = arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 3 });

const runtime = {
  certificateNotices: [],
  config,
  context: { cert: 'CERT', cuit: 20111111112, key: 'KEY', production: false },
  cuit: 20111111112,
  environment: 'testing',
  outputJson: false,
  outputRaw: false,
  pointOfSale: 3,
} as unknown as CliArcaRuntime;

const padron: PadronGateway = {
  getTaxpayer: async (cuit) => ({
    activities: [],
    address: 'Calle 1',
    cuit,
    ivaCondition: 'responsable-inscripto',
    keyStatus: 'ACTIVO',
    monotributoCategory: null,
    monotributoCategoryLetter: null,
    monotributoCategorySince: null,
    name: 'Cliente SA',
    notices: [],
    personType: 'juridica',
    taxes: [],
  }),
};

const billingGateway: BillingGateway = {
  createVoucher: () => Promise.reject(new Error('no emite')),
  getNextVoucherNumber: () => Promise.reject(new Error('no emite')),
  getQuotation: async () => 1450,
};

function createSession(vouchers: IssuedVoucher[] = [], withConfig = config): InteractiveSession {
  const historyGateway: VoucherHistoryGateway = {
    getLastNumber: async () => vouchers.reduce((max, voucher) => Math.max(max, voucher.number), 0),
    getVoucher: async (number) => vouchers.find((voucher) => voucher.number === number),
  };

  return {
    arca: {} as never,
    billingGateway,
    historyGateway,
    runtime: { ...runtime, config: { ...withConfig, consultarPadron: false } } as CliArcaRuntime,
    salesPoints: NO_SALES_POINTS,
    service: new BillingService({ clock: systemClock }),
  };
}

const invoice = (overrides: Partial<IssuedVoucher> = {}): IssuedVoucher => ({
  cae: '86400940834693',
  concept: 2,
  date: '20261101',
  documentNumber: 0,
  documentTypeCode: 99,
  ivaAmount: 21,
  netAmount: 100,
  number: 14,
  total: 121,
  ...overrides,
});

/** La solicitud a ARCA que arma una entrada, como `previewAndEmit` y `executeBillingCommand`. */
async function payloadOf(input: BillingCommandInput, withConfig = config) {
  const service = new BillingService({ clock: systemClock });
  const prepared = await prepareBillingInput(service, input, { billing: billingGateway, padron }, runtime);

  return service.buildVoucherPayload(prepared.input, { ...runtime, config: withConfig } as CliArcaRuntime);
}

/**
 * El comando equivalente del asistente, en las dos shells, arma la misma solicitud que el asistente con la misma
 * config. Devuelve el comando (POSIX) y la entrada que armo el parser, para revisar lo que no va a ARCA (el PDF).
 */
async function expectSameBillingRequest(
  input: BillingCommandInput,
  withConfig = config,
): Promise<{ readonly line: string; readonly parsed: BillingCommandInput }> {
  const expected = await payloadOf(input, withConfig);
  let shown = '';
  let parsed: BillingCommandInput | undefined;

  for (const platform of ['linux', 'win32'] as const) {
    const line = buildEquivalentCommand(input, {
      defaultCurrency: withConfig.monedaPorDefecto,
      environment: 'testing',
      issuerCuit: runtime.context.cuit,
      platform,
    });
    const call = await parseWithProgram(line, platform);

    expect(call.shortcut).toBe(input.shortcut);

    const plan = parseBillingCommandPlan(
      call.command,
      call.shortcut as VoucherShortcut,
      billingDefaultsFromConfig(withConfig),
    );

    expect(plan.invalidItems).toEqual([]);
    expect(plan.inputs).toHaveLength(1);
    // La misma entrada y la misma solicitud: el comando no fija nada que el CLI tome solo (REV-72).
    expect(comparableInput(plan.inputs[0] as BillingCommandInput, runtime.context.cuit), line).toEqual(
      comparableInput(input, runtime.context.cuit),
    );
    expect(await payloadOf(plan.inputs[0] as BillingCommandInput, withConfig), line).toEqual(expected);

    if (platform === 'linux') {
      shown = line;
      parsed = plan.inputs[0];
    }
  }

  return { line: shown, parsed: parsed as BillingCommandInput };
}

async function invoiceFrom(steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>, receipt = false) {
  script = createScript(steps);

  const session = createSession();
  const state = await runWizard(invoiceSteps(session), {
    advanced: { currencyCode: 'ARS', sameCurrency: false },
    receipt,
  });

  expect(script.remaining()).toBe(0);

  return buildInvoiceInput(state as NonNullable<typeof state>, session.runtime);
}

describe('el comando equivalente del asistente pasa por el parser real y arma la misma solicitud', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.mocked(process.stdout.write).mockRestore();
  });

  it('Factura C a consumidor final, de productos', async () => {
    const input = await invoiceFrom([
      [/comprobante/, 'Factura C'],
      [/A quién/, 'Consumidor final'],
      [/Qué estás facturando/, 'Productos'],
      [/Monto total/, '1.500,50'],
      [/Agregamos/, []],
    ]);

    expect((await expectSameBillingRequest(input)).line).toMatch(/^arcli fc -m 1500,50/);
  });

  // REV-61: el asistente no guarda numero a consumidor final, pero manda `DocNro` 0 como `--cf`, y con eso la vista
  // previa dice "Receptor: Consumidor final" (billing.display.ts) y no "Número de documento: N/D".
  it('con ítems, `--item` en lugar de `-m`: la misma solicitud que con el monto', async () => {
    const steps = (amount: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>) =>
      invoiceFrom([
        [/comprobante/, 'Factura C'],
        [/A quién/, 'Consumidor final'],
        [/Qué estás facturando/, 'Productos'],
        ...amount,
        [/Agregamos/, []],
      ]);
    const written = await steps([[/Monto total/, '450']]);
    const itemized = await steps([
      [/Monto total/, TAB],
      [/Descripción del ítem 1:/, 'Remera'],
      [/Cantidad/, '2'],
      [/^Unidad:/, ''],
      [/Precio unitario/, '150'],
      [/Descripción del ítem 2/, 'Envío'],
      [/Cantidad/, '1'],
      [/^Unidad:/, ''],
      [/Importe/, '150'],
      [/Descripción del ítem 3/, ''],
      [/Importe total de la factura C: \$ 450 \(2 ítems\)/, 'Confirmar'],
    ]);

    expect(await payloadOf(itemized)).toEqual(await payloadOf(written));
    expect((await expectSameBillingRequest(itemized)).line).toMatch(
      /^arcli fc --item 'Remera\|2\|150' --item 'Envío\|1\|150' --cp /,
    );
    expect((await expectSameBillingRequest(itemized)).parsed.items).toEqual(itemized.items);
  });

  it('la unidad elegida va en el `--item` y ARCA recibe lo mismo que sin ella', async () => {
    const steps = (unit: string, price: RegExp) =>
      invoiceFrom([
        [/comprobante/, 'Factura C'],
        [/A quién/, 'Consumidor final'],
        [/Qué estás facturando/, 'Productos'],
        [/Monto total/, TAB],
        [/Descripción del ítem 1:/, 'Remera'],
        [/Cantidad/, '2'],
        [/^Unidad:/, unit],
        [price, '150'],
        [/Descripción del ítem 2/, ''],
        [/Importe total de la factura C/, 'Confirmar'],
        [/Agregamos/, []],
      ]);
    const byWeight = await steps('kg', /^Precio por kg:$/);
    const same = await expectSameBillingRequest(byWeight);

    expect(same.line).toMatch(/^arcli fc --item 'Remera\|2\|150\|kg' /);
    expect(same.parsed.items).toEqual(byWeight.items);
    expect(await payloadOf(byWeight)).toEqual(await payloadOf(await steps('', /^Precio unitario:$/)));
  });

  it('los ítems copiados con código, unidad, comillas y decimales se vuelven a leer iguales', async () => {
    const items = [
      { code: 'A-1', description: 'Remera O\'Higgins "XL"', quantity: 2.5, unit: 'kg', unitPrice: 100.5 },
      { description: 'Envío, a $ domicilio & más', quantity: 1, unitPrice: 48.75 },
    ];
    const invoice = issuedInvoice(14, { total: 300 });
    const stored = storedInvoice(invoice, { puntoVenta: 3, tipo: 11 });

    localData.store = () =>
      memoryVoucherRecordStore([{ ...stored, extras: itemExtras(items), items: billingRecordItems(items) }]);
    script = createScript([
      [/comprobante querés repetir/, 'Factura C'],
      [/Cuál repetimos/, '00003-00000014'],
      [/Mismo monto/, 'Sí'],
      [/Período del servicio/, 'Un solo día'],
      [/Agregamos/, []],
    ]);

    const session = createSession([invoice]);
    const state = await runWizard(repeatSteps(session, 3, NOW), {
      advanced: { currencyCode: 'ARS', sameCurrency: false },
    });
    const input = buildInvoiceInput(state!, session.runtime);
    const { line, parsed } = await expectSameBillingRequest(input);

    expect(line).toContain(`--item 'A-1|Remera O'\\''Higgins "XL"|2,50|100,50|kg'`);
    expect(parsed.items).toEqual(input.items);
  });

  it('a consumidor final el asistente manda DocNro 0, como el comando equivalente', async () => {
    const input = await invoiceFrom([
      [/comprobante/, 'Factura C'],
      [/A quién/, 'Consumidor final'],
      [/Qué estás facturando/, 'Productos'],
      [/Monto total/, '100'],
      [/Agregamos/, []],
    ]);

    expect(await payloadOf(input)).toMatchObject({ DocNro: 0, DocTipo: 99 });
    expect((await expectSameBillingRequest(input)).line).toContain('--consumidor-final');
  });

  it('Factura A a un CUIT, con alícuota, exento, no gravado y fecha del comprobante', async () => {
    const input = await invoiceFrom([
      [/comprobante/, 'Factura A'],
      [/A quién/, 'Con CUIT'],
      [/CUIT del receptor/, '30-70996581-2'],
      [/Condición frente al IVA/, 'Responsable inscripto'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '1.165,50'],
      [/Agregamos/, ['Alícuota', 'Importe exento', 'Fecha del comprobante']],
      [/Fecha del comprobante/, '16/11/2026'],
      [/Alícuota/, '10,5%'],
      [/exenta/, '50'],
      [/no gravada/, '10,50'],
    ]);

    await expectSameBillingRequest(input);
  });

  it('Factura B a un DNI, en dólares con la cotización acordada y período de servicio', async () => {
    const input = await invoiceFrom([
      [/comprobante/, 'Factura B'],
      [/A quién/, 'Con DNI'],
      [/DNI/, '30123456'],
      [/Condición frente al IVA/, 'Consumidor final'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '100'],
      [/Agregamos/, ['Moneda extranjera', 'Período']],
      [/Moneda del comprobante/, 'Dólares'],
      [/Cómo te pagan/, 'En pesos'],
      [/Cotización de USD/, '1.185,50'],
      [/Servicio desde/, '01/10/2026'],
      [/Servicio hasta/, '31/10/2026'],
    ]);

    await expectSameBillingRequest(input);
  });

  it('Factura C en dólares cobrada en pesos con la oficial sin tocar: sin --cm y la misma solicitud (#15)', async () => {
    const input = await invoiceFrom([
      [/comprobante/, 'Factura C'],
      [/A quién/, 'Consumidor final'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '100'],
      [/Agregamos/, ['Moneda extranjera']],
      [/Moneda del comprobante/, 'Dólares'],
      [/Cómo te pagan/, 'En pesos'],
      [/Cotización de USD/, '1450'],
    ]);
    const { line } = await expectSameBillingRequest(input);

    expect(line).toContain('--moneda USD --testing');
    expect(await payloadOf(input)).toMatchObject({ CanMisMonExt: 'N', MonCotiz: 1450 });
  });

  it('FCE A con CBU, alias con puntos, transferencia y vencimiento', async () => {
    const input = await invoiceFrom([
      [/comprobante/, 'Factura de crédito electrónica A'],
      [/A quién/, 'Con CUIT'],
      [/CUIT del receptor/, '30-70996581-2'],
      [/Condición frente al IVA/, 'Responsable inscripto'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '5.000.000'],
      [/CBU/, '0110599520000012345678'],
      [/Alias del CBU/, 'mi.alias.cbu'],
      [/Agregamos/, ['Modalidad', 'Vencimiento']],
      [/Vencimiento del pago/, '30/12/2026'],
      [/Modalidad de transferencia/, 'ADC'],
    ]);

    await expectSameBillingRequest(input);
  });

  it('Recibo A a un CUIT', async () => {
    const input = await invoiceFrom(
      [
        [/Qué recibo querés emitir/, 'Recibo A'],
        [/A quién le hacés el recibo/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás cobrando/, 'Servicios'],
        [/Monto total/, '1210'],
        [/Agregamos/, []],
      ],
      true,
    );

    await expectSameBillingRequest(input);
  });

  describe('notas', () => {
    async function noteFrom(
      steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>,
      kind: 'credito' | 'debito',
      vouchers: IssuedVoucher[] = [],
    ) {
      script = createScript(steps);

      const session = createSession(vouchers);
      const state = await runWizard(noteSteps(session, 3, kind), { kind });

      expect(script.remaining()).toBe(0);

      return buildNoteInput(state as NonNullable<typeof state>, noteInputEnv(session, 3));
    }

    it('NC B por el total de una factura de la lista', async () => {
      const input = await noteFrom(
        [
          [/Sobre qué comprobante/, 'Facturas'],
          [/Qué factura\?/, 'Factura B'],
          [/A qué la asociamos/, 'A una factura'],
          [/Sobre qué factura B/, '00003-00000014'],
          [/Total o parcial/, 'Anular el total'],
          [/Agregamos/, []],
        ],
        'credito',
        [invoice({ exemptAmount: 10, total: 131 })],
      );

      expect((await expectSameBillingRequest(input)).line).toContain('--ar 14');
      // La factura era a consumidor final: la nota copia el receptor y manda `DocNro` 0 (REV-61).
      expect(await payloadOf(input)).toMatchObject({ DocNro: 0, DocTipo: 99 });
    });

    it('ND B en pesos sobre una factura en dólares', async () => {
      const input = await noteFrom(
        [
          [/Sobre qué comprobante/, 'Facturas'],
          [/Qué factura\?/, 'Factura B'],
          [/A qué la asociamos/, 'A una factura'],
          [/Sobre qué factura B/, '00003-00000014'],
          [/En qué moneda va la nota/, 'En pesos'],
          [/Monto de la nota de débito/, '25.000'],
          [/Agregamos/, []],
        ],
        'debito',
        [invoice({ currency: 'DOL', exchangeRate: 1450 })],
      );

      await expectSameBillingRequest(input);
    });

    it('NC A asociada a un período, a un CUIT', async () => {
      const input = await noteFrom(
        [
          [/Sobre qué comprobante/, 'Facturas'],
          [/Qué factura\?/, 'Factura A'],
          [/A qué la asociamos/, 'A un período'],
          [/Período desde/, '01/10/2026'],
          [/Período hasta/, '31/10/2026'],
          [/A quién va la nota/, 'Con CUIT'],
          [/CUIT del receptor/, '30-70996581-2'],
          [/concepto ajusta/, 'Servicios'],
          [/Monto de la nota de crédito/, '1.210'],
          [/Condición frente al IVA/, 'Responsable inscripto'],
          [/^Alícuota de IVA:/, '21%'],
          [/Agregamos/, []],
        ],
        'credito',
      );

      expect((await expectSameBillingRequest(input)).line).toContain('--pd 01/10/2026 --ph 31/10/2026');
    });

    it('NC FCE A de anulación', async () => {
      const input = await noteFrom(
        [
          [/Sobre qué comprobante/, 'Facturas'],
          [/Qué factura\?/, 'Factura de crédito electrónica A'],
          [/Sobre qué factura de crédito electrónica A/, '00003-00000014'],
          [/Total o parcial/, 'Parcial'],
          [/Monto de la nota de crédito/, '60,50'],
          [/Condición frente al IVA/, 'Responsable inscripto'],
          [/rechazó la factura/, 'Sí'],
          [/Agregamos/, []],
        ],
        'credito',
        [invoice({ documentNumber: 30709965812, documentTypeCode: 80 })],
      );

      // En FCE el CUIT del asociado sigue explícito aunque sea el del emisor: ARCA lo exige (10151).
      expect((await expectSameBillingRequest(input)).line).toContain('--acuit 20111111112');
    });

    it('NC C sobre una factura de otro sistema, con su fecha', async () => {
      const arca = {
        electronicBillingService: {
          getSalesPoints: async () => ({ resultGet: { ptoVenta: [{ bloqueado: 'N', emisionTipo: 'CAE', nro: 3 }] } }),
        },
      };

      script = createScript([
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura C'],
        [/A qué la asociamos/, 'A una factura'],
        [/Sobre qué factura C/, 'Ingresar el número a mano'],
        [/Punto de venta/, '50'],
        [/^Número/, '15'],
        [/^Fecha de la factura C 00050-00000015/, '10/11/2026'],
        [/A quién va la nota/, 'Consumidor final'],
        [/concepto ajusta/, 'Productos'],
        [/Monto de la nota de crédito/, '500'],
        [/Agregamos/, []],
      ]);

      const session = { ...createSession([invoice()]), arca: arca as never, salesPoints: WSFE_POINT_3 };
      const state = await runWizard(noteSteps(session, 3, 'credito'), { kind: 'credito' });

      expect(script.remaining()).toBe(0);
      const input = buildNoteInput(state as NonNullable<typeof state>, noteInputEnv(session, 3));

      // El asociado es del CUIT emisor: sin `--acuit`, que en una nota común es lo que toma el CLI (REV-59).
      expect((await expectSameBillingRequest(input)).line).toContain('--ac fc --apv 50 --ar 15 --afecha 10/11/2026');
      expect(await payloadOf(input)).toMatchObject({ DocNro: 0, DocTipo: 99 });
    });
  });

  it('el nombre y el domicilio del padrón, con acentos, emoji y comillas, llegan iguales al PDF', async () => {
    const input = await invoiceFrom([
      [/comprobante/, 'Factura A'],
      [/A quién/, 'Con CUIT'],
      [/CUIT del receptor/, '30-70996581-2'],
      [/Condición frente al IVA/, 'Responsable inscripto'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '1210'],
      [/Agregamos/, []],
    ]);
    const withReceiver = {
      ...input,
      receiverAddress: 'Av. Córdoba 1234, 5º "B" — C1055AAN',
      receiverName: "O'Brien & Peña S.R.L. 🏢 `$(rm -rf /)`",
    };
    const { parsed } = await expectSameBillingRequest(withReceiver);

    expect(parsed).toMatchObject({
      receiverAddress: withReceiver.receiverAddress,
      receiverName: withReceiver.receiverName,
    });
  });

  it('en pesos con la moneda de la config en dólares, el comando dice --moneda ARS', async () => {
    const inDollars = { ...config, monedaPorDefecto: 'USD' };
    const input = await invoiceFrom([
      [/comprobante/, 'Factura C'],
      [/A quién/, 'Consumidor final'],
      [/Qué estás facturando/, 'Productos'],
      [/Monto total/, '100'],
      [/Agregamos/, ['Moneda extranjera']],
      [/Moneda del comprobante/, 'Pesos'],
    ]);

    expect((await expectSameBillingRequest(input, inDollars)).line).toContain('--moneda ARS');
  });

  it('repetir una Factura C a consumidor final manda DocNro 0, como --cf', async () => {
    script = createScript([
      [/comprobante querés repetir/, 'Factura C'],
      [/Cuál repetimos/, '00003-00000014'],
      [/Mismo monto/, 'Sí'],
      [/Período del servicio/, 'El mes pasado'],
      [/Agregamos/, []],
    ]);

    const session = createSession([invoice({ ivaAmount: 0, netAmount: 121 })]);
    const state = await runWizard(repeatSteps(session, 3, NOW), {
      advanced: { currencyCode: 'ARS', sameCurrency: false },
    });
    const input = buildInvoiceInput(state as NonNullable<typeof state>, session.runtime);

    expect((await expectSameBillingRequest(input)).line).toContain('--consumidor-final');
    expect(await payloadOf(input)).toMatchObject({ DocNro: 0, DocTipo: 99 });
  });

  it('repetir una Factura A del mes pasado', async () => {
    script = createScript([
      [/comprobante querés repetir/, 'Factura A'],
      [/Cuál repetimos/, '00003-00000014'],
      [/Condición frente al IVA/, 'Responsable inscripto'],
      [/Mismo monto/, 'Sí'],
      [/Período del servicio/, 'El mes pasado'],
      [/Agregamos/, []],
    ]);

    const session = createSession([invoice({ documentNumber: 30709965812, documentTypeCode: 80 })]);
    const state = await runWizard(repeatSteps(session, 3, NOW), {
      advanced: { currencyCode: 'ARS', sameCurrency: false },
    });

    await expectSameBillingRequest(buildInvoiceInput(state as NonNullable<typeof state>, session.runtime));
  });
});

// Revision de NAV-4: con `cotizacion` en la config, "En pesos" arranca con la de la config si el CLI la tomaria sin
// `--cm`. Sin tocarla, el comando no lleva `--cm` y pegado emite con la misma; antes salia con la oficial (1450) y el
// comando pegado emitia con la de la config (1400).
describe('con la cotización deprecada en la config, "En pesos" sin tocar arma lo mismo que el comando', () => {
  const withRate = (extra: Record<string, unknown> = { monedaPorDefecto: 'USD' }) =>
    arcliConfigSchema.parse({ cotizacionPorDefecto: 1400, cuit: '20111111112', puntoVentaPorDefecto: 3, ...extra });

  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.mocked(process.stdout.write).mockRestore();
  });

  async function invoiceWith(withConfig: typeof config, currency: string, rate: string) {
    script = createScript([
      [/comprobante/, 'Factura C'],
      [/A quién/, 'Consumidor final'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '100'],
      [/Agregamos/, ['Moneda extranjera']],
      [/Moneda del comprobante/, currency],
      [/Cómo te pagan/, 'En pesos'],
      [/Cotización de/, rate],
    ]);

    const session = createSession([], withConfig);
    const state = await runWizard(invoiceSteps(session), { advanced: initialAdvancedOptions(withConfig) });

    expect(script.remaining()).toBe(0);

    return buildInvoiceInput(state as NonNullable<typeof state>, session.runtime);
  }

  const question = () => script.askTextStep.mock.calls.findLast(([message]) => /^Cotización de/.test(message));

  it('factura en dólares con la de la config: arranca con ella, lo dice, y el comando va sin --cm', async () => {
    const withConfig = withRate();
    const input = await invoiceWith(withConfig, '(USD)', '1400');

    expect(question()?.[0]).toBe('Cotización de USD (la de tu config, `cotizacion`, es 1.400):');
    expect(question()?.[1]?.previousAnswer).toBe('1400');
    expect(input).toMatchObject({ exchangeRate: 1400, exchangeRateSource: 'config' });

    const { line } = await expectSameBillingRequest(input, withConfig);

    expect(line).toContain('--moneda USD --testing');
    expect(await payloadOf(input, withConfig)).toMatchObject({ MonCotiz: 1400 });
  });

  it('editada, es la acordada y va con --cm', async () => {
    const withConfig = withRate();
    const input = await invoiceWith(withConfig, '(USD)', '1.380');
    const { line } = await expectSameBillingRequest(input, withConfig);

    expect(line).toContain('--moneda USD --cm 1380');
  });

  it('sin moneda en la config, la de la config vale para euros', async () => {
    const withConfig = withRate({});
    const input = await invoiceWith(withConfig, '(EUR)', '1400');
    const { line } = await expectSameBillingRequest(input, withConfig);

    expect(line).toContain('--moneda EUR --testing');
    expect(await payloadOf(input, withConfig)).toMatchObject({ MonCotiz: 1400, MonId: '060' });
  });

  it('con la config en dólares, en euros no aplica: arranca con la oficial y sin tocarla tampoco lleva --cm', async () => {
    const withConfig = withRate();
    const input = await invoiceWith(withConfig, '(EUR)', '1450');

    expect(question()?.[0]).toBe('Cotización de EUR (la oficial de ARCA es 1.450):');

    const { line } = await expectSameBillingRequest(input, withConfig);

    expect(line).toContain('--moneda EUR --testing');
    expect(await payloadOf(input, withConfig)).toMatchObject({ MonCotiz: 1450 });
  });

  it('Repetir una factura en dólares cobrada en pesos', async () => {
    const withConfig = withRate();

    script = createScript([
      [/comprobante querés repetir/, 'Factura C'],
      [/Cuál repetimos/, '00003-00000014'],
      [/Mismo monto/, 'Sí'],
      [/Cómo te pagan/, 'En pesos'],
      [/Cotización de USD/, '1400'],
      [/Período del servicio/, 'El mes pasado'],
      [/Agregamos/, []],
    ]);

    const session = createSession(
      [invoice({ currency: 'DOL', exchangeRate: 1300, ivaAmount: 0, netAmount: 100, total: 100 })],
      withConfig,
    );
    const state = await runWizard(repeatSteps(session, 3, NOW), {
      advanced: { currencyCode: 'ARS', sameCurrency: false },
    });
    const input = buildInvoiceInput(state as NonNullable<typeof state>, session.runtime);
    const { line } = await expectSameBillingRequest(input, withConfig);

    expect(line).toMatch(/--moneda USD --sd /);
    expect(line).not.toContain('--cm');
    expect(await payloadOf(input, withConfig)).toMatchObject({ MonCotiz: 1400 });
  });

  it('nota por período en dólares cobrada en pesos', async () => {
    const withConfig = withRate();

    script = createScript([
      [/Sobre qué comprobante/, 'Facturas'],
      [/Qué factura\?/, 'Factura C'],
      [/A qué la asociamos/, 'A un período'],
      [/Período desde/, '01/10/2026'],
      [/Período hasta/, '31/10/2026'],
      [/A quién va la nota/, 'Consumidor final'],
      [/concepto ajusta/, 'Productos'],
      [/Monto de la nota de crédito/, '100'],
      [/Agregamos/, ['Moneda extranjera']],
      [/Moneda del comprobante/, '(USD)'],
      [/Cómo te pagan/, 'En pesos'],
      [/Cotización de USD/, '1400'],
    ]);

    const session = createSession([], withConfig);
    const state = await runWizard(noteSteps(session, 3, 'credito'), { kind: 'credito' });
    const input = buildNoteInput(state as NonNullable<typeof state>, noteInputEnv(session, 3));
    const { line } = await expectSameBillingRequest(input, withConfig);

    expect(line).toContain('--moneda USD --pd 01/10/2026');
    expect(line).not.toContain('--cm');
    expect(await payloadOf(input, withConfig)).toMatchObject({ MonCotiz: 1400 });
  });
});

describe('el comando equivalente de la E con textos raros pasa por el parser real', () => {
  const exportGateway: ExportGateway = {
    authorize: () => Promise.reject(new Error('no emite')),
    checkPermit: async () => 'OK',
    getActivities: async () => [{ id: 620100, name: 'SERVICIOS DE CONSULTORES EN INFORMATICA' }],
    getCurrencies: async () => [{ code: 'DOL', name: 'Dólar Estadounidense' }],
    getDestinationCountries: async () => [
      { code: 203, name: 'BRASIL' },
      { code: 212, name: 'ESTADOS UNIDOS' },
    ],
    getDestinationCountryCuits: async () => [{ countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 }],
    getIncoterms: async () => [{ code: 'FOB', name: 'FOB' }],
    getLanguages: async () => [{ id: 1, name: 'Español' }],
    getLastRequestId: async () => 0,
    getLastVoucherNumber: async () => 0,
    getQuotations: async () => [{ code: 'DOL', date: '20261118', rate: 1450 }],
    getSalesPoints: async () => [],
    getUnits: async () => [
      { id: 1, name: 'kilogramos' },
      { id: 7, name: 'unidades' },
    ],
    getVoucher: async (query) => ({
      activities: [620100],
      arcaType: query.arcaType,
      clientAddress: '123 Main St',
      clientCountryCuit: 55000002126,
      clientName: 'ACME LLC',
      currencyCode: 'DOL',
      date: '20261101',
      destinationCountry: 212,
      exchangeRate: 1400,
      exportType: 2,
      number: query.number,
      pointOfSale: query.pointOfSale,
      result: 'A',
      total: 1500,
    }),
  };

  const exportRuntime = {
    config: arcliConfigSchema.parse({
      cuit: '20111111112',
      exportacion: { actividad: 620100 },
      puntoVentaPorDefecto: 3,
    }),
    cuit: 20111111112,
    environment: 'testing' as const,
  };

  async function expectSameExportRequest(input: ExportVoucherInput): Promise<void> {
    const service = new ExportService({ clock: { now: () => NOW } });
    const expected = await service.resolve(input, exportGateway, exportRuntime);

    for (const platform of ['linux', 'win32'] as const) {
      const line = buildExportEquivalentCommand(input, { activity: 620100, environment: 'testing', platform });
      const call = await parseWithProgram(line, platform);

      expect(call.exportKind?.shortcut).toBe((input.voucherKind ?? EXPORT_VOUCHER_KIND).shortcut);

      const plan = parseExportCommandPlan(call.command, { voucherKind: call.exportKind });

      expect(comparableInput(plan.input, 20111111112), line).toEqual(
        comparableInput({ activity: 620100, ...asEquivalentItems(input) }, 20111111112),
      );

      const resolved = await service.resolve(plan.input, exportGateway, exportRuntime);

      expect(resolved.payload, line).toEqual(expected.payload);
    }
  }

  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.mocked(process.stdout.write).mockRestore();
  });

  it('cliente con acentos, ñ, apóstrofes, comillas y símbolos de shell', async () => {
    await expectSameExportRequest({
      amount: 1500,
      clientAddress: `Rua São João 1º, "Edifício D'Ávila" $HOME & ; | > \`ls\``,
      clientName: "O'Brien & Peña ‘Ltda’ — Ñandú",
      clientTaxId: '12-3456789',
      currencyCode: 'DOL',
      description: 'Consultoría de software: diseño, análisis y 100% remoto (¡urgente!)',
      destinationCountry: 'ESTADOS UNIDOS',
      emit: false,
      exportType: 2,
      sameCurrency: true,
    });
  });

  it('ítems con descripciones raras, decimales y unidades', async () => {
    await expectSameExportRequest({
      amount: 1500.75,
      clientAddress: '123 Main St',
      clientName: 'ACME LLC',
      currencyCode: 'DOL',
      destinationCountry: 'ESTADOS UNIDOS',
      emit: false,
      exportType: 1,
      incoterm: 'FOB',
      incotermDescription: 'FOB Bs. As.',
      items: [
        { description: "Café 'de especialidad' 500 g", quantity: 2.5, unit: 1, unitPrice: 400.3 },
        { description: 'Flete "puerta a puerta"', quantity: 1, unitPrice: 500 },
      ],
      observations: 'Línea con acentos: ñ, ü, ç',
      permits: ['26001EC01000123A'],
      permitsExisting: true,
    });
  });

  it('el ítem por defecto del asistente (NAV-10) va como `--item` y pide a ARCA lo mismo que sin ítems', async () => {
    const base: ExportVoucherInput = {
      amount: 1500.5,
      clientAddress: '123 Main St',
      clientName: 'ACME LLC',
      currencyCode: 'DOL',
      destinationCountry: 'ESTADOS UNIDOS',
      emit: false,
      exportType: 2,
      sameCurrency: true,
    };
    const withItem: ExportVoucherInput = {
      ...base,
      items: [{ description: 'Según detalle', quantity: 1, unit: 7, unitPrice: 1500.5 }],
    };
    const service = new ExportService({ clock: { now: () => NOW } });

    expect(
      buildExportEquivalentCommand(withItem, { activity: 620100, environment: 'testing', platform: 'linux' }),
    ).not.toMatch(/ -m |--monto/);
    expect(
      buildExportEquivalentCommand(withItem, { activity: 620100, environment: 'testing', platform: 'linux' }),
    ).toContain("--item 'Según detalle|1|1500,50'");
    await expectSameExportRequest(withItem);
    expect((await service.resolve(withItem, exportGateway, exportRuntime)).payload).toEqual(
      (await service.resolve(base, exportGateway, exportRuntime)).payload,
    );
  });

  it('ítems con código y seis decimales en la cantidad y el precio', async () => {
    await expectSameExportRequest({
      amount: 1000.12,
      clientAddress: '123 Main St',
      clientName: 'ACME LLC',
      currencyCode: 'DOL',
      destinationCountry: 'ESTADOS UNIDOS',
      emit: false,
      exportType: 2,
      items: [{ code: 'J-1', description: 'Jugo', quantity: 0.125, unit: 7, unitPrice: 8000.987654 }],
      sameCurrency: true,
    });
  });

  it('la fecha del comprobante elegida en los opcionales va con `--fecha` (EXPO-11)', async () => {
    const input: ExportVoucherInput = {
      amount: 1500,
      clientAddress: '123 Main St',
      clientName: 'ACME LLC',
      currencyCode: 'DOL',
      destinationCountry: 'ESTADOS UNIDOS',
      emit: false,
      exportType: 2,
      sameCurrency: true,
      voucherDate: '16/11/2026',
    };

    expect(
      buildExportEquivalentCommand(input, { activity: 620100, environment: 'testing', platform: 'linux' }),
    ).toContain('--fecha 16/11/2026');
    await expectSameExportRequest(input);
    await expectSameExportRequest({
      amount: 500,
      associatedVoucher: { number: 1, pointOfSale: 4 },
      emit: false,
      voucherDate: '17/11/2026',
      voucherKind: EXPORT_CREDIT_NOTE_KIND,
    });
  });

  it('una fecha de pago anterior a hoy pero no a la del comprobante va con `--fecha-pago` y el servicio la acepta (EXPO-12)', async () => {
    const input: ExportVoucherInput = {
      amount: 1500,
      clientAddress: '123 Main St',
      clientName: 'ACME LLC',
      currencyCode: 'DOL',
      destinationCountry: 'ESTADOS UNIDOS',
      emit: false,
      exportType: 2,
      paymentDate: '17/11/2026',
      sameCurrency: true,
      voucherDate: '16/11/2026',
    };

    expect(
      buildExportEquivalentCommand(input, { activity: 620100, environment: 'testing', platform: 'linux' }),
    ).toContain('--fecha-pago 17/11/2026');
    await expectSameExportRequest(input);
  });

  it('una NC E sobre la factura, con su asociado', async () => {
    await expectSameExportRequest({
      amount: 500,
      associatedVoucher: { number: 1, pointOfSale: 4 },
      emit: false,
      voucherKind: EXPORT_CREDIT_NOTE_KIND,
    });
  });

  // NAV-9: la cotización de la E arranca escrita con la que toma el CLI. Sin tocarla, la entrada no la lleva (el comando
  // va sin `--cm`) y la solicitud sale igual; editada, la lleva. El asistente al azar solo llega en la factura: la de
  // las pantallas es de servicios, donde no se pregunta.
  describe('la cotización de la E en bienes, sin tocar y editada (NAV-9)', () => {
    const goodsVoucher = async (query: Parameters<ExportGateway['getVoucher']>[0]) => ({
      ...(await exportGateway.getVoucher(query))!,
      exportType: 1 as const,
      incoterm: 'FOB',
      sameCurrency: false,
    });
    const goodsGateway: ExportGateway = { ...exportGateway, getVoucher: goodsVoucher };

    /** El comando equivalente arma la misma solicitud: devuelve el comando y la cotización que va a ARCA. */
    async function expectSameGoodsRequest(
      input: ExportVoucherInput,
      gateway: ExportGateway = goodsGateway,
    ): Promise<{ line: string; sent: number }> {
      const service = new ExportService({ clock: { now: () => NOW } });
      const expected = await service.resolve(input, gateway, exportRuntime);
      const line = buildExportEquivalentCommand(input, { activity: 620100, environment: 'testing', platform: 'linux' });
      const call = await parseWithProgram(line, 'linux');
      const plan = parseExportCommandPlan(call.command, { voucherKind: call.exportKind });
      const resolved = await service.resolve(plan.input, gateway, exportRuntime);

      expect(resolved.payload, line).toEqual(expected.payload);

      return { line, sent: expected.payload.Moneda_ctz };
    }

    it.each([
      ['sin tocar', '1400', undefined, 1400],
      ['editada', '1.300', 1300, 1300],
    ])('nota de crédito E, %s', async (_case, typed, exchangeRate, sent) => {
      script = createScript([
        [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
        [/^Punto de venta:/, '4'],
        [/^Número:/, '1'],
        [/En qué moneda va la nota/, 'En USD'],
        [/^Cotización de USD \(la de la factura E es 1\.400\):$/, typed],
        ...noteExportItem('500'),
        [/Permisos de embarque/, ''],
        [/Agregamos/, []],
      ]);

      const state = await runWizard(exportNoteSteps('credito', createSession(), goodsGateway, 4), {});
      const input = buildExportNoteInput(state as NonNullable<typeof state>, { kind: 'credito' });

      const request = await expectSameGoodsRequest(input);

      expect(input.exchangeRate).toBe(exchangeRate);
      expect(request.sent).toBe(sent);

      if (exchangeRate === undefined) {
        expect(request.line).not.toContain('--cm');
      } else {
        expect(request.line).toContain(`--cm ${exchangeRate}`);
      }
    });

    const euroGateway: ExportGateway = {
      ...exportGateway,
      getCurrencies: async () => [{ code: '060', name: 'Euro' }],
      getQuotations: async () => [{ code: '060', date: '20261118', rate: 1600 }],
    };

    // ARQ-22: la E en otra moneda que dólares, con lo que arma el asistente.
    it.each([
      ['cobrada en euros', 1, { sameCurrency: true }, 'S', 1600, '--moneda 060 --misma-moneda'],
      ['cobrada en pesos, con --cm', 1, { exchangeRate: 1650.5, sameCurrency: false }, 'N', 1650.5, '--cm 1650,50'],
      ['de otros (tipo 4), cobrada en pesos', 4, { sameCurrency: false }, 'N', 1600, '--tipo-expo 4'],
      ['de otros (tipo 4), cobrada en euros', 4, { sameCurrency: true }, 'S', 1600, '--misma-moneda'],
    ] as const)('factura E en euros, %s', async (_case, exportType, paid, sameCurrencyFlag, rate, flag) => {
      const input = buildExportInput(
        {
          clientAddress: '123 Main St',
          clientName: 'ACME LLC',
          currencyCode: '060',
          destinationCountry: 'ESTADOS UNIDOS',
          exportType,
          incoterm: exportType === 1 ? 'FOB' : undefined,
          items: [{ description: 'Bienes varios', quantity: 2, unit: 7, unitPrice: 750 }],
          options: {},
          ...paid,
        },
        { configuredActivity: 620100 },
      );
      const { line, sent } = await expectSameGoodsRequest(input, euroGateway);
      const { payload } = await new ExportService({ clock: { now: () => NOW } }).resolve(
        input,
        euroGateway,
        exportRuntime,
      );

      expect(line).toContain('--moneda 060');
      expect(line).toContain(flag);
      expect(sent).toBe(rate);
      expect(payload).toMatchObject({ CanMisMonExt: sameCurrencyFlag, Moneda_Id: '060' });
    });

    // ARQ-22: la nota en pesos sobre una factura en dólares (2051), con su propio monto y cotización 1.
    it.each([
      ['credito', 1],
      ['credito', 2],
      ['credito', 4],
      ['debito', 1],
      ['debito', 2],
      ['debito', 4],
    ] as const)('nota de %s E en pesos, tipo de exportación %s', async (kind, exportType) => {
      script = createScript([
        [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
        [/^Punto de venta:/, '4'],
        [/^Número:/, '1'],
        [/En qué moneda va la nota/, 'En pesos'],
        ...singleExportItem('250.000', 'Diferencia de cambio'),
        ...(exportType === 1 ? ([[/Permisos de embarque/, '']] as const) : []),
        [/Agregamos/, []],
      ]);

      const notesGateway: ExportGateway = {
        ...exportGateway,
        getVoucher: async (query) => ({
          ...(await goodsVoucher(query)),
          exportType,
          incoterm: exportType === 1 ? 'FOB' : undefined,
        }),
      };
      const state = await runWizard(exportNoteSteps(kind, createSession(), notesGateway, 4), {});
      const input = buildExportNoteInput(state as NonNullable<typeof state>, { kind });
      const request = await expectSameGoodsRequest(input, notesGateway);

      expect(request.line).toContain('--moneda PES');
      expect(request.line).not.toContain('--cm');
      expect(request.sent).toBe(1);
    });

    it.each([
      ['sin tocar', '1450', undefined, 1450],
      ['editada', '1.300', 1300, 1300],
    ])('Repetir E, %s', async (_case, typed, exchangeRate, sent) => {
      script = createScript([
        [/Cuál repetimos/, '00004-00000001'],
        ...KEEP_EXPORT_ITEMS,
        [/Cómo te pagan/, 'En pesos'],
        [/^Cotización de USD \(la oficial de ARCA es 1\.450\):$/, typed],
        [/Permisos de embarque/, ''],
        [/Agregamos/, []],
      ]);

      const session = createSession();
      const repeatGateway = { ...goodsGateway, getLastVoucherNumber: async () => 1 };
      const state = await runWizard(
        exportRepeatSteps(
          session,
          repeatGateway,
          {
            countries: [{ code: 212, name: 'ESTADOS UNIDOS' }],
            countryCuits: await exportGateway.getDestinationCountryCuits(),
          },
          4,
        ),
        {},
      );
      const input = buildExportRepeatInput(state as NonNullable<typeof state>, {});

      const request = await expectSameGoodsRequest(input);

      expect(input.exchangeRate).toBe(exchangeRate);
      expect(request.sent).toBe(sent);

      if (exchangeRate === undefined) {
        expect(request.line).not.toContain('--cm');
      } else {
        expect(request.line).toContain(`--cm ${exchangeRate}`);
      }
    });
  });
});

/**
 * Varias alícuotas en el asistente: lo mismo que `--alicuota TASA:MONTO` repetido. El camino de una sola alícuota no
 * cambia; "Varias alícuotas" es una opción más de "Alícuota de IVA:".
 */
describe('varias alícuotas en el asistente', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.mocked(process.stdout.write).mockRestore();
  });

  /** La solicitud a ARCA del comando escrito a mano, como lo pega quien usa el CLI. */
  async function cliPayload(line: string) {
    const call = await parseWithProgram(line, 'linux');
    const plan = parseBillingCommandPlan(
      call.command,
      call.shortcut as VoucherShortcut,
      billingDefaultsFromConfig(config),
    );

    expect(plan.invalidItems).toEqual([]);

    return payloadOf(plan.inputs[0] as BillingCommandInput);
  }

  const RECEIVER_A: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [
    [/comprobante/, 'Factura A'],
    [/A quién/, 'Con CUIT'],
    [/CUIT del receptor/, '30-70996581-2'],
    [/Condición frente al IVA/, 'Responsable inscripto'],
    [/Qué estás facturando/, 'Servicios'],
  ];

  const TWO_RATES: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [
    [/^Alícuota de IVA:/, 'Varias alícuotas'],
    [/^Alícuota 1:/, '21%'],
    [/^Monto con IVA al 21%/, '1.210'],
    [/^Alícuota 2:/, '10,5%'],
    [/^Monto con IVA al 10,5%/, '552,50'],
  ];

  // Criterios 1 y 2.
  it('Factura A con dos alícuotas: el mismo pedido a ARCA que --alicuota TASA:MONTO repetido', async () => {
    const input = await invoiceFrom([
      ...RECEIVER_A,
      [/Monto total/, '1.762,50'],
      [/Agregamos/, ['Alícuota']],
      ...TWO_RATES,
      [/Agregamos otra alícuota/, 'No, seguir'],
    ]);

    expect(input.ivaRateAmounts).toEqual([
      { amount: 1210, rate: '21' },
      { amount: 552.5, rate: '10.5' },
    ]);
    expect(input.ivaRate).toBeUndefined();

    const { line } = await expectSameBillingRequest(input);

    expect(line).toContain('--alicuota 21:1210 --alicuota 10.5:552,50');
    expect(await payloadOf(input)).toEqual(
      await cliPayload(
        'arcli fa --cs --cuit 30709965812 --ir-ri --alicuota general:1210 --alicuota reducida:552,50 --testing',
      ),
    );
  });

  // Criterio 3.
  it('volver desde una alícuota no pierde las ya cargadas, y al volver al paso arranca en el resumen', async () => {
    const input = await invoiceFrom([
      [/comprobante/, 'Factura B'],
      [/A quién/, 'Consumidor final'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '2.000'],
      [/Agregamos/, ['Alícuota', 'Importe exento']],
      [/^Alícuota de IVA:/, 'Varias alícuotas'],
      [/^Alícuota 1:/, '21%'],
      [/^Monto con IVA al 21%/, '1.210'],
      // Esc vuelve al monto de la anterior, con lo escrito.
      [/^Alícuota 2:/, BACK],
      [/^Monto con IVA al 21%/, '1.210'],
      [/^Alícuota 2:/, '10,5%'],
      [/^Monto con IVA al 10,5%/, '552,50'],
      [/Agregamos otra alícuota/, 'Sí, agregar otra alícuota'],
      [/^Alícuota 3:/, '27%'],
      [/^Monto con IVA al 27%/, '127'],
      [/Agregamos otra alícuota/, 'No, seguir'],
      // Desde el exento se vuelve al resumen, y de ahí hacia atrás hasta la lista.
      [/exenta/, BACK],
      [/Van \$ 1\.210 al 21%, \$ 552,50 al 10,5% y \$ 127 al 27%\. ¿Agregamos otra alícuota\?/, BACK],
      [/^Monto con IVA al 27%/, BACK],
      [/^Alícuota 3:/, BACK],
      [/Agregamos otra alícuota/, BACK],
      [/^Monto con IVA al 10,5%/, BACK],
      [/^Alícuota 2:/, BACK],
      [/^Monto con IVA al 21%/, BACK],
      [/^Alícuota 1:/, BACK],
      // La lista arranca en "Varias alícuotas" y, elegida de nuevo, el resumen tiene las tres.
      [/^Alícuota de IVA:/, 'Varias alícuotas'],
      [/Van \$ 1\.210 al 21%, \$ 552,50 al 10,5% y \$ 127 al 27%/, 'No, seguir'],
      [/exenta/, '110,50'],
      [/no gravada/, ''],
    ]);
    const listCalls = script.chooseStep.mock.calls.filter(([message]) => /^Alícuota de IVA:/.test(message));

    expect(listCalls.at(-1)?.[2]).toBe('varias');
    expect(
      script.askTextStep.mock.calls.filter(([message]) => /^Monto con IVA al 21%/.test(message))[1]?.[1]
        ?.previousAnswer,
    ).toBe('1210');
    expect(input.ivaRateAmounts).toEqual([
      { amount: 1210, rate: '21' },
      { amount: 552.5, rate: '10.5' },
      { amount: 127, rate: '27' },
    ]);
    expect(await payloadOf(input)).toEqual(
      await cliPayload(
        'arcli fb --cs --consumidor-final -m 2.000 --alicuota 21:1210 --alicuota 10.5:552,50 --alicuota 27:127 --exento 110,50 --testing',
      ),
    );
    await expectSameBillingRequest(input);
  });

  it('la segunda alícuota arranca con lo que falta del monto total y no repite la primera', async () => {
    const input = await invoiceFrom([
      ...RECEIVER_A,
      [/Monto total/, '1.762,50'],
      [/Agregamos/, ['Alícuota']],
      [/^Alícuota de IVA:/, 'Varias alícuotas'],
      [/^Alícuota 1:/, '21%'],
      [/^Monto con IVA al 21%/, '1.210'],
      [/^Alícuota 2:/, '10,5%'],
      // Enter: lo que falta.
      [/^Monto con IVA al 10,5%/, ''],
      [/Agregamos otra alícuota/, 'No, seguir'],
    ]);
    const second = script.chooseStep.mock.calls.find(([message]) => /^Alícuota 2:/.test(message));
    const amount = script.askTextStep.mock.calls.find(([message]) => /^Monto con IVA al 10,5%/.test(message));

    expect(onlyChoices(second?.[1] ?? []).map((choice) => choice.value)).not.toContain('21');
    expect(amount?.[1]?.defaultValue).toBe('552,50');
    expect(input.ivaRateAmounts).toEqual([
      { amount: 1210, rate: '21' },
      { amount: 552.5, rate: '10.5' },
    ]);
  });

  it('si las alícuotas no suman lo gravado del total, vuelve a ellas con el aviso', async () => {
    script = createScript([
      ...RECEIVER_A,
      [/Monto total/, '2.000'],
      [/Agregamos/, ['Alícuota']],
      ...TWO_RATES,
      [/Agregamos otra alícuota/, 'No, seguir'],
      // El control final vuelve al resumen, con el aviso.
      [/Agregamos otra alícuota/, 'Sí, agregar otra alícuota'],
      [/^Alícuota 3:/, '27%'],
      [/^Monto con IVA al 27%/, '237,50'],
      [/Agregamos otra alícuota/, 'No, seguir'],
    ]);

    const session = createSession();
    // Con el control final del flujo, como `runInvoiceFlow`.
    const state = await runWizard(
      invoiceSteps(session),
      { advanced: { currencyCode: 'ARS', sameCurrency: false } },
      undefined,
      { finalize: invoiceFinalize(() => billingRuleEnv(session.runtime, new Date())) },
    );

    expect(script.remaining()).toBe(0);

    const input = buildInvoiceInput(state as NonNullable<typeof state>, session.runtime);
    const written = vi
      .mocked(process.stdout.write)
      .mock.calls.map(([chunk]) => String(chunk))
      .join('');

    expect(written).toMatch(/La suma de las alícuotas \(\$ 1\.762,50\) no coincide con lo gravado del monto total/);
    expect(input.ivaRateAmounts).toHaveLength(3);
    await expectSameBillingRequest(input);
  });

  it('una sola alícuota sigue igual de corta y sin --alicuota TASA:MONTO', async () => {
    const input = await invoiceFrom([
      ...RECEIVER_A,
      [/Monto total/, '1.105'],
      [/Agregamos/, ['Alícuota']],
      [/^Alícuota de IVA:/, '10,5%'],
    ]);
    const list = script.chooseStep.mock.calls.find(([message]) => /^Alícuota de IVA:/.test(message));

    // Falla hoy solo por la opción nueva: el resto del camino ya es este.
    expect(onlyChoices(list?.[1] ?? []).at(-1)?.name).toMatch(/Varias alícuotas/);
    expect(input.ivaRate).toBe('10.5');
    expect(input.ivaRateAmounts).toBeUndefined();
  });

  it('repetir una Factura A con dos alícuotas las trae y "Mismo monto" arma la misma factura', async () => {
    script = createScript([
      [/comprobante querés repetir/, 'Factura A'],
      [/Cuál repetimos/, '00003-00000014'],
      [/Condición frente al IVA/, 'Responsable inscripto'],
      [/Mismo monto/, 'Sí'],
      [/Período del servicio/, 'El mes pasado'],
      [/Agregamos/, []],
    ]);

    const session = createSession([twoRatesInvoice()]);
    const state = await runWizard(repeatSteps(session, 3, NOW), {
      advanced: { currencyCode: 'ARS', sameCurrency: false },
    });

    expect(script.remaining()).toBe(0);

    const input = buildInvoiceInput(state as NonNullable<typeof state>, session.runtime);

    expect(input.ivaRateAmounts).toEqual([
      { amount: 1210, rate: '21' },
      { amount: 552.5, rate: '10.5' },
    ]);
    expect((await expectSameBillingRequest(input)).line).toContain('--alicuota 21:1210 --alicuota 10.5:552,50');
    expect(await payloadOf(input)).toMatchObject({ ImpIVA: 262.5, ImpNeto: 1500, ImpTotal: 1762.5 });
  });

  it('repetir con otro monto: las alícuotas arrancan marcadas con lo copiado', async () => {
    script = createScript([
      [/comprobante querés repetir/, 'Factura A'],
      [/Cuál repetimos/, '00003-00000014'],
      [/Condición frente al IVA/, 'Responsable inscripto'],
      [/Mismo monto/, 'No'],
      [/Monto total/, '2.420'],
      [/Período del servicio/, 'El mes pasado'],
      [/Agregamos/, ['Alícuota']],
      [/^Alícuota de IVA:/, 'Varias alícuotas'],
      [/Van \$ 1\.210 al 21% y \$ 552,50 al 10,5%/, BACK],
      [/^Monto con IVA al 10,5%/, '1.210'],
      [/Agregamos otra alícuota/, 'No, seguir'],
    ]);

    const session = createSession([twoRatesInvoice()]);
    const state = await runWizard(repeatSteps(session, 3, NOW), {
      advanced: { currencyCode: 'ARS', sameCurrency: false },
    });

    expect(script.remaining()).toBe(0);

    const optionals = script.chooseManyStep.mock.calls.find(([message]) => /Agregamos/.test(message));

    expect(optionals?.[2]).toContain('alicuota');

    const input = buildInvoiceInput(state as NonNullable<typeof state>, session.runtime);

    expect(input.ivaRateAmounts).toEqual([
      { amount: 1210, rate: '21' },
      { amount: 1210, rate: '10.5' },
    ]);
    await expectSameBillingRequest(input);
  });

  describe('notas', () => {
    async function noteFrom(steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>, vouchers: IssuedVoucher[] = []) {
      script = createScript(steps);

      const session = createSession(vouchers);
      const state = await runWizard(noteSteps(session, 3, 'credito'), { kind: 'credito' });

      expect(script.remaining()).toBe(0);

      return buildNoteInput(state as NonNullable<typeof state>, noteInputEnv(session, 3));
    }

    it('NC A por período con dos alícuotas', async () => {
      const input = await noteFrom([
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura A'],
        [/A qué la asociamos/, 'A un período'],
        [/Período desde/, '01/10/2026'],
        [/Período hasta/, '31/10/2026'],
        [/A quién va la nota/, 'Con CUIT'],
        [/CUIT del receptor/, '30-70996581-2'],
        [/concepto ajusta/, 'Servicios'],
        [/Monto de la nota de crédito/, '1.762,50'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        ...TWO_RATES,
        [/Agregamos otra alícuota/, 'No, seguir'],
        [/Agregamos/, []],
      ]);

      expect(input.ivaRateAmounts).toEqual([
        { amount: 1210, rate: '21' },
        { amount: 552.5, rate: '10.5' },
      ]);
      expect((await expectSameBillingRequest(input)).line).toContain('--alicuota 21:1210 --alicuota 10.5:552,50');
    });

    it('NC A que anula el total de una factura con dos alícuotas copia las dos', async () => {
      const input = await noteFrom(
        [
          [/Sobre qué comprobante/, 'Facturas'],
          [/Qué factura\?/, 'Factura A'],
          [/A qué la asociamos/, 'A una factura'],
          [/Sobre qué factura A/, '00003-00000014'],
          [/Total o parcial/, 'Anular el total'],
          [/Condición frente al IVA/, 'Responsable inscripto'],
          [/Agregamos/, []],
        ],
        [twoRatesInvoice()],
      );

      expect(input.ivaRateAmounts).toEqual([
        { amount: 1210, rate: '21' },
        { amount: 552.5, rate: '10.5' },
      ]);
      expect((await expectSameBillingRequest(input)).line).toContain('--alicuota 21:1210 --alicuota 10.5:552,50');
      expect(await payloadOf(input)).toMatchObject({ ImpIVA: 262.5, ImpNeto: 1500, ImpTotal: 1762.5 });
    });

    // Revisión de #439: el paso de los montos depende de la factura, como la lista.
    it('al volver y elegir otra factura, las alícuotas arrancan con las de la nueva', async () => {
      const other = invoice({
        documentNumber: 30709965812,
        documentTypeCode: 80,
        ivaAliquots: [
          { amount: 189, base: 700, id: 6 },
          { amount: 42, base: 400, id: 4 },
        ],
        ivaAmount: 231,
        netAmount: 1100,
        number: 15,
        total: 1331,
      });
      const input = await noteFrom(
        [
          [/Sobre qué comprobante/, 'Facturas'],
          [/Qué factura\?/, 'Factura A'],
          [/A qué la asociamos/, 'A una factura'],
          [/Sobre qué factura A/, '00003-00000014'],
          [/Total o parcial/, 'Parcial'],
          [/Monto de la nota de crédito/, '605'],
          [/Condición frente al IVA/, 'Responsable inscripto'],
          [/^Alícuota de IVA del comprobante:/, 'Varias alícuotas'],
          [/Van \$ 1\.210 al 21% y \$ 552,50 al 10,5%/, 'No, seguir'],
          // Desde los opcionales, hacia atrás hasta la factura, con las alícuotas ya respondidas.
          [/Agregamos/, BACK],
          [/Van \$ 1\.210 al 21% y \$ 552,50 al 10,5%/, BACK],
          [/^Monto con IVA al 10,5%/, BACK],
          [/^Alícuota 2:/, BACK],
          [/^Monto con IVA al 21%/, BACK],
          [/^Alícuota 1:/, BACK],
          [/^Alícuota de IVA del comprobante:/, BACK],
          [/Condición frente al IVA/, BACK],
          [/Monto de la nota de crédito/, BACK],
          [/Total o parcial/, BACK],
          [/Sobre qué factura A/, '00003-00000015'],
          [/Total o parcial/, 'Parcial'],
          [/Monto de la nota de crédito/, '1.331'],
          [/Condición frente al IVA/, 'Responsable inscripto'],
          [/^Alícuota de IVA del comprobante:/, 'Varias alícuotas'],
          [/Van \$ 889 al 27% y \$ 442 al 10,5%/, 'No, seguir'],
          [/Agregamos/, []],
        ],
        [twoRatesInvoice(), other],
      );

      expect(input.ivaRateAmounts).toEqual([
        { amount: 889, rate: '27' },
        { amount: 442, rate: '10.5' },
      ]);
      await expectSameBillingRequest(input);
    });

    it('NC A parcial sobre una factura con dos alícuotas: arranca en las suyas, para ajustar los montos', async () => {
      const input = await noteFrom(
        [
          [/Sobre qué comprobante/, 'Facturas'],
          [/Qué factura\?/, 'Factura A'],
          [/A qué la asociamos/, 'A una factura'],
          [/Sobre qué factura A/, '00003-00000014'],
          [/Total o parcial/, 'Parcial'],
          [/Monto de la nota de crédito/, '605'],
          [/Condición frente al IVA/, 'Responsable inscripto'],
          [/^Alícuota de IVA del comprobante:/, 'Varias alícuotas'],
          [/Van \$ 1\.210 al 21% y \$ 552,50 al 10,5%/, BACK],
          [/^Monto con IVA al 10,5%/, BACK],
          [/^Alícuota 2:/, BACK],
          [/^Monto con IVA al 21%/, '484'],
          [/^Alícuota 2:/, '10,5%'],
          [/^Monto con IVA al 10,5%/, '121'],
          [/Van \$ 484 al 21% y \$ 121 al 10,5%/, 'No, seguir'],
          [/Agregamos/, []],
        ],
        [twoRatesInvoice()],
      );

      expect(input.ivaRateAmounts).toEqual([
        { amount: 484, rate: '21' },
        { amount: 121, rate: '10.5' },
      ]);
      expect((await expectSameBillingRequest(input)).line).toContain('--alicuota 21:484 --alicuota 10.5:121');
    });
  });
});

/** Una Factura A a un CUIT con $ 1.210 al 21% y $ 552,50 al 10,5%, como la devuelve ARCA (FECompConsultar). */
function twoRatesInvoice(): IssuedVoucher {
  return invoice({
    documentNumber: 30709965812,
    documentTypeCode: 80,
    ivaAliquots: [
      { amount: 210, base: 1000, id: 5 },
      { amount: 52.5, base: 500, id: 4 },
    ],
    ivaAmount: 262.5,
    netAmount: 1500,
    total: 1762.5,
  });
}
