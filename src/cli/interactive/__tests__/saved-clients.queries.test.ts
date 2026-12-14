import { Separator } from '@inquirer/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import { BACK } from '../../../modules/interactive/wizard';
import type { Taxpayer } from '../../../modules/padron/padron';
import { NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import type { Choice } from '../prompts';
import { runQueriesMenu } from '../queries.flow';
import type { InteractiveSession } from '../session';

import { ISSUER_CUIT, removeLocalData, savedClientByDocument, seedClients } from './saved-clients.fixture';
import { createScript } from './script';

/*
 * CLIENTES-1 PR 4, tests primero (docs/backlog/diseno-clientes-1-4.md §3): Consultas > "Datos de un CUIT" suma
 * "Guardarlo como cliente" junto a "Emitir una factura a este CUIT" si no está guardado y, si está, "Ver el cliente".
 * La base de clientes es la de verdad, en la carpeta de datos del test; el padrón es falso.
 *
 * Supuesto: "Guardarlo como cliente" guarda lo que trajo el padrón y sigue como "Agregar un cliente" después del
 * padrón (alias propuesto, "¿Agregás más datos?"); después vuelve a la misma pregunta, que ya ofrece "Ver el cliente".
 */

let script = createScript([]);

const getTaxpayer = vi.hoisted(() => vi.fn<(cuit: number) => Promise<null | Taxpayer>>());

vi.mock('../../../services/arca/arca-padron.gateway', () => ({
  ArcaPadronGateway: class {
    public getTaxpayer = getTaxpayer;
  },
}));
vi.mock('../invoice.flow', () => ({ runInvoiceFlow: vi.fn() }));

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  askText: (message: string, options?: object) => script.askTextStep(message, options),
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof script.chooseFromFilterList>) =>
    script.chooseFromFilterList(...args),
  chooseOne: <T>(message: string, choices: ReadonlyArray<Choice<T> | Separator>, defaultValue?: T) =>
    script.chooseStep(message, choices, defaultValue),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  confirm: async (message: string, yesLabel: string, noLabel = 'Cancelar') =>
    (await script.chooseStep(message, [
      { name: yesLabel, value: true },
      { name: noLabel, value: false },
    ])) === true,
  fitPageSize: (count: number) => Math.max(12, count),
}));

const TAXPAYER: Taxpayer = {
  activities: [],
  address: 'Av. Siempreviva 742, CABA',
  cuit: 20201797064,
  ivaCondition: 'responsable-inscripto',
  keyStatus: 'ACTIVO',
  monotributoCategory: null,
  monotributoCategoryLetter: null,
  monotributoCategorySince: null,
  name: 'Empresa de Ejemplo SRL',
  notices: [],
  personType: 'juridica',
  taxes: [],
};

function createSession(
  overrides: { readonly consultarPadron?: boolean; readonly environment?: 'produccion' | 'testing' } = {},
): InteractiveSession {
  const { consultarPadron = true, environment = 'produccion' } = overrides;

  return {
    arca: {} as never,
    billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(), getQuotation: vi.fn() },
    historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    runtime: {
      config: arcliConfigSchema.parse({ consultarPadron, cuit: ISSUER_CUIT, puntoVentaPorDefecto: 3 }),
      context: { cuit: Number(ISSUER_CUIT) },
      cuit: Number(ISSUER_CUIT),
      environment,
      pointOfSale: 3,
    } as unknown as CliArcaRuntime,
    salesPoints: NO_SALES_POINTS,
    service: {} as never,
  };
}

const AFTER_PADRON = /emitimos una factura a Empresa de Ejemplo SRL/;

/** Las opciones de cada pregunta después del padrón, sin color. */
function afterPadronOptions(): string[][] {
  return script.chooseStep.mock.calls
    .filter(([message]) => AFTER_PADRON.test(message))
    .map(([, choices]) =>
      // El texto sin el ícono del botón (el `short` de actionChoice).
      choices.flatMap((choice) =>
        Separator.isSeparator(choice)
          ? []
          : [stripAnsi((choice as Choice<unknown>).short ?? (choice as Choice<unknown>).name)],
      ),
    );
}

describe('Consultas > Datos de un CUIT con los clientes guardados (CLIENTES-1 PR 4)', () => {
  beforeEach(() => {
    removeLocalData();
    getTaxpayer.mockResolvedValue(TAXPAYER);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    getTaxpayer.mockReset();
    expect(script.remaining()).toBe(0);
  });

  it('si no está guardado, ofrece "Guardarlo como cliente" junto a emitirle una factura', async () => {
    script = createScript([
      [/consultar/, 'Datos de un CUIT'],
      [/CUIT a consultar/, '20-20179706-4'],
      [AFTER_PADRON, 'No, volver'],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    const [options = []] = afterPadronOptions();

    expect(options).toEqual(expect.arrayContaining(['Emitir una factura a este CUIT', 'Guardarlo como cliente']));
    expect(options).not.toContain('Ver el cliente');
  });

  it('si ya está guardado, ofrece "Ver el cliente" en vez de guardarlo', async () => {
    await seedClients({
      alias: 'ejemplo',
      condicionIva: 1,
      nombre: 'Empresa de Ejemplo SRL',
      numeroDocumento: '20201797064',
      tipoDocumento: 80,
    });
    script = createScript([
      [/consultar/, 'Datos de un CUIT'],
      [/CUIT a consultar/, '20201797064'],
      [AFTER_PADRON, 'No, volver'],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    const [options = []] = afterPadronOptions();

    expect(options).toContain('Ver el cliente');
    expect(options).not.toContain('Guardarlo como cliente');
  });

  it('"Guardarlo como cliente" lo guarda con lo que trajo el padrón y después ofrece verlo', async () => {
    script = createScript([
      [/consultar/, 'Datos de un CUIT'],
      [/CUIT a consultar/, '20201797064'],
      [AFTER_PADRON, 'Guardarlo como cliente'],
      [/alias/i, ''],
      [/^¿Agregás más datos\?/, 'No'],
      [AFTER_PADRON, 'No, volver'],
      [/consultar/, BACK],
    ]);

    await runQueriesMenu(createSession());

    expect(await savedClientByDocument('20201797064')).toMatchObject({
      condicionIva: 1,
      domicilio: 'Av. Siempreviva 742, CABA',
      nombre: 'Empresa de Ejemplo SRL',
      tipoDocumento: 80,
    });
    // Una sola consulta al padrón: lo de la consulta se reusa al guardarlo.
    expect(getTaxpayer).toHaveBeenCalledTimes(1);
    expect(afterPadronOptions()[1]).toContain('Ver el cliente');
  });

  // Revisión de #367 (1): lo que trajo la consulta se guarda aunque `addClient` no consulte el padrón.
  it.each([
    ['en testing', { environment: 'testing' as const }],
    ['con consultarPadron apagado', { consultarPadron: false }],
  ])(
    '"Guardarlo como cliente" %s guarda razón social, condición y domicilio de la consulta',
    async (_name, session) => {
      script = createScript([
        [/consultar/, 'Datos de un CUIT'],
        [/CUIT a consultar/, '20201797064'],
        [AFTER_PADRON, 'Guardarlo como cliente'],
        [/alias/i, ''],
        [/^¿Agregás más datos\?/, 'No'],
        [AFTER_PADRON, 'No, volver'],
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession(session));

      expect(await savedClientByDocument('20201797064')).toMatchObject({
        condicionIva: 1,
        domicilio: 'Av. Siempreviva 742, CABA',
        nombre: 'Empresa de Ejemplo SRL',
      });
      expect(getTaxpayer).toHaveBeenCalledTimes(1);
    },
  );
});
