import { Separator } from '@inquirer/core';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ConfigurationError } from '../../../lib/errors/app-error';
import { arcliConfigSchema, type ArcliEnvironment } from '../../../modules/config/config.schemas';
import { BACK } from '../../../modules/interactive/wizard';
import type { Taxpayer } from '../../../modules/padron/padron';
import { NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { removeFolder } from '../../../testing/remove-folder';
import { noticePanel, stripAnsi } from '../../../ui';
import { touchClientAt } from '../../__tests__/clients-seed.fixture';
import type { CliArcaRuntime } from '../../arca-runtime';
import { dataDirectory } from '../../data-directory';
import { promptCancellation } from '../../prompt-cancellation';
import { filterRows } from '../filter-list';
import { runInteractiveMode } from '../interactive-mode';
import { runInvoiceFlow } from '../invoice.flow';
import type { Choice, FilterListRow } from '../prompts';
import { createInteractiveSession, type InteractiveSession } from '../session';

import {
  ACME,
  ACME_US,
  changeClientElsewhere,
  COOP,
  damageClientsBase,
  isScriptError,
  ISSUER_CUIT,
  JUAN,
  occurrences,
  removeLocalData,
  savedClient,
  savedClientByDocument,
  savedClients,
  seedClients,
  UNREADABLE_CLIENTS,
} from './saved-clients.fixture';
import { createScript, KEEP, rejecting, type ScriptedAnswer } from './script';

/*
 * CLIENTES-1 PR 4, tests primero (docs/backlog/diseno-clientes-1-4.md §1 y §5, "Decidido el 4/12"): el menú
 * "Clientes (nuevo)" del asistente. Se recorre desde `runInteractiveMode`, como lo usa la persona, con un guion
 * estricto y la base de clientes de verdad en la carpeta de datos del test. Nada sale a la red: el padrón es falso.
 *
 * Lo que el diseño no fija y estos tests suponen (ver el informe de la tarea):
 * - El submenú pregunta algo que nombra "clientes" (`chooseStep`), con "Buscar un cliente" y "Agregar un cliente";
 *   "Volver" es Esc (BACK), como en Consultas.
 * - La lista es `chooseFromFilterList`, con una pregunta que nombra "cliente"; cada fila tiene el alias, la razón social
 *   y el documento, y la búsqueda (razón social, fantasía, alias, documento sin guiones, email, sin tildes) sale de
 *   la fila y sus `keywords`.
 * - Al elegir uno: la ficha y "¿Qué hacemos con ACME S.A.?"; Esc vuelve a la lista. Después de emitir, al menú
 *   principal (como "Emitir una factura a este CUIT" en Consultas); después de eliminar, a la lista.
 * - Agregar: "¿Qué documento tiene?" (o lo que nombre "documento") con CUIT, DNI, CUIL y "Del exterior, sin
 *   documento"; "CUIT…"; el alias propuesto arranca escrito (o por defecto) y "" lo omite; "¿Agregás más datos?" con
 *   "No". Termina con la ficha (pie GUARDADO) y vuelve al submenú.
 * - Editar: "¿Qué querés modificar?" (o "cambiar"), una fila por dato con su valor y "Listo"; el dato arranca con lo
 *   guardado. Guardar o el aviso de CLIENT_CHANGED vuelven a "¿Qué hacemos con …?".
 * - Sin clientes, "Buscar" dice "Todavía no guardaste clientes" y pregunta algo que nombra "agregar".
 */

let script = createScript([]);

const hooks = vi.hoisted(() => ({
  /** Antes de contestar cada pregunta: para cambiar la base en el medio, como otro ARCLI. */
  beforeAnswer: async (_message: string): Promise<void> => undefined,
}));

/** Avisos que se suman a los de verdad: los del padrón al editar y los de las copias de la base de clientes. */
const extraWarnings = vi.hoisted(() => ({ backup: [] as string[], padron: [] as string[] }));

vi.mock('../../version', () => ({ CLI_VERSION: '2.7.0' }));

/** Las próximas escrituras de la base de clientes cuya copia diaria falla, como lo avisa el store de verdad. */
const backupFaults = vi.hoisted(() => ({ pending: 0 }));

vi.mock('../../../services/data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteClientStore: (options: Parameters<typeof actual.openSqliteClientStore>[0]) => {
      const store = actual.openSqliteClientStore(options);
      const failing =
        <A extends unknown[], R>(write: (...args: A) => Promise<R>) =>
        async (...args: A): Promise<R> => {
          const result = await write(...args);

          if (backupFaults.pending > 0) {
            backupFaults.pending--;
            options.onBackupFailed?.({ reason: 'disk-full' });
          }

          return result;
        };

      return {
        ...store,
        create: failing(store.create),
        remove: failing(store.remove),
        update: failing(store.update),
      };
    },
  };
});

vi.mock('../../../modules/clients/client-actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../modules/clients/client-actions')>();

  return {
    ...actual,
    editClient: async (...args: Parameters<typeof actual.editClient>) => {
      const result = await actual.editClient(...args);

      return { ...result, warnings: [...result.warnings, ...extraWarnings.padron] };
    },
  };
});

vi.mock('../../local-clients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../local-clients')>();

  return {
    ...actual,
    openLocalClients: (...args: Parameters<typeof actual.openLocalClients>) => {
      const clients = actual.openLocalClients(...args);

      return { ...clients, takeBackupWarnings: () => [...clients.takeBackupWarnings(), ...extraWarnings.backup] };
    },
  };
});

vi.mock('../prompts', async (importOriginal) => {
  const ask =
    <A extends unknown[], R>(run: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      await hooks.beforeAnswer(String(args[0]));

      return run(...args);
    };

  return {
    ...(await importOriginal<typeof import('../prompts')>()),
    askText: ask((message: string, options?: object) => script.askTextStep(message, options)),
    askTextStep: ask((...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args)),
    chooseFromFilterList: ask((...args: Parameters<typeof script.chooseFromFilterList>) =>
      script.chooseFromFilterList(...args),
    ),
    chooseManyStep: ask((...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args)),
    chooseOne: ask(<T>(message: string, choices: ReadonlyArray<Choice<T> | Separator>, defaultValue?: T) =>
      script.chooseStep(message, choices, defaultValue),
    ),
    chooseOrTypeStep: ask((...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args)),
    chooseStep: ask((...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args)),
    // Esc en una confirmación es "no".
    confirm: ask(
      async (
        message: string,
        yesLabel: string,
        noLabel: string,
        _live?: unknown,
        options: { readonly defaultAnswer?: boolean } = {},
      ) =>
        (await script.chooseStep(
          message,
          [
            { name: yesLabel, value: true },
            { name: noLabel, value: false },
          ],
          options.defaultAnswer,
        )) === true,
    ),
    // Como la real en una terminal alta: todas las filas, desde 12.
    fitPageSize: (count: number) => Math.max(12, count),
  };
});

const session = vi.hoisted(() => ({
  /** Las cuentas bancarias de la config (`cbu`, `aliasCbu`, `cuentas`): sin ellas, ninguna. */
  accounts: {} as Record<string, unknown>,
  environment: 'testing' as ArcliEnvironment,
}));
const getTaxpayer = vi.hoisted(() => vi.fn<(cuit: number) => Promise<null | Taxpayer>>());

function createSession(): InteractiveSession {
  const config = arcliConfigSchema.parse({
    consultarPadron: true,
    cuit: ISSUER_CUIT,
    entornoPorDefecto: session.environment,
    pdf: 'nunca',
    puntoVentaPorDefecto: 3,
    ...session.accounts,
  });

  return {
    arca: {} as never,
    billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(), getQuotation: vi.fn() },
    historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    runtime: {
      certificateNotices: [],
      config,
      context: { cuit: Number(ISSUER_CUIT) },
      cuit: Number(ISSUER_CUIT),
      environment: session.environment,
      outputJson: false,
      outputRaw: false,
      pointOfSale: 3,
    } as unknown as CliArcaRuntime,
    salesPoints: NO_SALES_POINTS,
    service: {} as never,
  };
}

