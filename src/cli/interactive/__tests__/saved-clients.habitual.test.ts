import type { Command } from 'commander';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { billingDefaultsFromConfig } from '../../../modules/billing/billing.defaults';
import { prepareBillingInput } from '../../../modules/billing/billing.prepare';
import type { BillingCommandInput } from '../../../modules/billing/billing.schemas';
import { BillingService } from '../../../modules/billing/billing.service';
import type { VoucherShortcut } from '../../../modules/billing/billing.types';
import { findClient } from '../../../modules/clients/client-actions';
import type { ClientData } from '../../../modules/clients/client-store';
import { BACK } from '../../../modules/interactive/wizard';
import { systemClock } from '../../../services/time/system-clock';
import { stripAnsi } from '../../../ui';
import { clientStore } from '../../__tests__/clients-seed.fixture';
import { loadBillingCommandPlan } from '../../commands/billing.command.parser';
import { dataDirectory } from '../../data-directory';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import { offerPdf } from '../pdf.flow';
import type { InteractiveSession } from '../session';

import { approvingSession, EDIT, EMIT, NO_EMIT, recordRequests, WHAT_TO_EDIT } from './emission-edit.harness';
import { captured, parseWithProgram } from './equivalent-command.parse';
import { ACME, ISSUER_CUIT, JUAN, removeLocalData, savedClient, seedClients } from './saved-clients.fixture';
import { createScreens, withoutTerminal } from './screens';
import { NOW } from './screens.fixtures';
import type { ScriptedAnswer } from './script';

/*
 * Los valores habituales de un cliente guardado en el asistente de A, B y C (también FCE, recibos y notas por
 * período): llegan precargados como los usa `--cliente`, se cambian antes de emitir sin tocar lo guardado, la alícuota
 * de una C no se usa y se avisa, y el comando equivalente, pegado con la misma agenda, arma la misma solicitud a ARCA.
 * El flujo real con un guion estricto y la base de clientes de verdad en la carpeta de datos del test.
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);

/** Lo que recibió `buildEquivalentCommand` en cada vista previa: la entrada del asistente y el comando que mostró. */
const shown: Array<{ readonly input: BillingCommandInput; readonly line: string }> = [];

vi.mock('../../version', () => ({ CLI_VERSION: '2.7.0' }));

vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../../../modules/interactive/equivalent-command', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../modules/interactive/equivalent-command')>();

  return {
    ...actual,
    buildEquivalentCommand: (...args: Parameters<typeof actual.buildEquivalentCommand>) => {
      const line = actual.buildEquivalentCommand(...args);

      shown.push({ input: args[0], line });

      return line;
    },
  };
});

vi.mock('../../commands/billing.command.shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../commands/billing.command.shared')>()),
  executeBillingCommand: async (command: Command, shortcut: VoucherShortcut) => {
    captured.push({ command, shortcut });
  },
}));

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  askText: async () => '',
  askTextStep: (...args: Parameters<typeof screens.prompts.askTextStep>) => screens.prompts.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof screens.prompts.chooseFromFilterList>) =>
    screens.prompts.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof screens.prompts.chooseManyStep>) =>
    screens.prompts.chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof screens.prompts.chooseOrTypeStep>) =>
    screens.prompts.chooseOrTypeStep(...args),
  chooseOne: (...args: Parameters<typeof screens.prompts.chooseOne>) => screens.prompts.chooseOne(...args),
  chooseStep: (...args: Parameters<typeof screens.prompts.chooseStep>) => screens.prompts.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof screens.prompts.chooseStepWhileLoading>) =>
    screens.prompts.chooseStepWhileLoading(...args),
  confirm: (...args: Parameters<typeof screens.prompts.confirm>) => screens.prompts.confirm(...args),
  editRowsStep: (...args: Parameters<typeof screens.prompts.editRowsStep>) => screens.prompts.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
  isPromptCancellation: () => false,
}));

// El PDF no se genera: se mira con qué descripción y condición de venta arrancan sus preguntas.
vi.mock('../pdf.flow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../pdf.flow')>()),
  offerPdf: vi.fn(async () => undefined),
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public changeValues() {}
  },
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const SAVED_CLIENT = 'Cliente guardado';
const CLIENT_LIST = /^¿A qué cliente\?/;

