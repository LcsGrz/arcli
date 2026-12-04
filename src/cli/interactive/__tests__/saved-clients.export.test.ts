import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import type { ExportGateway } from '../../../modules/export/export.gateway';
import { exportAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { resetEmittedInThisRun } from '../../emitted-vouchers';
import { runExportFlow } from '../export.flow';
import type { InteractiveSession } from '../session';

import {
  ACME,
  ACME_US,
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
    { code: 212, name: 'ESTADOS UNIDOS' },
  ],
  getDestinationCountryCuits: async () => [{ countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 }],
  getIncoterms: async () => [{ code: 'FOB', name: 'FOB' }],
  getLanguages: async () => [],
  getLastRequestId: async () => 0,
  getLastVoucherNumber: vi.fn(async () => 6),
  getQuotations: async () => [{ code: 'DOL', date: '20261030', rate: 1174.6 }],
  getUnits: async () => [{ id: 7, name: 'unidades' }],
  getVoucher: async () => null,
};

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
  },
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

  // Tests primero (CLIENTES-1 PR 4): pasa a it() al implementarlo.
  it.fails('la pregunta del nombre lista solo los del exterior; elegir uno saltea domicilio, país e ID', async () => {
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

  // Tests primero (CLIENTES-1 PR 4): pasa a it() al implementarlo.
  it.fails('"Usar lo escrito" sigue a mano, sin el cliente', async () => {
    await seedClients(ACME_US);
    script = createScript([
      [/cliente del exterior/, 'Otra Empresa LLC'],
      [/Domicilio/, '1 Main Road'],
      [/País de destino/, '212'],
      [/ID impositivo/, '98-7654321'],
      ...SERVICES_IN_DOLLARS,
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