vi.mock('../session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session')>()),
  createInteractiveSession: vi.fn(() => createSession()),
}));
vi.mock('../../../modules/config/config.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../modules/config/config.service')>()),
  ConfigService: class {
    public changeValues(): void {}
    public getConfig(): object {
      return createSession().runtime.config;
    }
  },
}));
vi.mock('../../../modules/interactive/config-fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../modules/interactive/config-fields')>()),
  listMissingSetupKeys: vi.fn(() => []),
}));
vi.mock('../../../modules/parameters/health', () => ({ checkArcaHealth: vi.fn(async () => 'funcionando') }));
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));
vi.mock('../../../services/arca/wsfe-status', () => ({ fetchWsfeServerStatus: vi.fn(async () => null) }));
vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public create() {
      return {};
    }
  },
}));
vi.mock('../../../services/arca/arca-padron.gateway', () => ({
  ArcaPadronGateway: class {
    public getTaxpayer = getTaxpayer;
  },
}));
vi.mock('../invoice.flow', () => ({ runInvoiceFlow: vi.fn(async () => undefined) }));
// La tabla de países de ARCA, para un país escrito por nombre al agregar o editar uno del exterior.
vi.mock('../../export-voucher-gateway', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../export-voucher-gateway')>()),
  createExportVoucherGateway: () => ({
    getDestinationCountries: async () => [
      { code: 200, name: 'ARGENTINA' },
      { code: 212, name: 'ESTADOS UNIDOS' },
    ],
  }),
}));
// Un error del guion que el asistente muestra y sigue tiene que hacer fallar el test.
vi.mock('../show-assistant-error', async (importOriginal) => {
  const original = await importOriginal<typeof import('../show-assistant-error')>();

  return {
    showAssistantError: async (error: unknown) => {
      if (isScriptError(error)) {
        throw error;
      }

      await original.showAssistantError(error);
    },
  };
});

const MAIN = /^¿Qué querés hacer\?/;
const CLIENTS_MENU = /clientes/i;
const CLIENT_LIST = /cliente/i;
const ACME_ACTIONS = /^¿Qué hacemos con ACME S\.A\.\?/;
const EDIT_LIST = /^¿Qué (querés )?(modificar|cambiar|cambiamos)/;
const SALIR = [MAIN, 'Salir'] as const;

/** El padrón de producción para el CUIT de ACME. */
const ACME_TAXPAYER: Taxpayer = {
  activities: [],
  address: 'Av. Siempreviva 742, CABA',
  cuit: 30712222227,
  ivaCondition: 'responsable-inscripto',
  keyStatus: 'ACTIVO',
  monotributoCategory: null,
  monotributoCategoryLetter: null,
  monotributoCategorySince: null,
  name: 'ACME S.A.',
  notices: [],
  personType: 'juridica',
  taxes: [],
};

let output = '';

async function walk(steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>): Promise<string> {
  script = createScript(steps);
  await runInteractiveMode();
  expect(script.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return stripAnsi(output);
}

/** Las opciones de cada pregunta de lista que coincide, sin color. */
function optionsOf(question: RegExp): string[][] {
  return script.chooseStep.mock.calls
    .filter(([message]) => question.test(stripAnsi(message)))
    .map(([, choices]) =>
      choices.flatMap((choice) => (Separator.isSeparator(choice) ? [] : [stripAnsi((choice as Choice<unknown>).name)])),
    );
}

/** Las filas de cada lista de clientes que se abrió. */
function clientRows(): Array<ReadonlyArray<FilterListRow<unknown>>> {
  return script.chooseFromFilterList.mock.calls
    .filter(([message]) => CLIENT_LIST.test(message))
    .map(([, rows]) => rows as ReadonlyArray<FilterListRow<unknown>>);
}

const labels = (rows: ReadonlyArray<FilterListRow<unknown>> = []) => rows.map((row) => stripAnsi(row.label));

/** Con qué arrancó la pregunta de texto que coincide: lo escrito o el valor por defecto. */
function startedWith(question: RegExp): string | undefined {
  const call = script.askTextStep.mock.calls.find(([message]) => question.test(message));

  return call?.[1]?.previousAnswer ?? call?.[1]?.defaultValue;
}

beforeEach(() => {
  removeLocalData();
  output = '';
  session.environment = 'testing';
  session.accounts = {};
  hooks.beforeAnswer = async () => undefined;
  extraWarnings.backup = [];
  extraWarnings.padron = [];
  backupFaults.pending = 0;
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk);

    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    output += String(chunk);

    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(runInvoiceFlow).mockClear();
  getTaxpayer.mockReset();
});

describe('Exportar tus clientes', () => {
  it('los guarda en la carpeta que se elige y muestra el comando', async () => {
    await seedClients(ACME);

    const folder = mkdtempSync(join(tmpdir(), 'arcli-clientes-'));

    onTestFinished(() => removeFolder(folder));

    const text = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Exportar tus clientes'],
      [/^¿En qué formato/, 'CSV'],
      [/^¿En qué carpeta/, folder],
      [CLIENTS_MENU, BACK],
      SALIR,
    ]);
    const [name = ''] = readdirSync(folder);

    expect(name).toMatch(/^clientes-\d{4}-\d\d-\d\d\.csv$/);
    expect(readFileSync(join(folder, name), 'utf8')).toContain('ACME S.A.;');
    expect(text).toContain('Se exportó 1 cliente');
    expect(text).toContain('arcli clientes --exportar');
  });

  it('sin clientes, lo dice y no pregunta nada más', async () => {
    const text = await walk([[MAIN, 'Clientes'], [CLIENTS_MENU, 'Exportar tus clientes'], [CLIENTS_MENU, BACK], SALIR]);

    expect(text).toContain('Todavía no guardaste clientes');
  });
});

// Revisión de #367 (4): la agenda funciona sin certificado; el certificado se pide al emitir o al consultar el padrón.
describe('el menú Clientes sin certificado', () => {
  it('busca y muestra la ficha aunque la sesión de ARCA no se pueda armar', async () => {
    await seedClients(ACME);
    vi.mocked(createInteractiveSession).mockImplementation(() => {
      throw new ConfigurationError('Falta el certificado de testing.');
    });

    try {
      const written = await walk([
        [MAIN, 'Clientes'],
        [CLIENTS_MENU, 'Buscar'],
        [CLIENT_LIST, 'ACME S.A.'],
        [ACME_ACTIONS, BACK],
        [CLIENT_LIST, BACK],
        [CLIENTS_MENU, BACK],
        SALIR,
      ]);

      expect(written).toContain('Av. Siempreviva 742, CABA');
      expect(written).not.toContain('Falta el certificado');
    } finally {
      vi.mocked(createInteractiveSession).mockImplementation(() => createSession());
    }
  });
});

describe('"Clientes (nuevo)" en el menú principal (CLIENTES-1 PR 4, P2 a)', () => {
  it('va entre Consultas e Ítems, marcado como nuevo', async () => {
    await walk([SALIR]);

    const [menu = []] = optionsOf(MAIN);
    const at = (name: string) => menu.findIndex((option) => option.startsWith(name));

    expect(menu[at('Consultas') + 1]).toBe('Clientes (nuevo)');
    expect(menu[at('Clientes') + 1]).toBe('Ítems (nuevo)');
  });

  it('adentro: buscar y agregar; Esc vuelve al menú principal', async () => {
    await walk([[MAIN, 'Clientes'], [CLIENTS_MENU, BACK], SALIR]);

    const [submenu = []] = optionsOf(CLIENTS_MENU);

    expect(submenu).toEqual(expect.arrayContaining(['Buscar un cliente', 'Agregar un cliente']));
    expect(submenu.indexOf('Buscar un cliente')).toBeLessThan(submenu.indexOf('Agregar un cliente'));
  });
});

