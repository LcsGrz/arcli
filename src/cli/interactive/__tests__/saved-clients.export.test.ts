import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import type { ExportGateway } from '../../../modules/export/export.gateway';
import { exportAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway, NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { resetEmittedInThisRun } from '../../emitted-vouchers';
import { runClientsMenu } from '../clients.flow';
import { runExportFlow } from '../export.flow';
import { writeSavedClientUseNotices } from '../saved-clients';
import type { InteractiveSession } from '../session';

import {
  ACME,
  ACME_US,
  ACME_ZZ,
  emittedRecord,
  ISSUER_CUIT,
  removeLocalData,
  savedClient,
  seedClients,
} from './saved-clients.fixture';
import { createScript, type ScriptedAnswer, singleExportItem } from './script';

/*
 * CLIENTES-1 PR 4, tests primero (docs/backlog/diseno-clientes-1-4.md §2, "La E"): la pregunta del nombre del cliente
 * del exterior pasa a `chooseOrTypeStep` con los clientes del exterior guardados. Elegir uno saltea domicilio, país,
 * CUIT del país e ID impositivo; "Usar lo escrito" sigue a mano. El comando equivalente usa `--cliente` (P1 a) y lo
 * emitido queda con el vínculo y el último uso, como con `fe --cliente`. La base de clientes es la de verdad, en la
 * carpeta de datos del test; ARCA es falso.
 *
 * Supuesto: elegir es escribir parte del nombre y Enter (la primera fila que coincide, como el país), así que la
 * pregunta no prefiere lo escrito (`preferTyped`).
 */

let script = createScript([]);
const savedConfig = vi.fn();
const CAE = '76123456789012';

const gateway: ExportGateway = {
  authorize: vi.fn(async () =>
    exportAnswer({
      FEXAuthorizeResult: {
        FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
        FEXEvents: { EventCode: 0, EventMsg: '' },
        FEXResultAuth: {
          Cae: CAE,
          Cbte_nro: 7,
          Cbte_tipo: 19,
          Cuit: Number(ISSUER_CUIT),
          Fch_cbte: '20261030',
          Fch_venc_Cae: '20261109',
          Id: 1,
          Motivos_Obs: '',
          Punto_vta: 4,
          Reproceso: 'N',
          Resultado: 'A',
        },
      },
    }),
  ),
  checkPermit: async () => 'OK',
  getActivities: async () => [{ id: 620100, name: 'SERVICIOS DE CONSULTORES EN INFORMATICA' }],
  getCurrencies: async () => [{ code: 'DOL', name: 'Dólar Estadounidense' }],
  getDestinationCountries: async () => [
    { code: 200, name: 'ARGENTINA' },
    { code: 203, name: 'BRASIL' },
    { code: 212, name: 'ESTADOS UNIDOS' },
  ],
  getDestinationCountryCuits: async () => [{ countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 }],
  getIncoterms: async () => [{ code: 'FOB', name: 'FOB' }],
  getLanguages: async () => [],
  getLastRequestId: async () => 0,
  getLastVoucherNumber: vi.fn(async () => 6),
  getQuotations: async () => [{ code: 'DOL', date: '20261030', rate: 1174.6 }],
  getSalesPoints: async () => [],
  getUnits: async () => [{ id: 7, name: 'unidades' }],
  getVoucher: async () => null,
};

/** Lo que pasa alrededor de la emisión, en orden: el spinner que para y los avisos del cliente guardado. */
const events: string[] = [];

vi.mock('../../spinner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../spinner')>()),
  startSpinner: () => ({ stop: () => events.push('spinner:stop'), text: '' }),
}));

vi.mock('../saved-clients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../saved-clients')>();

  return {
    ...actual,
    writeSavedClientUseNotices: vi.fn((...args: Parameters<typeof actual.writeSavedClientUseNotices>) => {
      events.push(printed().includes(CAE) ? 'avisos:con-resultado' : 'avisos:sin-resultado');
      actual.writeSavedClientUseNotices(...args);
    }),
  };
});

vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof script.chooseFromFilterList>) =>
    script.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
  chooseOne: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(args[0], args[1]),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  confirm: (message: string, yesLabel: string, noLabel = 'Cancelar') =>
    script.chooseStep(message, [
      { name: yesLabel, value: true },
      { name: noLabel, value: false },
    ]),
  editRowsStep: (...args: Parameters<typeof script.editRowsStep>) => script.editRowsStep(...args),
  isPromptCancellation: (error: unknown) => error instanceof Error && error.name === 'ExitPromptError',
}));

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return gateway;
    }
  },
}));

vi.mock('../../commands/export.command.pdf', () => ({
  attachExportPdf: vi.fn(async (result: unknown) => result),
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public changeValues({ set }: { set: ReadonlyArray<readonly [string, string]> }) {
      set.forEach(([key, value]) => savedConfig(key, value));
    }
    public getConfig() {
      return createSession().runtime.config;
    }
  },
}));

// El menú Clientes arma la sesión de ARCA recién al emitir (revisión de #367).
vi.mock('../session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session')>()),
  createInteractiveSession: () => createSession(),
}));

function createSession(): InteractiveSession {
  return {
    arca: {} as never,
    billingGateway: fakeBillingGateway(),
    historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    runtime: {
      config: arcliConfigSchema.parse({ cuit: ISSUER_CUIT, puntoVentaPorDefecto: 4 }),
      cuit: Number(ISSUER_CUIT),
      environment: 'testing',
    } as unknown as CliArcaRuntime,
    salesPoints: NO_SALES_POINTS,
    service: {} as never,
  };
}

function printed(): string {
  return stripAnsi(
    vi
      .mocked(process.stdout.write)
      .mock.calls.map(([chunk]) => String(chunk))
      .join(''),
  );
}

/** Desde "¿Qué exportás?" hasta emitir: servicios en dólares, cobrados en dólares. */
const SERVICES_IN_DOLLARS: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [
  [/Qué exportás/, 'Servicios'],
  [/Moneda del comprobante/, 'Dólares'],
  [/Cómo te pagan/, 'En dólares'],
  ...singleExportItem('1.500', 'Consultoría de software'),
  [/Forma de pago/, 'Transferencia Internacional'],
  [/Actividad de WSFEX/, '620100'],
  [/Fecha de pago/, ''],
  [/Agregamos algún opcional/, []],
  [/Emitimos la factura de exportación E en testing/, 'Sí, emitir ahora'],
  [/Guardamos la actividad 620100/, 'Sí, guardar'],
];

/** Las filas de la pregunta del nombre del cliente del exterior, sin color. */
function nameRows(): string[] {
  const call = script.chooseOrTypeStep.mock.calls.find(([message]) => /cliente del exterior/.test(message));

  return (call?.[1] ?? []).map((row) => stripAnsi(row.label));
}