/** ACME con sus valores habituales de A, B y C: productos, 10,5%, dólares, una descripción y contado. */
const ACME_HABITUAL: ClientData = {
  ...ACME,
  valoresPorDefecto: {
    abc: {
      alicuotaIva: '10.5',
      codigoMoneda: 'DOL',
      concepto: 'productos',
      condicionVenta: 'contado',
      descripcion: 'Mantenimiento mensual',
    },
  },
};

/** Otro responsable inscripto, con otros valores habituales: servicios, 21% y una descripción. */
const LORO: ClientData = {
  alias: 'loro',
  condicionIva: 1,
  nombre: 'Loro Servicios SRL',
  numeroDocumento: '30546689979',
  tipoDocumento: 80,
  valoresPorDefecto: { abc: { alicuotaIva: '21', concepto: 'servicios', descripcion: 'Desarrollo a medida' } },
};

/** Juan, consumidor final con DNI, con una alícuota habitual que en la C no sirve. */
const JUAN_HABITUAL: ClientData = {
  ...JUAN,
  valoresPorDefecto: { abc: { alicuotaIva: '10.5', concepto: 'servicios' } },
};

let errors = '';

async function walk(steps: Steps, run: () => Promise<unknown>) {
  screens = createScreens(steps);

  const requests = await recordRequests(screens, run);

  expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return requests;
}

const invoice = (session: InteractiveSession) => () => runInvoiceFlow(session);

/** Con qué opción arrancó marcada cada pregunta de lista que coincide. */
function markedAt(question: RegExp): unknown[] {
  return screens.script.chooseStep.mock.calls.filter(([message]) => question.test(message)).map((call) => call[2]);
}

/**
 * El comando equivalente que mostró la última vista previa, pegado en la terminal con la misma agenda: la entrada que
 * arma el parser real y la solicitud a ARCA que sale de ella, como `executeBillingCommand`.
 */
async function pasted(session: InteractiveSession) {
  const last = shown.at(-1);

  if (!last) {
    throw new Error('No se mostró ningún comando equivalente.');
  }

  const { command, shortcut } = await parseWithProgram(last.line, 'linux');
  const store = clientStore(dataDirectory(), ISSUER_CUIT);
  const plan = await loadBillingCommandPlan(
    command,
    shortcut as VoucherShortcut,
    billingDefaultsFromConfig(session.runtime.config),
    { find: (ref) => findClient(store, ref), padron: false },
  );
  const input = plan.inputs[0] as BillingCommandInput;
  const service = new BillingService({ clock: systemClock });
  const prepared = await prepareBillingInput(
    service,
    input,
    { billing: session.billingGateway, padron: { getTaxpayer: async () => null } },
    session.runtime,
  );

  return {
    input,
    line: last.line,
    request: service.buildVoucherPayload(prepared.input, session.runtime),
    warnings: prepared.warnings,
  };
}

let restoreTerminal: () => void;

beforeAll(() => {
  restoreTerminal = withoutTerminal();
});

afterAll(() => {
  restoreTerminal();

  if (originalTimeZone === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = originalTimeZone;
  }
});

beforeEach(() => {
  removeLocalData();
  shown.length = 0;
  errors = '';
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    errors += String(chunk);

    return true;
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(offerPdf).mockClear();
});

const acmeInvoiceA: Steps = [
  [/comprobante/, 'Factura A'],
  [/A quién/, SAVED_CLIENT],
  [CLIENT_LIST, 'ACME S.A.'],
  // Arranca en productos, el habitual.
  [/Qué estás facturando/, 'Productos'],
  [/Monto total en USD/, '1.105'],
];