describe('Buscar un cliente (CLIENTES-1 PR 4)', () => {
  it('los más usados arriba, y busca como `arcli clientes <texto>`', async () => {
    const [, juan] = await seedClients(ACME, JUAN, COOP);

    await touchClientAt(dataDirectory(), ISSUER_CUIT, juan?.id ?? '', '2026-11-30T15:00:00.000Z');
    await walk([[MAIN, 'Clientes'], [CLIENTS_MENU, 'Buscar'], [CLIENT_LIST, BACK], [CLIENTS_MENU, BACK], SALIR]);

    const [rows = []] = clientRows();
    const found = (term: string) => labels(filterRows(rows, term));

    expect(labels(rows)).toHaveLength(3);
    expect(labels(rows)[0]).toContain('Juan Pérez');
    expect(labels(rows).find((row) => row.includes('ACME S.A.'))).toMatch(/acme .*ACME S\.A\..*CUIT 30-71222222-7/);
    // Por email, por documento sin guiones, por nombre de fantasía y sin tildes.
    expect(found('compras@acme.example')).toEqual([expect.stringContaining('ACME S.A.')]);
    expect(found('30712222227')).toEqual([expect.stringContaining('ACME S.A.')]);
    expect(found('acme')).toEqual([expect.stringContaining('ACME S.A.')]);
    expect(found('perez')).toEqual([expect.stringContaining('Juan Pérez')]);
  });

  it('elegir uno muestra su ficha con sus últimos comprobantes y ofrece qué hacer; Esc vuelve a la lista', async () => {
    await seedClients(ACME, JUAN);

    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, BACK],
      [CLIENT_LIST, BACK],
      [CLIENTS_MENU, BACK],
      SALIR,
    ]);

    expect(written).toContain('30-71222222-7');
    expect(written).toContain('Av. Siempreviva 742, CABA');
    expect(written).toMatch(/Últimos comprobantes/i);
    expect(optionsOf(ACME_ACTIONS)[0]).toEqual(
      expect.arrayContaining(['Emitir una factura a este cliente', 'Editar', 'Eliminar']),
    );
    expect(clientRows()).toHaveLength(2);
  });

  it('"Emitir una factura a este cliente" abre la factura con el receptor cargado', async () => {
    const [acme] = await seedClients(ACME);

    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Emitir una factura a este cliente'],
      SALIR,
    ]);

    expect(runInvoiceFlow).toHaveBeenCalledTimes(1);

    const passed = JSON.stringify(vi.mocked(runInvoiceFlow).mock.calls[0]?.slice(1));

    // El receptor (documento y nombre) y el cliente, para el vínculo y el último uso.
    expect(passed).toContain('30712222227');
    expect(passed).toContain('ACME S.A.');
    expect(passed.includes(acme?.id ?? '-') || passed.includes('"acme"')).toBe(true);
  });

  it('"Eliminar" confirma como el comando, arrancando en "No"; "Sí, eliminar" lo saca de la lista', async () => {
    await seedClients(ACME, JUAN);

    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Eliminar'],
      [/^¿Lo eliminamos\?/, 'Sí, eliminar'],
      [CLIENT_LIST, BACK],
      [CLIENTS_MENU, BACK],
      SALIR,
    ]);

    const call = script.chooseStep.mock.calls.find(([message]) => /^¿Lo eliminamos\?/.test(message));
    const marked = (call?.[1] as ReadonlyArray<Choice<unknown>> | undefined)?.find(
      (choice) => choice.value === call?.[2],
    );

    expect(marked?.name).toMatch(/^No/);
    expect(await savedClient('acme')).toBeUndefined();
    expect(labels(clientRows()[1]).some((row) => row.includes('ACME S.A.'))).toBe(false);
    expect(stripAnsi(output)).toContain('Lo emitido no cambia');
  });

  it('"No, dejarlo" avisa que no se eliminó nada y lo deja guardado', async () => {
    await seedClients(ACME);

    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Eliminar'],
      [/^¿Lo eliminamos\?/, 'No, dejarlo'],
      [ACME_ACTIONS, BACK],
      [CLIENT_LIST, BACK],
      [CLIENTS_MENU, BACK],
      SALIR,
    ]);

    expect(stripAnsi(written)).toContain('No se eliminó nada: el cliente sigue guardado.');
    expect(await savedClient('acme')).toBeDefined();
  });

  it('sin clientes lo dice y ofrece agregar uno', async () => {
    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [/agreg/i, BACK],
      [CLIENTS_MENU, BACK],
      SALIR,
    ]);

    expect(written).toContain('Todavía no guardaste clientes');
  });

  // El aviso gris de toda lista vacía (design system, "Un tipo, un componente").
  it('sin clientes, el aviso sale en gris', async () => {
    vi.stubEnv('FORCE_COLOR', '1');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    await walk([[MAIN, 'Clientes'], [CLIENTS_MENU, 'Buscar'], [/agreg/i, BACK], [CLIENTS_MENU, BACK], SALIR]);

    expect(output).toContain(noticePanel('Todavía no guardaste clientes.', 'muted'));
  });
});

describe('Agregar un cliente (CLIENTES-1 PR 4, P3 a)', () => {
  const addAcme = (alias: string): ReadonlyArray<readonly [RegExp, ScriptedAnswer]> => [
    [MAIN, 'Clientes'],
    [CLIENTS_MENU, 'Agregar'],
    [/documento/i, 'CUIT'],
    [/^CUIT/, '30-71222222-7'],
    [/alias/i, alias],
    [/^¿Agregás más datos\?/, 'No'],
    [CLIENTS_MENU, BACK],
    SALIR,
  ];

  it('corto: documento, el padrón en producción, el alias propuesto y "¿Agregás más datos?"; termina con la ficha', async () => {
    session.environment = 'produccion';
    getTaxpayer.mockResolvedValueOnce(ACME_TAXPAYER);

    const written = await walk(addAcme('acme-sa'));

    expect(optionsOf(/documento/i)[0]).toEqual(
      expect.arrayContaining(['CUIT', 'DNI', 'CUIL', 'Del exterior, sin documento']),
    );
    expect(getTaxpayer).toHaveBeenCalledWith(30712222227);
    // Propuesto desde la razón social que trajo el padrón.
    expect(startedWith(/alias/i)).toBe('acme-sa');
    expect(written).toMatch(/GUARDADO/i);
    expect(await savedClientByDocument('30712222227')).toMatchObject({
      alias: 'acme-sa',
      condicionIva: 1,
      domicilio: 'Av. Siempreviva 742, CABA',
      nombre: 'ACME S.A.',
      padronConsultadoEl: expect.any(String),
      tipoDocumento: 80,
    });
  });

  it('Enter sin alias lo guarda sin alias', async () => {
    session.environment = 'produccion';
    getTaxpayer.mockResolvedValueOnce(ACME_TAXPAYER);

    await walk(addAcme(''));

    const saved = await savedClientByDocument('30712222227');

    expect(saved).toMatchObject({ nombre: 'ACME S.A.' });
    expect(saved?.alias).toBeUndefined();
  });
});

