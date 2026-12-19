import type { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findClient } from '../../../modules/clients/client-actions';
import type { ClientData } from '../../../modules/clients/client-store';
import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import type { ExportGateway } from '../../../modules/export/export.gateway';
import { EXPORT_VOUCHER_KIND, type ExportVoucherKind } from '../../../modules/export/export.kinds';
import { ExportService } from '../../../modules/export/export.service';
import type { ExportVoucherPayload, ResolvedExportVoucher } from '../../../modules/export/export.types';
import { BACK } from '../../../modules/interactive/wizard';
import { exportAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway, NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import { clientStore } from '../../__tests__/clients-seed.fixture';
import type { CliArcaRuntime } from '../../arca-runtime';
import { loadExportCommandPlan } from '../../commands/export.command.parser';
import { dataDirectory } from '../../data-directory';
import { resetEmittedInThisRun } from '../../emitted-vouchers';
import { runClientsMenu } from '../clients.flow';
import { runExportFlow } from '../export.flow';
import type { InteractiveSession } from '../session';

import { captured, parseWithProgram } from './equivalent-command.parse';
import { ACME_US, ISSUER_CUIT, removeLocalData, savedClient, seedClients } from './saved-clients.fixture';
import { createScript, KEEP, KEEP_EXPORT_ITEMS, type ScriptedAnswer, singleExportItem } from './script';

/*
 * Los valores habituales de la E de un cliente del exterior guardado: la moneda, el tipo, el incoterm y la forma de
 * pago arrancan marcados en sus preguntas y el idioma va a los opcionales, como los usa `--cliente`. Se cambian antes
 * de emitir sin tocar lo guardado, y el comando equivalente, pegado con la misma agenda, arma la misma solicitud.
 */

const NOW = new Date('2026-10-30T15:00:00Z');
const CAE = '76123456789012';
let script = createScript([]);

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
  getCurrencies: async () => [
    { code: 'DOL', name: 'Dólar Estadounidense' },
    { code: '060', name: 'Euro' },
  ],
  getDestinationCountries: async () => [
    { code: 200, name: 'ARGENTINA' },
    { code: 212, name: 'ESTADOS UNIDOS' },
  ],
  getDestinationCountryCuits: async () => [{ countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 }],
  getIncoterms: async () => [
    { code: 'CIF', name: 'CIF' },
    { code: 'FOB', name: 'FOB' },
  ],
  getLanguages: async () => [
    { id: 1, name: 'Español' },
    { id: 2, name: 'Inglés' },
  ],
  getLastRequestId: async () => 0,
  getLastVoucherNumber: vi.fn(async () => 6),
  getQuotations: async () => [
    { code: 'DOL', date: '20261030', rate: 1174.6 },
    { code: '060', date: '20261030', rate: 1280.25 },
  ],
  getSalesPoints: async () => [],
  getUnits: async () => [{ id: 7, name: 'unidades' }],
  getVoucher: async () => null,
};

vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../../commands/export.command', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../commands/export.command')>()),
  executeExportCommand: async (command: Command, options: { voucherKind?: ExportVoucherKind } = {}) => {
    captured.push({ command, exportKind: options.voucherKind ?? EXPORT_VOUCHER_KIND });
  },
}));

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
    public changeValues() {}
    public getConfig() {
      return createSession().runtime.config;
    }
  },
}));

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

/** ACME LLC con sus valores habituales de la E: bienes en euros, en inglés, FOB y carta de crédito. */
const ACME_US_HABITUAL: ClientData = {
  ...ACME_US,
  valoresPorDefecto: {
    e: { codigoMoneda: 'EUR', formaPago: 'Carta de crédito', idioma: 2, incoterm: 'FOB', tipoExpo: 1 },
  },
};

/** ACME LLC con servicios e incoterm FOB: el incoterm va aunque no se pregunte (como `--cliente`). */
const ACME_US_SERVICES: ClientData = {
  ...ACME_US,
  valoresPorDefecto: { e: { incoterm: 'FOB', tipoExpo: 2 } },
};