describe('los valores habituales del cliente llegan precargados en la factura', () => {
  it('el concepto marcado, el monto en USD y la alícuota de 10,5%: la solicitud es la de `--cliente`', async () => {
    await seedClients(ACME_HABITUAL);

    const session = approvingSession();
    const requests = await walk([...acmeInvoiceA, [/Agregamos/, []], NO_EMIT], invoice(session));

    expect(markedAt(/Qué estás facturando/)).toEqual(['productos']);
    expect(requests.at(-1)).toMatchObject({
      Concepto: 1,
      DocNro: 30712222227,
      ImpNeto: 1000,
      ImpIVA: 105,
      Iva: [{ BaseImp: 1000, Id: 4, Importe: 105 }],
      MonId: 'DOL',
    });
    // Lo que se puede cambiar en "¿Agregamos algo más?" muestra lo habitual.
    const optionals = screens.script.chooseManyStep.mock.calls.find(([message]) => /Agregamos/.test(message));
    const rows = (optionals?.[1] ?? []).map((choice) => stripAnsi(`${choice.name} — ${choice.description ?? ''}`));

    expect(rows).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Alícuota de IVA — 10,5%/),
        expect.stringMatching(/^Moneda extranjera — dólares, cotización oficial de ARCA/),
      ]),
    );
  });

  it('el comando equivalente, pegado con la misma agenda, arma la misma solicitud (criterio 5)', async () => {
    await seedClients(ACME_HABITUAL);

    const session = approvingSession();
    const requests = await walk([...acmeInvoiceA, [/Agregamos/, []], NO_EMIT], invoice(session));
    const paste = await pasted(session);

    expect(paste.line).toMatch(/^arcli fa -m 1105 --cp --cliente acme /);
    // Solo lo cambiado a mano: la moneda y la alícuota habituales las pone `--cliente`.
    expect(paste.line).not.toMatch(/--moneda|--alicuota/);
    expect(paste.request).toEqual(requests.at(-1));
    expect(paste.input.savedClient?.id).toBe((await savedClient('acme'))?.id);
  });

  it('la descripción y la condición de venta habituales arrancan en las preguntas del PDF', async () => {
    await seedClients(ACME_HABITUAL);
    await walk([...acmeInvoiceA, [/Agregamos/, []], EMIT], invoice(approvingSession()));

    expect(vi.mocked(offerPdf).mock.calls[0]?.[1]).toMatchObject({
      pdfDescription: 'Mantenimiento mensual',
      saleCondition: 'contado',
    });
  });

  it('cambiar la moneda y la alícuota antes de emitir: va lo cambiado, el comando lo dice y lo guardado no cambia (criterio 3)', async () => {
    await seedClients(ACME_HABITUAL);

    const session = approvingSession();
    const before = await savedClient('acme');
    const requests = await walk(
      [
        ...acmeInvoiceA,
        [/Agregamos/, ['Alícuota de IVA', 'Moneda extranjera']],
        [/Alícuota/, '21%'],
        [/Moneda del comprobante/, 'Pesos'],
        // Otra moneda: el monto se vuelve a escribir, en pesos.
        [/Monto total/, '1.210'],
        EMIT,
      ],
      invoice(session),
    );
    const paste = await pasted(session);

    expect(requests.at(-1)).toMatchObject({ ImpIVA: 210, Iva: [{ Id: 5 }], MonId: 'PES' });
    expect(paste.line).toMatch(/ --moneda ARS /);
    expect(paste.line).toMatch(/ --alicuota 21 /);
    expect(paste.request).toEqual(requests.at(-1));
    // Lo guardado sigue igual (salvo el último uso).
    expect((await savedClient('acme'))?.valoresPorDefecto).toEqual(before?.valoresPorDefecto);
  });

  it('"No, editar datos" con otro receptor a mano: los habituales se van con el cliente', async () => {
    await seedClients(ACME_HABITUAL);

    const session = approvingSession({ conceptoPorDefecto: 'servicios' });
    const requests = await walk(
      [
        ...acmeInvoiceA,
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Receptor']],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '20-20179706-4'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        // El concepto vuelve a preguntarse, con el de la config.
        [/Qué estás facturando/, 'Servicios'],
        // Sin el cliente, pesos: el monto se vuelve a escribir.
        [/Monto total/, '1.210'],
        NO_EMIT,
      ],
      invoice(session),
    );

    expect(markedAt(/Qué estás facturando/)).toEqual(['productos', 'servicios']);
    expect(requests.at(-1)).toMatchObject({ Concepto: 2, DocNro: 20201797064, ImpIVA: 210, MonId: 'PES' });
    expect(shown.at(-1)?.line).not.toContain('--cliente');
    expect((await pasted(session)).request).toEqual(requests.at(-1));
  });
});