describe('Editar un cliente (CLIENTES-1 PR 4)', () => {
  const editPhone: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [
    [MAIN, 'Clientes'],
    [CLIENTS_MENU, 'Buscar'],
    [CLIENT_LIST, 'ACME S.A.'],
    [ACME_ACTIONS, 'Editar'],
    [EDIT_LIST, 'Teléfono'],
    [/Teléfono/, '11 5555-6666'],
    [EDIT_LIST, 'Listo'],
    [ACME_ACTIONS, BACK],
    [CLIENT_LIST, BACK],
    [CLIENTS_MENU, BACK],
    SALIR,
  ];

  // Revisión de #367 (10): la razón social, en femenino.
  it('la razón social no se puede vaciar, con el texto en femenino', async () => {
    await seedClients(ACME);
    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Editar'],
      [EDIT_LIST, 'Razón social'],
      [/^Razón social/, rejecting('ACME Argentina S.A.', ['', /^La razón social no se puede dejar vacía\.$/])],
      [EDIT_LIST, 'Listo'],
      [/^¿Qué hacemos con ACME Argentina S\.A\.\?/, BACK],
      [CLIENT_LIST, BACK],
      [CLIENTS_MENU, BACK],
      SALIR,
    ]);

    expect((await savedClient('acme'))?.nombre).toBe('ACME Argentina S.A.');
  });

  it('lista los datos con su valor, pregunta el elegido con el de antes y guarda recién con "Listo"', async () => {
    await seedClients(ACME);

    let beforeDone: string | undefined;

    hooks.beforeAnswer = async (message) => {
      if (EDIT_LIST.test(message) && script.askTextStep.mock.calls.length > 0) {
        beforeDone = (await savedClient('acme'))?.telefono;
      }
    };

    await walk(editPhone);

    const [fields = []] = optionsOf(EDIT_LIST);

    expect(fields.find((field) => field.startsWith('Teléfono'))).toContain('11 4444-5555');
    // En testing no se consulta el padrón.
    expect(fields.some((field) => field.includes('padrón'))).toBe(false);
    expect(startedWith(/Teléfono/)).toBe('11 4444-5555');
    expect(beforeDone).toBe('11 4444-5555');
    expect((await savedClient('acme'))?.telefono).toBe('11 5555-6666');
  });

  // Lo guardado se confirma con la ficha y su pie, como al agregar, en vez de un aviso suelto.
  it('al guardar muestra la ficha con lo nuevo y el pie GUARDADO, una sola vez', async () => {
    await seedClients(ACME);

    const written = stripAnsi(await walk(editPhone));

    expect(written).not.toContain('Se guardaron los cambios.');
    expect(written.match(/GUARDADO/g)).toHaveLength(1);
    expect(written.slice(0, written.indexOf('GUARDADO'))).toContain('11 5555-6666');
  });

  it('los avisos del padrón y de las copias salen una sola vez, debajo de la ficha guardada', async () => {
    await seedClients(ACME);
    extraWarnings.padron = ['AVISO DEL PADRÓN DE PRUEBA'];

    // Las copias se avisan solo si fallan al guardar: el aviso aparece recién con el cambio.
    hooks.beforeAnswer = async (message) => {
      if (EDIT_LIST.test(message) && script.askTextStep.mock.calls.length > 0) {
        extraWarnings.backup = ['AVISO DE LAS COPIAS DE PRUEBA'];
      }
    };

    const written = stripAnsi(await walk(editPhone));
    const saved = written.indexOf('GUARDADO');

    expect(written.match(/AVISO DEL PADRÓN DE PRUEBA/g)).toHaveLength(1);
    expect(written.match(/AVISO DE LAS COPIAS DE PRUEBA/g)).toHaveLength(1);
    expect(written.indexOf('AVISO DEL PADRÓN DE PRUEBA')).toBeGreaterThan(saved);
    expect(written.indexOf('AVISO DE LAS COPIAS DE PRUEBA')).toBeGreaterThan(saved);
  });

  // Revisión de la tanda GUARDADO: el aviso de la copia que falló se repetía en cada guardado de la misma sesión.
  it('la copia que falló se avisa en ese guardado, y los siguientes de la misma sesión no la repiten', async () => {
    await seedClients(ACME);
    backupFaults.pending = 1;

    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Editar'],
      [EDIT_LIST, 'Teléfono'],
      [/Teléfono/, '11 5555-6666'],
      [EDIT_LIST, 'Listo'],
      [ACME_ACTIONS, 'Editar'],
      [EDIT_LIST, 'Teléfono'],
      [/Teléfono/, '11 7777-8888'],
      [EDIT_LIST, 'Listo'],
      [ACME_ACTIONS, BACK],
      [CLIENT_LIST, BACK],
      [CLIENTS_MENU, BACK],
      SALIR,
    ]);
    const first = written.indexOf('GUARDADO');
    const second = written.indexOf('GUARDADO', first + 1);
    const warning = /no se pudo hacer la copia diaria/g;

    expect(second).toBeGreaterThan(first);
    expect(written.match(warning)).toHaveLength(1);
    expect(written.search(warning)).toBeGreaterThan(first);
    expect(written.search(warning)).toBeLessThan(second);
  });

  it('"Listo" sin cambios no guarda ni muestra el pie', async () => {
    await seedClients(ACME);

    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Editar'],
      [EDIT_LIST, 'Listo'],
      [ACME_ACTIONS, BACK],
      [CLIENT_LIST, BACK],
      [CLIENTS_MENU, BACK],
      SALIR,
    ]);

    expect(written).not.toMatch(/GUARDADO/);
  });

  // Prueba manual de la 2.7: "Listo" al pie, separado de los datos y con el tilde, justo arriba de "← Volver".
  it('"✓ Listo" va al pie, después de una línea en blanco y no como un dato más', async () => {
    await seedClients(ACME);
    await walk(editPhone);

    const [choices = []] = script.chooseStep.mock.calls
      .filter(([message]) => EDIT_LIST.test(stripAnsi(message)))
      .map(([, list]) => list);
    const last = choices.at(-1) as Choice<unknown>;

    expect(stripAnsi(last.name)).toBe('✓ Listo');
    expect(last.short).toBe('Listo');
    expect(Separator.isSeparator(choices.at(-2))).toBe(true);
    // Las otras dos: la línea en blanco y el título de los valores habituales, que son datos como los de arriba.
    expect(
      choices.filter((choice) => Separator.isSeparator(choice)).map((choice) => stripAnsi(choice.separator).trim()),
    ).toEqual(['', 'Valores habituales', '']);
  });

  // Revisión de #375: con los datos del exterior son 12 filas, más la línea en blanco y "✓ Listo".
  it('en un cliente del exterior, "✓ Listo" entra en la página al abrir', async () => {
    await seedClients(ACME_US);
    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME LLC'],
      [/^¿Qué hacemos con ACME LLC\?/, 'Editar'],
      [EDIT_LIST, BACK],
      [/^¿Qué hacemos con ACME LLC\?/, BACK],
      [CLIENT_LIST, BACK],
      [CLIENTS_MENU, BACK],
      SALIR,
    ]);

    const [call] = script.chooseStep.mock.calls.filter(([message]) => EDIT_LIST.test(stripAnsi(message)));
    const [, choices = [], , pageSize = 12] = call ?? [];

    expect(choices.length).toBeGreaterThan(12);
    expect(stripAnsi((choices.at(-1) as Choice<unknown>).name)).toBe('✓ Listo');
    expect(pageSize).toBeGreaterThanOrEqual(choices.length);
  });

  it('si otro ARCLI lo cambió en el medio, lo dice, no pisa lo suyo y vuelve a la ficha', async () => {
    await seedClients(ACME);

    hooks.beforeAnswer = async (message) => {
      if (EDIT_LIST.test(message) && script.askTextStep.mock.calls.length > 0) {
        await changeClientElsewhere('acme', 'Cambiado desde otra terminal');
      }
    };

    const written = await walk(editPhone);

    expect(written).toContain('Otro ARCLI cambió este cliente');
    // No se guardó: la ficha que sigue es la de siempre, sin el pie.
    expect(written).not.toMatch(/GUARDADO/);
    expect(await savedClient('acme')).toMatchObject({
      notas: 'Cambiado desde otra terminal',
      telefono: '11 4444-5555',
    });
  });
});

describe('la base de clientes que no se puede leer, en el menú (CLIENTES-1 PR 4, §5)', () => {
  it('lo avisa una vez, con qué hacer, y vuelve al submenú sin cortar el asistente', async () => {
    damageClientsBase();

    const written = await walk([[MAIN, 'Clientes'], [CLIENTS_MENU, 'Buscar'], [CLIENTS_MENU, BACK], SALIR]);

    expect(occurrences(written, UNREADABLE_CLIENTS)).toBe(1);
    expect(written).toContain('arcli datos restaurar ultima --clientes');
    expect(written).toContain('¡Hasta la próxima!');
  });
});

/*
 * Los valores habituales en Clientes: Agregar los carga desde "¿Agregás más datos?" y Editar los cambia o los borra,
 * con los mismos valores y la misma validación que `clientes agregar` y `editar` (`--concepto`, `--alicuota`…).
 */