/** Otro cliente del exterior, sin valores habituales. */
const GLOBEX: ClientData = {
  alias: 'globex',
  domicilio: '9 Elm St, Springfield',
  idImpositivo: '98-7654321',
  nombre: 'Globex Corp.',
  pais: 212,
};

/** Servicios en dólares con su forma de pago, y otro en euros con otra: para cambiar de uno a otro. */
const DOLLAR_CLIENT: ClientData = {
  ...ACME_US,
  valoresPorDefecto: { e: { codigoMoneda: 'DOL', formaPago: 'Carta de crédito', tipoExpo: 2 } },
};
const EURO_CLIENT: ClientData = {
  ...GLOBEX,
  valoresPorDefecto: { e: { codigoMoneda: 'EUR', formaPago: 'Cobranza documentaria', tipoExpo: 2 } },
};
/** "Otros" (tipo 4) con incoterm FOB, y otro igual con CIF: entre ellos solo cambia el incoterm, que no se pregunta. */
const FOB_OTHERS: ClientData = { ...ACME_US, valoresPorDefecto: { e: { incoterm: 'FOB', tipoExpo: 4 } } };
const CIF_OTHERS: ClientData = { ...GLOBEX, valoresPorDefecto: { e: { incoterm: 'CIF', tipoExpo: 4 } } };

/** Dos ítems en la moneda del comprobante. */
const TWO_ITEMS: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [
  [/^Descripción del ítem 1:/, 'Consultoría'],
  [/^Cantidad:/, KEEP],
  [/^Unidad:/, 'unidades'],
  [/^(?:Importe|Precio unitario)/, '1.000'],
  [/^Descripción del ítem 2 \(Enter para terminar\):/, 'Soporte'],
  [/^Cantidad:/, '1'],
  [/^Unidad:/, 'unidades'],
  [/^(?:Importe|Precio unitario)/, '500'],
  [/^Descripción del ítem 3 \(Enter para terminar\):/, ''],
  [/^Importe total/, 'Confirmar'],
];

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const EMIT: Steps = [
  [/Emitimos la factura de exportación E en testing/, 'Sí, emitir ahora'],
  [/Guardamos la actividad 620100/, 'No'],
];

/** Bienes en euros cobrados en euros, FOB y carta de crédito: lo habitual de ACME LLC, sin cambiar nada. */
const HABITUAL_GOODS: Steps = [
  [/cliente del exterior/, 'ACME LLC'],
  [/Qué exportás/, 'Bienes'],
  [/Moneda del comprobante/, 'EUR'],
  [/Cómo te pagan/, 'En euros'],
  ...singleExportItem('1.500', 'Repuestos'),
  [/^Incoterm/, 'FOB'],
  [/Permisos de embarque/, ''],
  [/Forma de pago/, 'Carta de crédito'],
  [/Actividad de WSFEX/, '620100'],
  [/Agregamos algún opcional/, []],
];

function printed(): string {
  return stripAnsi(
    vi
      .mocked(process.stdout.write)
      .mock.calls.map(([chunk]) => String(chunk))
      .join(''),
  );
}

/** Con qué arrancó marcada o escrita cada pregunta que coincide. */
const markedAt = (question: RegExp) =>
  script.chooseStep.mock.calls.filter(([message]) => question.test(message)).map((call) => call[2]);
const typedAt = (question: RegExp) =>
  script.chooseOrTypeStep.mock.calls
    .filter(([message]) => question.test(message))
    .map((call) => (call[2] as { previous?: unknown }).previous);

/** El último comando equivalente que se mostró. */
const lastCommand = () =>
  printed()
    .split('\n')
    .flatMap((line) => {
      const start = line.indexOf('arcli fe ');

      return start < 0 ? [] : [line.slice(start).trimEnd()];
    })
    .at(-1) ?? '';