describe('otro cliente vuelve a precargar con los suyos (revisión de #386)', () => {
  it('"Volver" hasta el receptor y otro cliente: el concepto y los opcionales son los del nuevo', async () => {
    await seedClients(ACME_HABITUAL, LORO);

    const session = approvingSession();
    const requests = await walk(
      [
        ...acmeInvoiceA.slice(0, -1),
        [/Monto total en USD/, BACK],
        [/Qué estás facturando/, BACK],
        // La condición del cliente se cargó sin preguntar; volviendo, se pregunta con ella marcada.
        [/Condición frente al IVA/, BACK],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'Loro Servicios SRL'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      invoice(session),
    );

    expect(markedAt(/Qué estás facturando/).at(-1)).toBe('servicios');
    expect(requests.at(-1)).toMatchObject({ Concepto: 2, DocNro: 30546689979, Iva: [{ Id: 5 }], MonId: 'PES' });
    expect((await pasted(session)).request).toEqual(requests.at(-1));
  });

  it('"No, editar datos" con otro cliente: la descripción y la condición de venta son las del nuevo', async () => {
    await seedClients(ACME_HABITUAL, LORO);
    await walk(
      [
        ...acmeInvoiceA,
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Receptor']],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'Loro Servicios SRL'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        EMIT,
      ],
      invoice(approvingSession()),
    );

    expect(vi.mocked(offerPdf).mock.calls[0]?.[1]).toMatchObject({ pdfDescription: 'Desarrollo a medida' });
    expect(vi.mocked(offerPdf).mock.calls[0]?.[1].saleCondition).toBeUndefined();
  });

  it('otro comprobante con el mismo receptor a mano no olvida el concepto respondido', async () => {
    await walk(
      [
        [/comprobante/, 'Factura C'],
        [/A quién/, 'Consumidor final'],
        [/Qué estás facturando/, 'Productos'],
        [/Monto total/, BACK],
        [/Qué estás facturando/, BACK],
        [/A quién/, BACK],
        [/comprobante/, 'Factura B'],
        [/A quién/, 'Consumidor final'],
        [/Qué estás facturando/, ''],
        [/Monto total/, '1.000'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      invoice(approvingSession()),
    );

    expect(markedAt(/Qué estás facturando/).at(-1)).toBe('productos');
  });
});

describe('el cliente elegido por su documento ("Es tu cliente…")', () => {
  it('trae los mismos valores habituales que de la lista, y el comando pegado arma lo mismo', async () => {
    await seedClients(ACME_HABITUAL);

    const session = approvingSession();
    const requests = await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '30-71222222-7'],
        [/^Es tu cliente ACME S\.A\.\s+¿Usamos sus datos\?/, 'Sí, usar sus datos'],
        [/Qué estás facturando/, 'Productos'],
        [/Monto total en USD/, '1.105'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      invoice(session),
    );

    expect(markedAt(/Qué estás facturando/)).toEqual(['productos']);
    expect(requests.at(-1)).toMatchObject({ Iva: [{ Id: 4 }], MonId: 'DOL' });
    expect((await pasted(session)).line).toMatch(/ --cliente acme /);
    expect((await pasted(session)).request).toEqual(requests.at(-1));
  });
});

describe('la descripción y la condición de venta, antes de emitir', () => {
  const PDF_OPTIONAL = 'Descripción y condición de venta del PDF';

  it('están en "¿Agregamos algún opcional?" con las del cliente, y se cambian: vacía es "Según detalle"', async () => {
    await seedClients(ACME_HABITUAL);

    const session = approvingSession();

    await walk(
      [
        ...acmeInvoiceA,
        [/Agregamos/, [PDF_OPTIONAL]],
        [/^Descripción del comprobante/, ''],
        [/^Condición de venta/, 'Sin condición de venta'],
        EMIT,
      ],
      invoice(session),
    );

    const optionals = screens.script.chooseManyStep.mock.calls.find(([message]) => /Agregamos/.test(message));

    expect((optionals?.[1] ?? []).map((choice) => stripAnsi(`${choice.name} — ${choice.description ?? ''}`))).toContain(
      `${PDF_OPTIONAL} — Mantenimiento mensual, Contado`,
    );
    expect(vi.mocked(offerPdf).mock.calls[0]?.[1]).toMatchObject({ pdfDescription: undefined, saleCondition: null });

    const paste = await pasted(session);

    // `--cliente` pondría las del cliente: el comando dice lo que va.
    expect(paste.line).toMatch(/ --descripcion 'Según detalle' --sin-condicion-venta /);
    expect(paste.input).toMatchObject({ pdfDescription: 'Según detalle', saleCondition: null });
  });

  it('un cliente con descripción y sin condición de venta: arranca en la de la config, y Enter la deja', async () => {
    await seedClients(LORO);

    const session = approvingSession({ condicionVenta: 'contado' });

    await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'Loro Servicios SRL'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, [PDF_OPTIONAL]],
        [/^Descripción del comprobante/, 'Desarrollo a medida'],
        [/^Condición de venta/, ''],
        EMIT,
      ],
      invoice(session),
    );

    const condition = screens.script.chooseOrTypeStep.mock.calls.find(([message]) =>
      /^Condición de venta/.test(message),
    );

    expect(condition?.[2]).toMatchObject({ previous: 'contado' });
    expect(vi.mocked(offerPdf).mock.calls[0]?.[1]).toMatchObject({ saleCondition: 'contado' });
  });

  it('sin un cliente con descripción o condición de venta, ese opcional no está', async () => {
    await seedClients(JUAN_HABITUAL);
    await walk(
      [
        [/comprobante/, 'Factura C'],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'Juan Pérez'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.000'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      invoice(approvingSession()),
    );

    const optionals = screens.script.chooseManyStep.mock.calls.find(([message]) => /Agregamos/.test(message));

    expect((optionals?.[1] ?? []).map((choice) => stripAnsi(choice.name))).not.toContain(PDF_OPTIONAL);
  });
});