describe('los valores habituales de un cliente, en Agregar y Editar', () => {
  const toMenu: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [[CLIENTS_MENU, BACK], SALIR];

  /** Con qué opción arrancó marcada cada pregunta de lista que coincide. */
  const markedOf = (question: RegExp): unknown[] =>
    script.chooseStep.mock.calls.filter(([message]) => question.test(stripAnsi(message))).map((call) => call[2]);

  it('Agregar: "Valores habituales" pregunta cuáles cargar y cada uno, y los guarda como `clientes agregar`', async () => {
    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Agregar'],
      [/documento/i, 'CUIT'],
      [/^CUIT/, '30-71222222-7'],
      [/^Razón social/, 'ACME S.A.'],
      [/alias/i, 'acme'],
      [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
      [/^¿Qué datos agregás\?/, ['Valores habituales']],
      [/^¿Qué valores habituales cargás\?/, ['Concepto', 'Alícuota', 'Moneda', 'Condición de venta']],
      [/^Concepto habitual/, 'Servicios'],
      [/^Alícuota habitual/, '10,5%'],
      // La misma validación que `--moneda`: un código de 3 caracteres.
      [
        /^Moneda habitual/,
        rejecting('(USD)', ['ABCD', /^La moneda "ABCD" no es válida: tiene que tener 3 caracteres/]),
      ],
      [/^Condición de venta habitual/, 'Contado'],
      ...toMenu,
    ]);

    expect((await savedClient('acme'))?.valoresPorDefecto).toEqual({
      abc: { alicuotaIva: '10.5', codigoMoneda: 'USD', concepto: 'servicios', condicionVenta: 'contado' },
    });
  });

  it('Esc en "¿Qué valores habituales cargás?" vuelve a "¿Qué datos agregás?", con lo marcado', async () => {
    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Agregar'],
      [/documento/i, 'CUIT'],
      [/^CUIT/, '30-71222222-7'],
      [/^Razón social/, 'ACME S.A.'],
      [/alias/i, 'acme'],
      [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
      [/^¿Qué datos agregás\?/, ['Valores habituales']],
      [/^¿Qué valores habituales cargás\?/, BACK],
      [/^¿Qué datos agregás\?/, ['Teléfono']],
      [/^Teléfono/, '11 4444-5555'],
      ...toMenu,
    ]);

    const lists = script.chooseManyStep.mock.calls.filter(([message]) => /Qué datos agregás/.test(message));

    expect(lists[1]?.[2]).toEqual(['habitual']);
    expect(await savedClient('acme')).toMatchObject({ nombre: 'ACME S.A.', telefono: '11 4444-5555' });
    expect((await savedClient('acme'))?.valoresPorDefecto).toBeUndefined();
  });

  it('Esc entre los datos vuelve al anterior y, desde el primero, a la lista: lo respondido arranca escrito', async () => {
    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Agregar'],
      [/documento/i, 'CUIT'],
      [/^CUIT/, '30-71222222-7'],
      [/^Razón social/, 'ACME S.A.'],
      [/alias/i, 'acme'],
      [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
      [/^¿Qué datos agregás\?/, ['Teléfono', 'Notas', 'Valores habituales']],
      [/^Teléfono/, '11 4444-5555'],
      [/^Notas/, 'Paga a 30 días'],
      [/^¿Qué valores habituales cargás\?/, ['Concepto']],
      [/^Concepto habitual/, BACK],
      // Esc en la lista de valores habituales: a Notas, a Teléfono y, desde ahí, a "¿Qué datos agregás?".
      [/^¿Qué valores habituales cargás\?/, BACK],
      [/^Notas/, BACK],
      [/^Teléfono/, BACK],
      [/^¿Qué datos agregás\?/, ['Teléfono', 'Valores habituales']],
      [/^Teléfono/, '11 4444-5555'],
      [/^¿Qué valores habituales cargás\?/, ['Concepto']],
      [/^Concepto habitual/, 'Servicios'],
      ...toMenu,
    ]);

    const typed = (question: RegExp) =>
      script.askTextStep.mock.calls
        .filter(([message]) => question.test(message))
        .map(([, options]) => options?.previousAnswer);
    const lists = script.chooseManyStep.mock.calls.filter(([message]) => /Qué datos agregás/.test(message));

    expect(typed(/^Teléfono/)).toEqual([undefined, '11 4444-5555', '11 4444-5555']);
    expect(typed(/^Notas/)).toEqual([undefined, 'Paga a 30 días']);
    expect(lists[1]?.[2]).toEqual(['telefono', 'notas', 'habitual']);
    // Notas quedó desmarcada en la segunda vuelta: lo escrito no se guarda.
    expect(await savedClient('acme')).toMatchObject({
      telefono: '11 4444-5555',
      valoresPorDefecto: { abc: { concepto: 'servicios' } },
    });
    expect((await savedClient('acme'))?.notas).toBeUndefined();
  });

  it('Editar de un cliente del exterior muestra la descripción que ya tiene, para cambiarla o borrarla', async () => {
    await seedClients({ ...ACME_US, valoresPorDefecto: { e: { descripcion: 'Consultoría', incoterm: 'FOB' } } });
    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME LLC'],
      [/^¿Qué hacemos con ACME LLC\?/, 'Editar'],
      [EDIT_LIST, 'Descripción'],
      [/^Descripción habitual/, ''],
      [EDIT_LIST, 'Listo'],
      [/^¿Qué hacemos con ACME LLC\?/, BACK],
      [CLIENT_LIST, BACK],
      ...toMenu,
    ]);

    expect(optionsOf(EDIT_LIST)[0]).toEqual(expect.arrayContaining(['Descripción — Consultoría', 'Incoterm — FOB']));
    expect((await savedClient('acme-us'))?.valoresPorDefecto).toEqual({ e: { incoterm: 'FOB' } });
  });

  it('Agregar uno del exterior ofrece los de la E', async () => {
    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Agregar'],
      [/documento/i, 'Del exterior'],
      [/^Nombre o razón social del cliente del exterior/, 'Globex Corp.'],
      [/^País/, '212'],
      [/^CUIT del país/, ''],
      [/^ID impositivo/, '98-7654321'],
      [/alias/i, 'globex'],
      [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
      [/^¿Qué datos agregás\?/, ['Valores habituales']],
      [/^¿Qué valores habituales cargás\?/, ['Tipo de exportación', 'Idioma', 'Incoterm', 'Forma de pago']],
      [/^Tipo de exportación habitual/, 'Bienes'],
      [/^Idioma habitual/, 'Inglés'],
      [/^Incoterm habitual/, 'fob'],
      [/^Forma de pago habitual/, 'Carta de crédito'],
      ...toMenu,
    ]);

    const choices = script.chooseManyStep.mock.calls.find(([message]) => /valores habituales/.test(message))?.[1];

    // En el orden de la ficha (`HABITUAL_KEYS.e`): el tipo primero, como el concepto en A, B y C.
    // Sin la descripción: la E del asistente siempre lleva ítems, y con ítems no se usa.
    expect(choices?.map((choice) => choice.name)).toEqual([
      'Tipo de exportación',
      'Moneda',
      'Idioma',
      'Incoterm',
      'Forma de pago',
    ]);
    expect((await savedClient('globex'))?.valoresPorDefecto).toEqual({
      e: { formaPago: 'Carta de crédito', idioma: 2, incoterm: 'FOB', tipoExpo: 1 },
    });
  });

  it('Editar: los muestra con su valor, cambia uno, borra otros y guarda con "Listo"', async () => {
    await seedClients({
      ...ACME,
      valoresPorDefecto: { abc: { codigoMoneda: 'DOL', concepto: 'productos', descripcion: 'Soporte' } },
    });
    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Editar'],
      [EDIT_LIST, 'Concepto'],
      [/^Concepto habitual/, 'Servicios'],
      [EDIT_LIST, 'Moneda'],
      [/^Moneda habitual/, 'Borrar (queda sin cargar)'],
      [EDIT_LIST, 'Descripción'],
      // Vacío lo borra, como los datos que se pueden vaciar.
      [/^Descripción habitual/, ''],
      [EDIT_LIST, 'Alícuota'],
      [/^Alícuota habitual/, '21%'],
      [EDIT_LIST, 'Listo'],
      [ACME_ACTIONS, BACK],
      [CLIENT_LIST, BACK],
      ...toMenu,
    ]);

    const lists = optionsOf(EDIT_LIST);

    expect(lists[0]).toEqual(
      expect.arrayContaining([
        'Concepto — Productos',
        // La moneda con su nombre, como la vista previa.
        'Moneda — Dólares estadounidenses (USD)',
        'Descripción — Soporte',
        'Alícuota — sin cargar',
      ]),
    );
    expect(lists.at(-1)).toEqual(
      expect.arrayContaining([
        'Concepto — Servicios',
        'Moneda — sin cargar',
        'Descripción — sin cargar',
        'Alícuota — 21%',
      ]),
    );
    expect(markedOf(/^Concepto habitual/)).toEqual(['productos']);
    expect((await savedClient('acme'))?.valoresPorDefecto).toEqual({
      abc: { alicuotaIva: '21', concepto: 'servicios' },
    });
  });
});

