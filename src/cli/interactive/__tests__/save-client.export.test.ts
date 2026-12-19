import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import type { ExportGateway } from '../../../modules/export/export.gateway';
import { exportAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway, NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { resetEmittedInThisRun } from '../../emitted-vouchers';
import { runExportFlow } from '../export.flow';
import type { InteractiveSession } from '../session';

import {
  ACME_US,
  emittedRecord,
  ISSUER_CUIT,
  removeLocalData,
  savedClient,
  seedClients,
} from './saved-clients.fixture';
import { createScript, type ScriptedAnswer, singleExportItem } from './script';

/*
 * CLIENTES-1 PR 5, criterio 15 en la E (docs/backlog/diseno-clientes-1-5.md §1): después de emitir la E
 * con CAE, con el cliente del exterior escrito ("Usar lo escrito"), el asistente pregunta si lo guarda, antes de
 * ofrecer guardar la actividad; se guardan nombre, domicilio, país, CUIT del país e ID impositivo. Con uno elegido de
 * la lista no pregunta (ya lo fija, con guion estricto, saved-clients.export.test.ts). Sigue el arnés de ese archivo:
 * ARCA falso y la base de clientes de verdad en la carpeta de datos del test.
 */

let script = createScript([]);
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
  getSalesPoints: async () => [],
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
  askText: (message: string, options: { defaultValue?: string; validate?: never } = {}) =>
    script.askTextStep(message, { previousAnswer: options.defaultValue, validate: options.validate }),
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
    public changeValues() {}
    public getConfig() {
      return createSession().runtime.config;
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

/** Desde "¿Qué exportás?" hasta "¿Emitimos?", sin contestarla: servicios en dólares, cobrados en dólares. */
const SERVICES_UNTIL_EMIT: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [
  [/Qué exportás/, 'Servicios'],
  [/Moneda del comprobante/, 'Dólares'],
  [/Cómo te pagan/, 'En dólares'],
  ...singleExportItem('1.500', 'Consultoría de software'),
  [/Forma de pago/, 'Transferencia Internacional'],
  [/Actividad de WSFEX/, '620100'],
  [/Fecha de pago/, ''],
  [/Agregamos algún opcional/, []],
  [/Emitimos la factura de exportación E en testing/, 'Sí, emitir ahora'],
];

/** El cliente del exterior escrito a mano. */
const TYPED_CLIENT: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [
  [/cliente del exterior/, 'Otra Empresa LLC'],
  [/Domicilio/, '1 Main Road'],
  [/País de destino/, '212'],
  [/ID impositivo/, '98-7654321'],
];

const SAVE_QUESTION = /como cliente para la próxima\?/;

describe('la E con el cliente escrito: "¿Lo guardamos como cliente?" (CLIENTES-1 PR 5)', () => {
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

  it('guarda: la E con el cliente escrito emite, y con "No" ofrece guardar la actividad', async () => {
    script = createScript([
      ...TYPED_CLIENT,
      ...SERVICES_UNTIL_EMIT,
      [SAVE_QUESTION, 'No'],
      [/Guardamos la actividad 620100/, 'No'],
    ]);

    await runExportFlow(createSession());

    expect(gateway.authorize).toHaveBeenCalledWith(expect.objectContaining({ Cliente: 'Otra Empresa LLC' }));
  });

  it('criterio 15: pregunta antes de la actividad y guarda nombre, domicilio, país, CUIT del país e ID impositivo', async () => {
    await seedClients(ACME_US);
    script = createScript([
      ...TYPED_CLIENT,
      ...SERVICES_UNTIL_EMIT,
      [/^¿Guardamos a Otra Empresa LLC como cliente para la próxima\?/, 'Sí, guardarlo'],
      [/alias/i, 'otra-empresa-llc'],
      [/Guardamos la actividad 620100/, 'No'],
    ]);

    await runExportFlow(createSession());

    const client = await savedClient('otra-empresa-llc');
    const sent = vi.mocked(gateway.authorize).mock.calls[0]?.[0] as unknown as Record<string, unknown>;

    expect(client).toMatchObject({
      domicilio: '1 Main Road',
      idImpositivo: '98-7654321',
      nombre: 'Otra Empresa LLC',
      pais: 212,
    });
    expect(client?.numeroDocumento).toBeUndefined();
    // El CUIT del país que ARCA publica para Estados Unidos va a ARCA y queda en el cliente.
    expect(sent.Cuit_pais_cliente).toBe(55000002126);
    expect(client?.cuitPais).toBe('55000002126');
    expect(printed()).toContain('Guardado: Otra Empresa LLC (otra-empresa-llc)');
    expect((await emittedRecord(CAE))?.clienteId).toBe(client?.id);
    // El de la lista no cambió: se guardó el escrito, no el elegido.
    expect(await savedClient('acme-us')).toMatchObject({ nombre: 'ACME LLC' });
    expect(script.asked.filter((message) => SAVE_QUESTION.test(message))).toHaveLength(1);
  });

  it('decisión A: un receptor del exterior que ya está guardado (mismo país e ID impositivo) no se ofrece', async () => {
    await seedClients({ idImpositivo: '98 7654321', nombre: 'Otra Empresa', pais: 212 });
    script = createScript([...TYPED_CLIENT, ...SERVICES_UNTIL_EMIT, [/Guardamos la actividad 620100/, 'No']]);

    await runExportFlow(createSession());

    expect(script.asked.filter((message) => SAVE_QUESTION.test(message))).toEqual([]);
  });

  it('el ya guardado sin CUIT del país: no se ofrece, se le suma el que fue a ARCA y se avisa, sin crear otro', async () => {
    await seedClients({ alias: 'otra', idImpositivo: '98 7654321', nombre: 'Otra Empresa', pais: 212 });
    const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    script = createScript([...TYPED_CLIENT, ...SERVICES_UNTIL_EMIT, [/Guardamos la actividad 620100/, 'No']]);

    await runExportFlow(createSession());

    expect(script.asked.filter((message) => SAVE_QUESTION.test(message))).toEqual([]);
    expect(await savedClient('otra')).toMatchObject({ cuitPais: '55000002126', nombre: 'Otra Empresa' });
    const notices = stripAnsi(errors.mock.calls.map(([chunk]) => String(chunk)).join(''));

    expect(notices.replace(/[\s│╏]+/g, ' ')).toContain(
      'Ya es tu cliente otra: no se guardó de nuevo; se le sumó el CUIT del país.',
    );
  });
});