describe('otro cliente en el recibo y en la nota por período (revisión de #386)', () => {
  it('recibo A: "No, editar datos" con otro cliente vuelve a preguntar el concepto, con el del nuevo', async () => {
    await seedClients(ACME_HABITUAL, LORO);

    const session = approvingSession();
    const requests = await walk(
      [
        [/recibo querés/, 'Recibo A'],
        [/A quién le hacés el recibo/, SAVED_CLIENT],
        [CLIENT_LIST, 'ACME S.A.'],
        [/Qué estás cobrando/, 'Productos'],
        [/Monto total en USD/, '1.105'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Receptor']],
        [/A quién le hacés el recibo/, SAVED_CLIENT],
        [CLIENT_LIST, 'Loro Servicios SRL'],
        [/Qué estás cobrando/, 'Servicios'],
        // Otra moneda (la de la config): el monto se vuelve a escribir.
        [/Monto total/, '1.210'],
        NO_EMIT,
      ],
      () => runInvoiceFlow(session, true),
    );

    expect(markedAt(/Qué estás cobrando/)).toEqual(['productos', 'servicios']);
    expect(requests.at(-1)).toMatchObject({ Concepto: 2, Iva: [{ Id: 5 }], MonId: 'PES' });
    expect((await pasted(session)).request).toEqual(requests.at(-1));
  });

  it('nota por período: "Volver" hasta el receptor y otro cliente marca su concepto y su alícuota', async () => {
    await seedClients(ACME_HABITUAL, LORO);

    const session = approvingSession();
    const requests = await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura A'],
        [/A qué la asociamos/, 'A un período'],
        [/Período desde/, '01/10/2026'],
        [/Período hasta/, '31/10/2026'],
        [/A quién va la nota/, SAVED_CLIENT],
        [CLIENT_LIST, 'ACME S.A.'],
        [/Qué concepto ajusta la nota/, 'Productos'],
        [/Monto de la nota de crédito en USD/, '1.105'],
        [/Alícuota de IVA/, BACK],
        // La condición del cliente se cargó sin preguntar; volviendo, se pregunta con ella marcada.
        [/Condición frente al IVA/, BACK],
        [/Monto de la nota de crédito en USD/, BACK],
        [/Qué concepto ajusta la nota/, BACK],
        [/A quién va la nota/, SAVED_CLIENT],
        [CLIENT_LIST, 'Loro Servicios SRL'],
        [/Qué concepto ajusta la nota/, 'Servicios'],
        // El monto escrito antes, en dólares: arranca con él y, como la moneda cambió, se vuelve a pedir en pesos.
        [/Monto de la nota de crédito en USD/, '1.105'],
        [/Alícuota de IVA/, '21%'],
        [/Agregamos/, []],
        [/^Monto de la nota de crédito:/, '1.210'],
        NO_EMIT,
      ],
      () => runNoteFlow(session, 'credito'),
    );

    // El del medio es al volver (lo respondido); al final, el del nuevo cliente.
    expect(markedAt(/Qué concepto ajusta la nota/)).toEqual(['productos', 'productos', 'servicios']);
    expect(markedAt(/Alícuota de IVA/)).toEqual(['10.5', '21']);
    expect(requests.at(-1)).toMatchObject({ Concepto: 2, Iva: [{ Id: 5 }], MonId: 'PES' });
    expect((await pasted(session)).request).toEqual(requests.at(-1));
  });
});