/*
 * La cuenta bancaria habitual (decidido el 11/12, P7): Agregar y Editar la eligen de las cuentas de la config y guardan
 * su nombre, como `clientes agregar|editar --cuenta`. Sin cuentas guardadas no se ofrece.
 */
describe('la cuenta bancaria habitual de un cliente, en Agregar y Editar', () => {
  const NACION = '0110599520000012345678';
  const GALICIA = '0170099220000067797370';
  const toMenu: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [[CLIENTS_MENU, BACK], SALIR];
  const addAcmeWithHabitual = (keys: string[]): Array<readonly [RegExp, ScriptedAnswer]> => [
    [MAIN, 'Clientes'],
    [CLIENTS_MENU, 'Agregar'],
    [/documento/i, 'CUIT'],
    [/^CUIT/, '30-71222222-7'],
    [/^Razón social/, 'ACME S.A.'],
    [/alias/i, 'acme'],
    [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
    [/^¿Qué datos agregás\?/, ['Valores habituales']],
    [/^¿Qué valores habituales cargás\?/, keys],
  ];
  const habitualChoices = () =>
    script.chooseManyStep.mock.calls
      .find(([message]) => /valores habituales/.test(message))?.[1]
      .map((choice) => stripAnsi(choice.name));

  beforeEach(() => {
    session.accounts = {
      aliasCbu: 'alias.nacion',
      cbu: NACION,
      cuentas: [
        { alias: 'alias.nacion', cbu: NACION, nombre: 'nacion' },
        { cbu: GALICIA, nombre: 'galicia' },
      ],
    };
  });

  it('Agregar: se elige de las cuentas guardadas y se guarda su nombre', async () => {
    await walk([...addAcmeWithHabitual(['Cuenta bancaria']), [/^Cuenta bancaria habitual/, 'galicia'], ...toMenu]);

    expect(habitualChoices()).toContain('Cuenta bancaria');
    expect(optionsOf(/^Cuenta bancaria habitual/)[0]).toEqual([
      expect.stringMatching(/^nacion — .*predeterminada/),
      expect.stringMatching(/^galicia — /),
    ]);
    expect((await savedClient('acme'))?.valoresPorDefecto).toEqual({ abc: { cuenta: 'galicia' } });
  });

  it('Agregar sin cuentas guardadas: no la ofrece', async () => {
    session.accounts = {};

    await walk([...addAcmeWithHabitual(['Concepto']), [/^Concepto habitual/, 'Servicios'], ...toMenu]);

    expect(habitualChoices()).not.toContain('Cuenta bancaria');
  });

  it('Editar: marca la que ya no está guardada, la cambia y la borra', async () => {
    await seedClients({ ...ACME, valoresPorDefecto: { abc: { concepto: 'servicios', cuenta: 'bna' } } });
    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Editar'],
      [EDIT_LIST, 'Cuenta bancaria'],
      [/^Cuenta bancaria habitual/, 'nacion'],
      [EDIT_LIST, 'Listo'],
      [ACME_ACTIONS, 'Editar'],
      [EDIT_LIST, 'Cuenta bancaria'],
      [/^Cuenta bancaria habitual/, 'Borrar (queda sin cargar)'],
      [EDIT_LIST, 'Listo'],
      [ACME_ACTIONS, BACK],
      [CLIENT_LIST, BACK],
      ...toMenu,
    ]);

    const lists = optionsOf(EDIT_LIST);

    expect(lists[0]).toEqual(expect.arrayContaining(['Cuenta bancaria — bna (ya no está guardada)']));
    expect(lists[1]).toEqual(expect.arrayContaining(['Cuenta bancaria — nacion']));
    expect((await savedClient('acme'))?.valoresPorDefecto).toEqual({ abc: { concepto: 'servicios' } });
  });
});