describe('la E con un cliente del exterior guardado (CLIENTES-1 PR 4)', () => {
  beforeEach(() => {
    removeLocalData();
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.mocked(gateway.authorize).mockClear();
    savedConfig.mockClear();
  });

  afterEach(() => {
    resetEmittedInThisRun();
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  it('la pregunta del nombre lista solo los del exterior; elegir uno saltea domicilio, país e ID', async () => {
    await seedClients(ACME, ACME_US);
    script = createScript([[/cliente del exterior/, 'ACME LLC'], ...SERVICES_IN_DOLLARS]);

    await runExportFlow(createSession());

    const client = await savedClient('acme-us');

    expect(nameRows()).toEqual([expect.stringContaining('ACME LLC')]);
    expect(script.asked.some((message) => /Domicilio|País de destino|ID impositivo/.test(message))).toBe(false);
    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        Cliente: 'ACME LLC',
        Domicilio_cliente: '123 Main St, Miami, FL',
        Dst_cmp: 212,
        Id_impositivo: '12-3456789',
      }),
    );
    // P1 a: el cliente, sin el receptor expandido.
    expect(printed()).toMatch(/arcli fe -m 1500 --cliente acme-us /);
    expect(printed()).not.toMatch(/--receptor-nombre|--receptor-domicilio|--pais-destino|--id-impositivo/);
    expect((await emittedRecord(CAE))?.clienteId).toBe(client?.id);
    expect(client?.lastUsedAt).toBeDefined();
  });

  it('los avisos del cliente guardado salen con el spinner parado y después del resultado, como en A, B y C', async () => {
    await seedClients(ACME_US);
    events.length = 0;
    script = createScript([[/cliente del exterior/, 'ACME LLC'], ...SERVICES_IN_DOLLARS]);

    await runExportFlow(createSession());

    expect(writeSavedClientUseNotices).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['spinner:stop', 'avisos:con-resultado', 'spinner:stop']);
    expect(events).not.toContain('avisos:sin-resultado');
  });

  it('"Usar lo escrito" sigue a mano, sin el cliente', async () => {
    await seedClients(ACME_US);
    script = createScript([
      [/cliente del exterior/, 'Otra Empresa LLC'],
      [/Domicilio/, '1 Main Road'],
      [/País de destino/, '212'],
      [/ID impositivo/, '98-7654321'],
      ...SERVICES_IN_DOLLARS.slice(0, -1),
      // El escrito no es un cliente guardado: se ofrece guardarlo (CLIENTES-1 PR 5).
      [/^¿Guardamos a Otra Empresa LLC como cliente para la próxima\?/, 'No'],
      ...SERVICES_IN_DOLLARS.slice(-1),
    ]);

    await runExportFlow(createSession());

    // La lista estaba, con el guardado.
    expect(nameRows()).toEqual([expect.stringContaining('ACME LLC')]);
    expect(gateway.authorize).toHaveBeenCalledWith(expect.objectContaining({ Cliente: 'Otra Empresa LLC' }));
    expect(printed()).toContain("--receptor-nombre 'Otra Empresa LLC'");
    expect(printed()).not.toContain('--cliente');
    expect(await emittedRecord(CAE)).toBeDefined();
    expect((await emittedRecord(CAE))?.clienteId).toBeUndefined();
    expect((await savedClient('acme-us'))?.lastUsedAt).toBeUndefined();
  });
});

/**
 * Revisión de #367 (6 y 12): cambiar el receptor desde "No, editar datos" no desvincula al cliente del exterior; el
 * equivalente es `--cliente` más lo cambiado, con la regla de PR 3 (otro país descarta el CUIT del país y el ID
 * guardados, y el ID se vuelve a preguntar). Solo vaciar un dato guardado lo desvincula. Un país que no está en la
 * tabla de WSFEX se pregunta, con un aviso, sin perder el vínculo.
 */