describe('lo habitual que no sirve para el comprobante (criterio 4)', () => {
  it('en la factura C la alícuota habitual no se usa y la vista previa lo avisa, como el comando', async () => {
    await seedClients(JUAN_HABITUAL);

    const session = approvingSession();
    const requests = await walk(
      [
        [/comprobante/, 'Factura C'],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'Juan Pérez'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.000'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      invoice(session),
    );
    const warning = 'La alícuota habitual del cliente "juan" no se usa: la factura C no discrimina IVA.';
    const paste = await pasted(session);

    expect(requests.at(-1)).toMatchObject({ ImpIVA: 0, ImpNeto: 1000 });
    expect(requests.at(-1)).not.toHaveProperty('Iva');
    expect(stripAnsi(screens.transcript() + errors).replace(/\s+/g, ' ')).toContain(warning);
    expect(paste.warnings).toContain(warning);
    expect(paste.request).toEqual(requests.at(-1));
  });
});

describe('la misma precarga en el recibo, la FCE y la nota por período', () => {
  it('recibo A: el concepto marcado y la alícuota habitual', async () => {
    await seedClients(ACME_HABITUAL);

    const session = approvingSession();
    const requests = await walk(
      [
        [/recibo querés/, 'Recibo A'],
        [/A quién le hacés el recibo/, SAVED_CLIENT],
        [CLIENT_LIST, 'ACME S.A.'],
        [/Qué estás cobrando/, 'Productos'],
        [/Monto total en USD/, '1.105'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      () => runInvoiceFlow(session, true),
    );

    expect(markedAt(/Qué estás cobrando/)).toEqual(['productos']);
    expect(requests.at(-1)).toMatchObject({ Iva: [{ Id: 4 }], MonId: 'DOL' });
    expect((await pasted(session)).request).toEqual(requests.at(-1));
  });

  it('FCE A: el concepto marcado y la alícuota habitual', async () => {
    await seedClients(ACME_HABITUAL);

    const session = approvingSession({ cbu: '0170099220000067797370' });
    const requests = await walk(
      [
        [/comprobante/, 'Factura de crédito electrónica A'],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'ACME S.A.'],
        [/Qué estás facturando/, 'Productos'],
        [/Monto total en USD/, '1.105'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      invoice(session),
    );

    expect(markedAt(/Qué estás facturando/)).toEqual(['productos']);
    expect(requests.at(-1)).toMatchObject({ Iva: [{ Id: 4 }], MonId: 'DOL' });
    expect((await pasted(session)).request).toEqual(requests.at(-1));
  });

  it('nota de crédito por período: el concepto y la alícuota marcados', async () => {
    await seedClients(ACME_HABITUAL);

    const session = approvingSession();
    const requests = await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura A'],
        [/A qué la asociamos/, 'A un período'],
        [/Período desde/, '01/10/2026'],
        [/Período hasta/, '31/10/2026'],
        [/A quién va la nota/, SAVED_CLIENT],
        [CLIENT_LIST, 'ACME S.A.'],
        [/Qué concepto ajusta la nota/, 'Productos'],
        [/Monto de la nota de crédito en USD/, '1.105'],
        [/Alícuota de IVA/, '10,5%'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      () => runNoteFlow(session, 'credito'),
    );

    expect(markedAt(/Qué concepto ajusta la nota/)).toEqual(['productos']);
    expect(markedAt(/Alícuota de IVA/)).toEqual(['10.5']);
    expect(requests.at(-1)).toMatchObject({ Iva: [{ Id: 4 }], MonId: 'DOL' });
    expect((await pasted(session)).request).toEqual(requests.at(-1));
  });
});

describe('"Emitir una factura a este cliente" del menú Clientes', () => {
  it('arranca con sus valores habituales', async () => {
    const [stored] = await seedClients(ACME_HABITUAL);

    const session = approvingSession();
    const requests = await walk(
      [
        [/comprobante/, 'Factura A'],
        [/Qué estás facturando/, 'Productos'],
        [/Monto total en USD/, '1.105'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      () => runInvoiceFlow(session, false, undefined, stored),
    );

    expect(markedAt(/Qué estás facturando/)).toEqual(['productos']);
    expect(requests.at(-1)).toMatchObject({ Iva: [{ Id: 4 }], MonId: 'DOL' });
    expect((await pasted(session)).request).toEqual(requests.at(-1));
  });
});