// Un guardado que falla (un alias de otro, un país que no existe, el padrón que no responde) no saca del formulario:
// el error nombra el dato como se ve en la pantalla, no el flag de `arcli clientes`, y lo cargado sigue ahí.
describe('un guardado de cliente que falla vuelve al formulario con lo cargado', () => {
  const FIX_LIST = /^¿Qué querés corregir\?/;
  const US_ACTIONS = /^¿Qué hacemos con ACME LLC\?/;
  const toMenu = [[CLIENTS_MENU, BACK], SALIR] as const;
  const fromSheet = (actions: RegExp) => [[actions, BACK], [CLIENT_LIST, BACK], ...toMenu] as const;

  /** El valor con que arrancó el cursor en cada vez que se abrió la lista que coincide. */
  const cursorsOf = (question: RegExp) =>
    script.chooseStep.mock.calls.filter(([message]) => question.test(stripAnsi(message))).map(([, , last]) => last);

  it('Editar con un alias de otro: lo dice y vuelve a la lista con lo cambiado, en el alias', async () => {
    await seedClients(ACME, COOP);

    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Editar'],
      [EDIT_LIST, 'Teléfono'],
      [/^Teléfono/, '11 5555-6666'],
      [EDIT_LIST, 'Alias'],
      [/^Alias/, 'coop'],
      [EDIT_LIST, 'Listo'],
      [EDIT_LIST, 'Alias'],
      [/^Alias/, 'acme-ar'],
      [EDIT_LIST, 'Listo'],
      ...fromSheet(ACME_ACTIONS),
    ]);

    expect(written).toContain('Ya hay un cliente guardado con ese alias.');
    expect(written).not.toContain('arcli clientes editar');
    expect(optionsOf(EDIT_LIST)[3]).toEqual(expect.arrayContaining(['Teléfono — 11 5555-6666', 'Alias — coop']));
    expect(cursorsOf(EDIT_LIST)[3]).toBe('alias');
    expect(await savedClient('acme-ar')).toMatchObject({ nombre: 'ACME S.A.', telefono: '11 5555-6666' });
    expect((await savedClient('coop'))?.nombre).toBe('Cooperativa Exenta Ltda');
  });

  it('Editar con un CUIT del país y un país que no existen: cada error nombra el dato de la pantalla', async () => {
    await seedClients(ACME_US);

    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME LLC'],
      [US_ACTIONS, 'Editar'],
      [EDIT_LIST, 'País'],
      [/^País/, 'Narnia'],
      [EDIT_LIST, 'CUIT del país'],
      [/^CUIT del país/, '123'],
      [EDIT_LIST, 'Listo'],
      [EDIT_LIST, 'CUIT del país'],
      [/^CUIT del país/, '30-71222222-7'],
      [EDIT_LIST, 'Listo'],
      [EDIT_LIST, 'País'],
      [/^País/, 'Estados Unidos'],
      [EDIT_LIST, 'Listo'],
      ...fromSheet(US_ACTIONS),
    ]);

    expect(written).toContain('El CUIT del país "123" no es válido: tiene que tener 11 dígitos, con o sin guiones.');
    expect(written).toContain('El país de destino "Narnia" no existe');
    expect(written).not.toMatch(/--cuit-pais|--pais-destino|arcli` >/);
    expect(cursorsOf(EDIT_LIST).slice(-3)).toEqual(['cuitPais', 'paisDestino', 'paisDestino']);
    expect(optionsOf(EDIT_LIST)[5]).toEqual(expect.arrayContaining(['País — Narnia', 'CUIT del país — 30-71222222-7']));
    expect(await savedClient('acme-us')).toMatchObject({ cuitPais: '30712222227', pais: 212 });
  });

  it('Editar con el padrón caído: lo dice y vuelve a la lista con lo cambiado, para guardar sin el padrón', async () => {
    session.environment = 'produccion';
    await seedClients(ACME);
    getTaxpayer.mockRejectedValue(new Error('ARCA no respondió'));

    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Editar'],
      [EDIT_LIST, 'Teléfono'],
      [/^Teléfono/, '11 5555-6666'],
      [EDIT_LIST, 'Actualizar desde el padrón'],
      [EDIT_LIST, 'Listo'],
      [EDIT_LIST, 'Actualizar desde el padrón'],
      [EDIT_LIST, 'Listo'],
      ...fromSheet(ACME_ACTIONS),
    ]);

    expect(written).toContain('No se pudo consultar el padrón de ARCA');
    expect(optionsOf(EDIT_LIST)[3]).toEqual(
      expect.arrayContaining(['Teléfono — 11 5555-6666', 'Actualizar desde el padrón — sí, al guardar']),
    );
    expect(cursorsOf(EDIT_LIST)[3]).toBe('padron');
    expect((await savedClient('acme'))?.telefono).toBe('11 5555-6666');
  });

  it('Ctrl+C mientras espera al padrón en Editar corta como en una pregunta, sin el aviso ni volver a la lista', async () => {
    session.environment = 'produccion';
    await seedClients(ACME);
    getTaxpayer.mockRejectedValue(promptCancellation());

    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Buscar'],
      [CLIENT_LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Editar'],
      [EDIT_LIST, 'Teléfono'],
      [/^Teléfono/, '11 5555-6666'],
      [EDIT_LIST, 'Actualizar desde el padrón'],
      [EDIT_LIST, 'Listo'],
      SALIR,
    ]);

    expect(written).not.toContain('No se pudo consultar el padrón');
    expect(optionsOf(EDIT_LIST)).toHaveLength(3);
    expect((await savedClient('acme'))?.telefono).toBe('11 4444-5555');
  });

  it('Agregar uno del exterior con un CUIT del país y un país que no existen: se corrigen sin volver a empezar', async () => {
    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Agregar'],
      [/documento/i, 'Del exterior'],
      [/^Nombre o razón social del cliente del exterior/, 'Globex Corp.'],
      [/^País/, 'Narnia'],
      [/^CUIT del país/, '123'],
      [/^ID impositivo/, '98-7654321'],
      [/alias/i, 'globex'],
      [/^¿Agregás más datos\?/, 'No'],
      [FIX_LIST, 'CUIT del país'],
      [/^CUIT del país/, ''],
      [FIX_LIST, 'Guardar'],
      [FIX_LIST, 'País'],
      [/^País/, 'Estados Unidos'],
      [FIX_LIST, 'Guardar'],
      ...toMenu,
    ]);

    expect(written).toContain('El CUIT del país "123" no es válido: tiene que tener 11 dígitos, con o sin guiones.');
    expect(written).toContain('El país de destino "Narnia" no existe');
    expect(written).not.toMatch(/--cuit-pais|--pais-destino|arcli` >/);
    expect(optionsOf(FIX_LIST)[0]).toEqual(
      expect.arrayContaining([
        'Razón social — Globex Corp.',
        'Alias — globex',
        'País — Narnia',
        'CUIT del país — 123',
        'ID impositivo — 98-7654321',
      ]),
    );
    expect(cursorsOf(FIX_LIST)[0]).toBe('cuitPais');
    expect(startedWith(/^CUIT del país/)).toBeUndefined();
    expect(written).toMatch(/GUARDADO/);

    const saved = await savedClient('globex');

    expect(saved).toMatchObject({ idImpositivo: '98-7654321', nombre: 'Globex Corp.', pais: 212 });
    expect(saved?.cuitPais).toBeUndefined();
  });

  it('Agregar con un alias que otro ARCLI tomó en el medio: se corrige el alias y se guarda', async () => {
    hooks.beforeAnswer = async (message) => {
      if (/^¿Agregás más datos\?/.test(message)) {
        await seedClients({ ...COOP, alias: 'acme' });
      }
    };

    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Agregar'],
      [/documento/i, 'CUIT'],
      [/^CUIT/, '30-71222222-7'],
      [/^Razón social o nombre/, 'ACME S.A.'],
      [/alias/i, 'acme'],
      [/^¿Agregás más datos\?/, 'No'],
      [FIX_LIST, 'Alias'],
      [/^Alias/, 'acme-ar'],
      [FIX_LIST, 'Guardar'],
      ...toMenu,
    ]);

    expect(written).toContain('Ya hay un cliente guardado con ese alias.');
    expect(written).not.toContain('arcli clientes editar');
    expect(cursorsOf(FIX_LIST)[0]).toBe('alias');
    expect(await savedClient('acme-ar')).toMatchObject({ nombre: 'ACME S.A.', numeroDocumento: '30712222227' });
  });

  it('Agregar con el padrón caído lo guarda con lo escrito y lo avisa', async () => {
    session.environment = 'produccion';
    getTaxpayer.mockRejectedValue(new Error('ARCA no respondió'));

    const written = await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Agregar'],
      [/documento/i, 'CUIT'],
      [/^CUIT/, '30-71222222-7'],
      [/^Razón social o nombre/, 'ACME S.A.'],
      [/alias/i, 'acme'],
      [/^¿Agregás más datos\?/, 'No'],
      ...toMenu,
    ]);

    expect(written).toContain('No se pudo consultar el padrón de ARCA');
    expect(await savedClient('acme')).toMatchObject({ nombre: 'ACME S.A.' });
  });

  it('Esc en "¿Qué querés corregir?" vuelve a la última pregunta, sin guardar', async () => {
    await walk([
      [MAIN, 'Clientes'],
      [CLIENTS_MENU, 'Agregar'],
      [/documento/i, 'Del exterior'],
      [/^Nombre o razón social del cliente del exterior/, 'Globex Corp.'],
      [/^País/, '200'],
      [/^CUIT del país/, ''],
      [/^ID impositivo/, ''],
      [/alias/i, 'globex'],
      [/^¿Agregás más datos\?/, 'No'],
      [FIX_LIST, BACK],
      [/^¿Agregás más datos\?/, BACK],
      [/alias/i, BACK],
      [/^ID impositivo/, BACK],
      [/^CUIT del país/, BACK],
      [/^País/, BACK],
      [/^Nombre o razón social del cliente del exterior/, BACK],
      [/documento/i, BACK],
      ...toMenu,
    ]);

    expect(cursorsOf(FIX_LIST)[0]).toBe('paisDestino');
    expect(await savedClient('globex')).toBeUndefined();
  });
});

/**
 * Esc a mitad de "Agregar un cliente" vuelve a la pregunta anterior, con lo respondido escrito o marcado; en la primera,
 * al menú. Una fila por pregunta: se contesta hasta ahí, se aprieta Esc, se vuelve a la anterior y se termina.
 */