/** Corre el flujo y devuelve cada solicitud a `FEXAuthorize` que resolvió una vista previa, en orden. */
async function recordPayloads(run: () => Promise<unknown>): Promise<readonly ExportVoucherPayload[]> {
  const resolve = vi.spyOn(ExportService.prototype, 'resolve');

  await run();

  return resolve.mock.settledResults.flatMap((result) =>
    result.type === 'fulfilled' ? [(result.value as ResolvedExportVoucher).payload] : [],
  );
}

/** El comando equivalente, pegado con la misma agenda: la solicitud que arma el parser real con `ExportService`. */
async function pastedPayload(line: string): Promise<ExportVoucherPayload> {
  const { command, exportKind } = await parseWithProgram(line, 'linux');
  const store = clientStore(dataDirectory(), ISSUER_CUIT);
  const plan = await loadExportCommandPlan(command, { voucherKind: exportKind }, (ref) => findClient(store, ref));
  const resolved = await new ExportService({ clock: { now: () => NOW } }).resolve(
    plan.input,
    gateway,
    createSession().runtime,
  );

  return resolved.payload;
}

describe('la E con los valores habituales del cliente del exterior', () => {
  beforeEach(() => {
    removeLocalData();
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.mocked(gateway.authorize).mockClear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    resetEmittedInThisRun();
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  it('el tipo, la moneda, el incoterm y la forma de pago arrancan marcados, y el idioma va: lo de `--cliente`', async () => {
    await seedClients(ACME_US_HABITUAL);
    script = createScript([...HABITUAL_GOODS, ...EMIT]);

    const payloads = await recordPayloads(() => runExportFlow(createSession()));

    expect(markedAt(/Qué exportás/)).toEqual([1]);
    expect(markedAt(/Moneda del comprobante/)).toEqual(['060']);
    expect(markedAt(/^Incoterm/)).toEqual(['FOB']);
    expect(typedAt(/Forma de pago/)).toEqual(['Carta de crédito']);
    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        Forma_pago: 'Carta de crédito',
        Idioma_cbte: 2,
        Incoterms: 'FOB',
        Moneda_Id: '060',
        Tipo_expo: 1,
      }),
    );
    expect(lastCommand()).toMatch(/^arcli fe -m 1500 --cliente acme-us /);
    // Solo lo cambiado a mano: lo habitual lo pone `--cliente`.
    expect(lastCommand()).not.toMatch(/--tipo-expo|--moneda|--idioma|--incoterm |--forma-pago/);
    // Criterio 5: pegado con la misma agenda, la misma solicitud.
    expect(await pastedPayload(lastCommand())).toEqual(payloads.at(-1));
  });

  it('cambiar el tipo, el idioma y la forma de pago antes de emitir: va lo cambiado y lo guardado no cambia', async () => {
    await seedClients(ACME_US_HABITUAL);

    const before = await savedClient('acme-us');

    script = createScript([
      [/cliente del exterior/, 'ACME LLC'],
      [/Qué exportás/, 'Servicios'],
      [/Moneda del comprobante/, 'Dólares'],
      [/Cómo te pagan/, 'En dólares'],
      ...singleExportItem('1.500', 'Consultoría'),
      [/Forma de pago/, 'Transferencia Internacional'],
      [/Actividad de WSFEX/, '620100'],
      [/Fecha de pago/, ''],
      [/Agregamos algún opcional/, ['Idioma']],
      [/Idioma/, 'Español'],
      ...EMIT,
    ]);

    const payloads = await recordPayloads(() => runExportFlow(createSession()));
    const line = lastCommand();

    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        Forma_pago: 'Transferencia Internacional',
        Idioma_cbte: 1,
        Moneda_Id: 'DOL',
        Tipo_expo: 2,
      }),
    );
    // Sigue siendo el cliente: el incoterm habitual va también en servicios, como con `--cliente`.
    expect(line).toMatch(/--cliente acme-us /);
    expect(line).toMatch(/ --tipo-expo 2 /);
    expect(line).toMatch(/ --idioma 1 /);
    expect(line).toMatch(/ --moneda DOL /);
    expect(await pastedPayload(line)).toEqual(payloads.at(-1));
    expect((await savedClient('acme-us'))?.valoresPorDefecto).toEqual(before?.valoresPorDefecto);
  });

  it('"No, editar datos" con otro cliente: el incoterm y el tipo del anterior no quedan (revisión de #386)', async () => {
    await seedClients(ACME_US_SERVICES, GLOBEX);
    script = createScript([
      [/cliente del exterior/, 'ACME LLC'],
      [/Qué exportás/, 'Servicios'],
      [/Moneda del comprobante/, 'Dólares'],
      [/Cómo te pagan/, 'En dólares'],
      ...singleExportItem('1.500', 'Consultoría'),
      [/Forma de pago/, 'Transferencia Internacional'],
      [/Actividad de WSFEX/, '620100'],
      [/Fecha de pago/, ''],
      [/Agregamos algún opcional/, []],
      [/Emitimos la factura de exportación E en testing/, 'No, editar datos'],
      [/^¿Qué datos cambiamos\?/, ['Cliente']],
      [/cliente del exterior/, 'Globex Corp.'],
      // Otro tipo e incoterm habituales: "¿Qué exportás?" se vuelve a preguntar (y cómo te pagan, que depende de él).
      // La moneda y la forma de pago, que no cambian, y los ítems quedan.
      [/Qué exportás/, 'Servicios'],
      [/Cómo te pagan/, 'En dólares'],
      ...EMIT,
    ]);

    const payloads = await recordPayloads(() => runExportFlow(createSession()));

    expect(payloads[0]).toMatchObject({ Cliente: 'ACME LLC', Incoterms: 'FOB' });
    expect(gateway.authorize).toHaveBeenCalledWith(expect.objectContaining({ Cliente: 'Globex Corp.', Incoterms: '' }));
    expect(lastCommand()).toMatch(/--cliente globex /);
    expect(lastCommand()).not.toContain('--incoterm');
    expect(await pastedPayload(lastCommand())).toEqual(payloads.at(-1));
  });

  it('otro cliente con otra moneda y otra forma de pago: se vuelven a preguntar con las suyas y los ítems quedan', async () => {
    await seedClients(DOLLAR_CLIENT, EURO_CLIENT);
    script = createScript([
      [/cliente del exterior/, 'ACME LLC'],
      [/Qué exportás/, 'Servicios'],
      [/Moneda del comprobante/, 'Dólares'],
      [/Cómo te pagan/, 'En dólares'],
      ...TWO_ITEMS,
      [/Forma de pago/, 'Carta de crédito'],
      [/Actividad de WSFEX/, '620100'],
      [/Fecha de pago/, ''],
      [/Agregamos algún opcional/, []],
      [/Emitimos la factura de exportación E en testing/, 'No, editar datos'],
      [/^¿Qué datos cambiamos\?/, ['Cliente']],
      [/cliente del exterior/, 'Globex Corp.'],
      [/Moneda del comprobante/, 'EUR'],
      [/Cómo te pagan/, 'En euros'],
      // Los ítems arrancan con los de antes, como con otra moneda elegida a mano: se revisan los importes.
      ...KEEP_EXPORT_ITEMS,
      [/Forma de pago/, 'Cobranza documentaria'],
      ...EMIT,
    ]);

    const payloads = await recordPayloads(() => runExportFlow(createSession()));

    expect(markedAt(/Moneda del comprobante/)).toEqual(['DOL', '060']);
    expect(typedAt(/Forma de pago/)).toEqual(['Carta de crédito', 'Cobranza documentaria']);
    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        Cliente: 'Globex Corp.',
        Forma_pago: 'Cobranza documentaria',
        Items: {
          Item: [expect.objectContaining({ Pro_ds: 'Consultoría' }), expect.objectContaining({ Pro_ds: 'Soporte' })],
        },
        Moneda_Id: '060',
      }),
    );
    expect(await pastedPayload(lastCommand())).toEqual(payloads.at(-1));
  });

  it('otro cliente que solo cambia el incoterm (fuera de bienes): no se vuelve a preguntar nada y la cotización escrita queda', async () => {
    await seedClients(FOB_OTHERS, CIF_OTHERS);
    script = createScript([
      [/cliente del exterior/, 'ACME LLC'],
      [/Qué exportás/, 'Otros'],
      [/Moneda del comprobante/, 'Dólares'],
      [/Cómo te pagan/, 'En pesos'],
      [/^Cotización de USD/, '1.300'],
      ...singleExportItem('1.500', 'Consultoría'),
      [/Forma de pago/, 'Transferencia Internacional'],
      [/Actividad de WSFEX/, '620100'],
      [/Fecha de pago/, ''],
      [/Agregamos algún opcional/, []],
      [/Emitimos la factura de exportación E en testing/, 'No, editar datos'],
      [/^¿Qué datos cambiamos\?/, ['Cliente']],
      [/cliente del exterior/, 'Globex Corp.'],
      ...EMIT,
    ]);

    const payloads = await recordPayloads(() => runExportFlow(createSession()));

    expect(payloads[0]).toMatchObject({ Incoterms: 'FOB', Moneda_ctz: 1300 });
    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ Cliente: 'Globex Corp.', Incoterms: 'CIF', Moneda_ctz: 1300 }),
    );
    expect(await pastedPayload(lastCommand())).toEqual(payloads.at(-1));
  });

  it('"Volver" hasta el cliente y otro: lo que precargaba el anterior se vuelve a preguntar con lo del nuevo', async () => {
    await seedClients(DOLLAR_CLIENT, EURO_CLIENT);
    script = createScript([
      [/cliente del exterior/, 'ACME LLC'],
      [/Qué exportás/, 'Servicios'],
      [/Moneda del comprobante/, 'Dólares'],
      [/Cómo te pagan/, BACK],
      [/Moneda del comprobante/, BACK],
      [/Qué exportás/, BACK],
      // Lo que cargó el cliente sin preguntar se pregunta al volver, con lo suyo escrito.
      [/^ID impositivo/, BACK],
      [/^País de destino/, BACK],
      [/^Domicilio/, BACK],
      [/cliente del exterior/, 'Globex Corp.'],
      [/Qué exportás/, 'Servicios'],
      [/Moneda del comprobante/, 'EUR'],
      [/Cómo te pagan/, 'En euros'],
      ...singleExportItem('1.500', 'Consultoría'),
      [/Forma de pago/, 'Cobranza documentaria'],
      [/Actividad de WSFEX/, '620100'],
      [/Fecha de pago/, ''],
      [/Agregamos algún opcional/, []],
      ...EMIT,
    ]);

    const payloads = await recordPayloads(() => runExportFlow(createSession()));

    // Al volver, la elegida (DOL); con el otro cliente, la suya.
    expect(markedAt(/Moneda del comprobante/)).toEqual(['DOL', 'DOL', '060']);
    expect(typedAt(/Forma de pago/)).toEqual(['Cobranza documentaria']);
    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ Cliente: 'Globex Corp.', Forma_pago: 'Cobranza documentaria', Moneda_Id: '060' }),
    );
    expect(await pastedPayload(lastCommand())).toEqual(payloads.at(-1));
  });

  it('"Emitir una factura a este cliente" del menú Clientes arranca con lo mismo', async () => {
    await seedClients(ACME_US_HABITUAL);
    script = createScript([
      [/con tus clientes\?/, 'Buscar'],
      [/^¿Qué cliente\?/, 'ACME LLC'],
      [/^¿Qué hacemos con ACME LLC\?/, 'Emitir una factura a este cliente'],
      ...HABITUAL_GOODS.slice(1),
      ...EMIT,
    ]);

    await runClientsMenu({});

    expect(markedAt(/Qué exportás/)).toEqual([1]);
    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ Idioma_cbte: 2, Incoterms: 'FOB', Moneda_Id: '060', Tipo_expo: 1 }),
    );
    expect(lastCommand()).toMatch(/--cliente acme-us /);
  });
});