describe('la E con un cliente del exterior, revisión de #367', () => {
  const EDIT_EXPORT = [/Emitimos la factura de exportación E en testing/, 'No, editar datos'] as const;
  const WHAT_TO_EDIT = /^¿Qué datos cambiamos\?/;
  const EMIT_AND_SAVE: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [
    [/Emitimos la factura de exportación E en testing/, 'Sí, emitir ahora'],
    [/Guardamos la actividad 620100/, 'Sí, guardar'],
  ];
  /** Hasta "¿Emitimos?", sin emitir: servicios en dólares. */
  const UNTIL_EMIT = SERVICES_IN_DOLLARS.slice(0, -2);
  /** El último comando equivalente que se mostró (el de después de editar). */
  const lastCommand = () =>
    printed()
      .split('\n')
      .filter((line) => line.includes('arcli fe '))
      .at(-1) ?? '';

  beforeEach(() => {
    removeLocalData();
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.mocked(gateway.authorize).mockClear();
  });

  afterEach(() => {
    resetEmittedInThisRun();
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  it('otro domicilio: sigue vinculado y el equivalente suma solo --receptor-domicilio', async () => {
    const [client] = await seedClients(ACME_US);

    script = createScript([
      [/cliente del exterior/, 'ACME LLC'],
      ...UNTIL_EMIT,
      EDIT_EXPORT,
      [WHAT_TO_EDIT, ['Domicilio']],
      [/^Domicilio/, '9 Other St'],
      ...EMIT_AND_SAVE,
    ]);

    await runExportFlow(createSession());

    expect(gateway.authorize).toHaveBeenCalledWith(expect.objectContaining({ Domicilio_cliente: '9 Other St' }));
    expect(lastCommand()).toMatch(/--cliente acme-us --receptor-domicilio '9 Other St' /);
    expect((await emittedRecord(CAE))?.clienteId).toBe(client?.id);
  });

  it('otro país: sigue vinculado, --pais-destino por código y el ID se vuelve a preguntar', async () => {
    const [client] = await seedClients(ACME_US);

    script = createScript([
      [/cliente del exterior/, 'ACME LLC'],
      ...UNTIL_EMIT,
      EDIT_EXPORT,
      [WHAT_TO_EDIT, ['País de destino']],
      [/^País de destino/, '203'],
      [/ARCA no tiene un CUIT publicado para BRASIL/, 'Sin CUIT del país (solo ID impositivo)'],
      [/^ID impositivo del cliente en su país \(sin CUIT del país, ARCA lo pide\)/, 'BR-1'],
      ...EMIT_AND_SAVE,
    ]);

    await runExportFlow(createSession());

    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ Cliente: 'ACME LLC', Dst_cmp: 203, Id_impositivo: 'BR-1' }),
    );
    expect(lastCommand()).toMatch(/--cliente acme-us --pais-destino 203 --id-impositivo BR-1 /);
    expect((await emittedRecord(CAE))?.clienteId).toBe(client?.id);
  });

  it('vaciar un dato guardado (el ID impositivo) lo desvincula: --cliente no lo puede vaciar', async () => {
    await seedClients(ACME_US);

    script = createScript([
      [/cliente del exterior/, 'ACME LLC'],
      ...UNTIL_EMIT,
      EDIT_EXPORT,
      [WHAT_TO_EDIT, ['ID impositivo']],
      [/^ID impositivo/, ''],
      EMIT_AND_SAVE[0]!,
      // Desvinculado, la E no tiene documento con qué reconocerlo: se ofrece guardarlo (CLIENTES-1 PR 5).
      [/^¿Guardamos a ACME LLC como cliente para la próxima\?/, 'No'],
      EMIT_AND_SAVE[1]!,
    ]);

    await runExportFlow(createSession());

    expect(lastCommand()).not.toContain('--cliente');
    expect(lastCommand()).toContain("--receptor-nombre 'ACME LLC'");
    expect((await emittedRecord(CAE))?.clienteId).toBeUndefined();
  });

  it('un país guardado que no está en la tabla de WSFEX se pregunta con un aviso y sigue vinculado', async () => {
    const [client] = await seedClients(ACME_ZZ);

    script = createScript([
      [/cliente del exterior/, 'ACME Lejana'],
      [/^País de destino/, '212'],
      [/^ID impositivo/, ''],
      ...SERVICES_IN_DOLLARS,
    ]);

    await runExportFlow(createSession());

    expect(printed().replace(/\s+/g, ' ')).toContain('(999) no está en la tabla de países de ARCA');
    expect(printed()).toMatch(/--cliente acme-zz --pais-destino 212 /);
    expect((await emittedRecord(CAE))?.clienteId).toBe(client?.id);
  });
});

// Revisión de #367 (9): la E desde la ficha de un cliente del exterior, con el flujo de verdad.
describe('"Emitir una factura a este cliente" con uno del exterior', () => {
  beforeEach(() => {
    removeLocalData();
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.mocked(gateway.authorize).mockClear();
  });

  afterEach(() => {
    resetEmittedInThisRun();
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  it('abre la E con sus datos, sin preguntar el nombre, y emite con el vínculo y --cliente', async () => {
    const [client] = await seedClients(ACME_US);

    script = createScript([
      [/con tus clientes\?/, 'Buscar'],
      [/^¿Qué cliente\?/, 'ACME LLC'],
      [/^¿Qué hacemos con ACME LLC\?/, 'Emitir una factura a este cliente'],
      ...SERVICES_IN_DOLLARS,
    ]);

    await runClientsMenu({});

    expect(script.asked.some((message) => /cliente del exterior|Domicilio|País de destino/.test(message))).toBe(false);
    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ Cliente: 'ACME LLC', Dst_cmp: 212, Id_impositivo: '12-3456789' }),
    );
    expect(printed()).toMatch(/arcli fe -m 1500 --cliente acme-us /);
    expect((await emittedRecord(CAE))?.clienteId).toBe(client?.id);
  });
});