describe('Esc en cada pregunta de Agregar un cliente', () => {
  type Step = readonly [RegExp, ScriptedAnswer];

  const DOCUMENT = /documento tiene/i;
  const MORE = /^¿Agregás más datos\?/;
  const EXTRAS = /^¿Qué datos agregás\?/;
  const toMenu: readonly Step[] = [[CLIENTS_MENU, BACK], SALIR];
  const start: readonly Step[] = [
    [MAIN, 'Clientes'],
    [CLIENTS_MENU, 'Agregar'],
  ];
  const extras: readonly Step[] = [
    [MORE, 'Sí, agregar más datos'],
    [EXTRAS, ['Teléfono', 'Notas']],
    [/^Teléfono/, '11 4444-5555'],
    [/^Notas/, 'Paga a 30 días'],
  ];

  const localPath = (kind: 'CUIL' | 'CUIT' | 'DNI', number: string): readonly Step[] => [
    [DOCUMENT, kind],
    [new RegExp(`^${kind} del cliente`), number],
    [/^Razón social o nombre/, 'ACME S.A.'],
    [/^Alias para encontrarlo/, 'mi-alias'],
    ...extras,
  ];
  const foreignPath: readonly Step[] = [
    [DOCUMENT, 'Del exterior'],
    [/^Nombre o razón social del cliente del exterior/, 'Globex Corp.'],
    [/^País/, '212'],
    [/^CUIT del país/, '55000000018'],
    [/^ID impositivo/, '98-7654321'],
    [/^Alias para encontrarlo/, 'mi-alias'],
    ...extras,
  ];

  /** Con qué arrancó la última vez la pregunta que coincide: lo escrito o lo marcado. */
  function lastStart([question, answer]: Step): void {
    const of = <T extends unknown[]>(calls: T[]) => calls.filter((call) => question.test(String(call[0]))).at(-1);
    const text = of(script.askTextStep.mock.calls);
    const list = of(script.chooseStep.mock.calls);
    const many = of(script.chooseManyStep.mock.calls);

    if (text) {
      expect(String(text[1]?.previousAnswer).replace(/\D/g, '') || text[1]?.previousAnswer).toBe(
        String(answer).replace(/\D/g, '') || answer,
      );
    } else if (many) {
      expect(many[2]).toHaveLength((answer as string[]).length);
    } else {
      const [, choices, marked] = list ?? [];
      const choice = (choices as ReadonlyArray<Choice<unknown>>).find((item) => item.value === marked);

      expect(choice?.name).toContain(answer);
    }
  }

  async function escapeAt(path: readonly Step[], index: number): Promise<void> {
    const [question] = path[index] as Step;

    await walk([...start, ...path.slice(0, index), [question, BACK], ...path.slice(index - 1), ...toMenu]);
    lastStart(path[index - 1] as Step);
    expect(await savedClients()).toHaveLength(1);
    expect(await savedClient('mi-alias')).toMatchObject({ notas: 'Paga a 30 días', telefono: '11 4444-5555' });
  }

  const questions = [
    ['el número', 1],
    ['la razón social', 2],
    ['el alias', 3],
    ['"¿Agregás más datos?"', 4],
    ['"¿Qué datos agregás?"', 5],
    ['el primer dato', 6],
    ['el segundo dato', 7],
  ] as const;

  describe.each([
    ['CUIT', '30-71222222-7'],
    ['DNI', '12345678'],
    ['CUIL', '20-11111111-2'],
  ] as const)('con %s', (kind, number) => {
    it.each(questions)('en %s vuelve a la anterior', async (_name, index) => {
      await escapeAt(localPath(kind, number), index);
    });
  });

  describe('del exterior', () => {
    it.each([
      ['el nombre', 1],
      ['el país', 2],
      ['el CUIT del país', 3],
      ['el ID impositivo', 4],
      ['el alias', 5],
      ['"¿Agregás más datos?"', 6],
      ['"¿Qué datos agregás?"', 7],
      ['el primer dato', 8],
      ['el segundo dato', 9],
    ] as const)('en %s vuelve a la anterior', async (_name, index) => {
      await escapeAt(foreignPath, index);
    });
  });

  it('en la primera pregunta sale al menú Clientes', async () => {
    await walk([...start, [DOCUMENT, BACK], ...toMenu]);

    expect(await savedClients()).toHaveLength(0);
  });

  it('en "¿Qué querés corregir?" vuelve a la última pregunta y lo ya corregido se conserva', async () => {
    await walk([
      ...start,
      [DOCUMENT, 'Del exterior'],
      [/^Nombre o razón social del cliente del exterior/, 'Globex Corp.'],
      [/^País/, 'Narnia'],
      [/^CUIT del país/, '123'],
      [/^ID impositivo/, '98-7654321'],
      [/^Alias/, 'mi-alias'],
      [MORE, 'No'],
      [/^¿Qué querés corregir\?/, 'CUIT del país'],
      [/^CUIT del país/, ''],
      // Guardar falla de nuevo por el país: lo del CUIT del país ya quedó corregido.
      [/^¿Qué querés corregir\?/, 'Guardar'],
      [/^¿Qué querés corregir\?/, BACK],
      [MORE, BACK],
      [/^Alias/, KEEP],
      [MORE, BACK],
      [/^Alias/, KEEP],
      [MORE, 'No'],
      [/^¿Qué querés corregir\?/, 'País'],
      [/^País/, '212'],
      [/^¿Qué querés corregir\?/, 'Guardar'],
      ...toMenu,
    ]);

    expect(await savedClient('mi-alias')).toMatchObject({ idImpositivo: '98-7654321', pais: 212 });
    expect((await savedClient('mi-alias'))?.cuitPais).toBeUndefined();
  });

  it('volver y cambiar el CUIT no deja nada del padrón del anterior', async () => {
    session.environment = 'produccion';
    getTaxpayer.mockImplementation(async (cuit) => (cuit === ACME_TAXPAYER.cuit ? ACME_TAXPAYER : null));

    await walk([
      ...start,
      [DOCUMENT, 'CUIT'],
      [/^CUIT del cliente/, '30-71222222-7'],
      [/^Alias/, KEEP],
      [MORE, 'Sí, agregar más datos'],
      // El domicilio arranca con el del padrón: se acepta y después se vuelve hasta el número.
      [EXTRAS, ['Domicilio', 'Notas']],
      [/^Domicilio/, KEEP],
      [/^Notas/, BACK],
      [/^Domicilio/, BACK],
      [EXTRAS, BACK],
      [MORE, BACK],
      [/^Alias/, BACK],
      [/^CUIT del cliente/, '30-70996581-2'],
      [/^Razón social o nombre/, 'Otro S.A.'],
      [/^Alias/, KEEP],
      [MORE, 'Sí, agregar más datos'],
      [EXTRAS, ['Domicilio']],
      [/^Domicilio/, KEEP],
      ...toMenu,
    ]);

    const saved = await savedClientByDocument('30709965812');

    expect(saved).toMatchObject({ alias: 'otro-sa', nombre: 'Otro S.A.' });
    expect(saved?.domicilio).toBeUndefined();
    expect(saved?.condicionIva).toBeUndefined();
  });

  it('volver y pasar del exterior a CUIT no deja el país ni lo cargado', async () => {
    await walk([
      ...start,
      ...foreignPath.slice(0, 7),
      [EXTRAS, BACK],
      [MORE, BACK],
      [/^Alias/, BACK],
      [/^ID impositivo/, BACK],
      [/^CUIT del país/, BACK],
      [/^País/, BACK],
      [/^Nombre o razón social del cliente del exterior/, BACK],
      [DOCUMENT, 'CUIT'],
      [/^CUIT del cliente/, '30-71222222-7'],
      [/^Razón social o nombre/, ''],
      [/^Alias/, ''],
      [MORE, 'No'],
      ...toMenu,
    ]);

    const saved = await savedClientByDocument('30712222227');

    expect(saved?.pais).toBeUndefined();
    expect(saved?.cuitPais).toBeUndefined();
    expect(saved?.idImpositivo).toBeUndefined();
    expect(saved?.nombre).toBeUndefined();
  });

  it('cambiar el país olvida el CUIT del país que se había escrito', async () => {
    await walk([
      ...start,
      ...foreignPath.slice(0, 4),
      [/^ID impositivo/, BACK],
      [/^CUIT del país/, BACK],
      [/^País/, '200'],
      [/^CUIT del país/, KEEP],
      [/^ID impositivo/, '98-7654321'],
      [/^Alias/, 'mi-alias'],
      [MORE, 'No'],
      [/^¿Qué querés corregir\?/, BACK],
      [MORE, BACK],
      [/^Alias/, BACK],
      [/^ID impositivo/, BACK],
      [/^CUIT del país/, BACK],
      [/^País/, BACK],
      [/^Nombre o razón social del cliente del exterior/, BACK],
      [DOCUMENT, BACK],
      ...toMenu,
    ]);

    const starts = script.askTextStep.mock.calls
      .filter(([message]) => /^CUIT del país/.test(message))
      .map(([, options]) => options?.previousAnswer);

    // La primera vez, al volver desde el ID impositivo y con el país ya cambiado.
    expect(starts.slice(0, 3)).toEqual([undefined, '55000000018', undefined]);
  });
});
