import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import type { ClientData } from '../../../modules/clients/client-store';
import { BACK } from '../../../modules/interactive/wizard';
import type { Taxpayer } from '../../../modules/padron/padron';
import { noticePanel } from '../../../ui';
import { clientCandidatesEmptyText } from '../client-from-vouchers.presenter';
import { runClientsMenu } from '../clients.flow';
import { runInvoiceFlow } from '../invoice.flow';

import {
  ACME,
  ACME_US,
  COOP,
  JUAN,
  savedClientByDocument,
  savedClients,
  seedClients,
  seedVoucherRecords,
  seedVoucherRecordsIn,
} from './saved-clients.fixture';
import { createScreens, expectScreens, recordFlow, withoutTerminal } from './screens';
import { createBillingSession, NOW } from './screens.fixtures';
import type { ScriptedAnswer } from './script';

/**
 * Golden de pantallas de los clientes guardados en el asistente (CLIENTES-1 PR 4), con el mecanismo de
 * `screens.golden.test.ts`: el menú Clientes (buscar, la ficha, agregar, editar, eliminar) y "Cliente guardado" en la
 * factura, con el comando equivalente con `--cliente`. La base de clientes es de SQLite de verdad, en una carpeta
 * temporal, sin color y con la hora fija. Los últimos, a 72 y a 40 columnas (este, en ASCII). Para regenerarlos a
 * propósito, `bun run test <archivo> -u` y revisar el diff.
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);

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
      const command = actual.buildEquivalentCommand(...args);

      screens.section('comando equivalente', command);

      return command;
    },
  };
});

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
  isPromptCancellation: (error: unknown) => error !== undefined && error === promptCancellation.error,
}));

/** Lo que cambia de la config de prueba en un test (por ejemplo, `consultarPadron`). */
const configOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public changeValues() {}
    public getConfig() {
      return createBillingSession(configOverrides.value).runtime.config;
    }
  },
}));

/** El error que cuenta como Ctrl+C en un test (sin él, ninguno). */
const promptCancellation = vi.hoisted(() => ({ error: undefined as unknown }));

/** El padrón de ARCA de los tests en producción. */
const getTaxpayer = vi.hoisted(() => vi.fn<(cuit: number) => Promise<null | Taxpayer>>());

vi.mock('../../../services/arca/arca-padron.gateway', () => ({
  ArcaPadronGateway: class {
    public getTaxpayer = getTaxpayer;
  },
}));

/** La tabla de países de WSFEX, para el nombre del país de los del exterior. */
vi.mock('../../export-voucher-gateway', () => ({
  createExportVoucherGateway: () => ({
    getDestinationCountries: async () => [{ code: 212, name: 'ESTADOS UNIDOS' }],
  }),
}));

vi.mock('../session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session')>()),
  createInteractiveSession: () => createBillingSession(),
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const MENU = /^¿Qué querés hacer con tus clientes\?/;
const LIST = /^¿Qué cliente\?/;
const ACME_ACTIONS = /^¿Qué hacemos con ACME S\.A\.\?/;

let directory = '';

/** El menú Clientes, con la config y la sesión de prueba (`createBillingSession`). */
const clientsMenu = () => runClientsMenu({});

async function golden(name: string, steps: Steps, run: () => Promise<unknown> = clientsMenu): Promise<void> {
  screens = createScreens(run === clientsMenu ? [...steps, [MENU, BACK]] : steps);
  await recordFlow(screens, run);
  await expectScreens(screens, name);
}

/** Como `golden`, con lo que fue a stderr (lo que no se guardó, los avisos) al final, en "== stderr ==". */
async function goldenWithErrors(name: string, steps: Steps): Promise<void> {
  screens = createScreens([...steps, [MENU, BACK]]);
  await recordFlow(screens, clientsMenu);

  const errors = stderrText();

  if (errors.trim() !== '') {
    screens.section('stderr', errors.trimEnd());
  }

  await expectScreens(screens, name);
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

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-clientes-golden-'));
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  vi.stubEnv('NO_COLOR', '1');
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  await seedClients(ACME, JUAN, COOP, ACME_US);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  configOverrides.value = {};
  promptCancellation.error = undefined;
  getTaxpayer.mockReset();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(directory, { force: true, recursive: true });
});

/** Lo escrito en la terminal: lo de cada "== pantalla ==", hasta la pregunta que sigue. */
function panelLines(): string[] {
  let onScreen = false;

  return screens
    .transcript()
    .split('\n')
    .filter((line) => {
      if (line.startsWith('== ') || line.startsWith('? [')) {
        onScreen = line === '== pantalla ==';

        return false;
      }

      return onScreen;
    });
}

/** Buscar a ACME, ver su ficha y volver: lo que miran los golden de ancho. */
const SEARCH_ACME: Steps = [
  [MENU, 'Buscar'],
  [LIST, 'ACME S.A.'],
  [ACME_ACTIONS, BACK],
  [LIST, BACK],
];

describe('golden de pantallas: clientes guardados en el asistente (CLIENTES-1 PR 4)', () => {
  it('buscar: la lista, la ficha con sus últimos comprobantes y qué hacer', () =>
    golden('clientes/buscar-y-ficha', SEARCH_ACME));

  it('agregar en testing: documento, nombre, alias propuesto y un dato más', () =>
    golden('clientes/agregar', [
      [MENU, 'Agregar'],
      [/documento/, 'CUIT'],
      [/^CUIT del cliente/, '20-20179706-4'],
      [/^Razón social/, 'Empresa de Ejemplo SRL'],
      [/^Alias/, ''],
      [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
      [/^¿Qué datos agregás\?/, ['Teléfono']],
      [/^Teléfono/, '11 4444-0000'],
    ]));

  it('editar: los datos con su valor, el cambiado y "Listo"', () =>
    golden('clientes/editar', [
      [MENU, 'Buscar'],
      [LIST, 'ACME S.A.'],
      [ACME_ACTIONS, 'Editar'],
      [/^¿Qué querés modificar\?/, 'Teléfono'],
      [/^Teléfono/, '11 5555-6666'],
      [/^¿Qué querés modificar\?/, 'Listo'],
      [ACME_ACTIONS, BACK],
      [LIST, BACK],
    ]));

  it('eliminar: qué pasa con lo emitido, la pregunta que arranca en "No" y la lista sin él', () =>
    golden('clientes/eliminar', [
      [MENU, 'Buscar'],
      [LIST, 'Juan Pérez'],
      [/^¿Qué hacemos con Juan Pérez\?/, 'Eliminar'],
      [/^¿Lo eliminamos\?/, 'Sí, eliminar'],
      [LIST, BACK],
    ]));

  it('"Cliente guardado" en la factura A: la regla de la condición, el elegido y --cliente', () =>
    golden(
      'clientes/factura-cliente-guardado',
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Cliente guardado'],
        [/^¿A qué cliente\?/, 'Cooperativa Exenta Ltda'],
        [/^¿A qué cliente\?/, 'ACME S.A.'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        [/Emitimos/, 'No, dejar sin emitir'],
      ],
      () => runInvoiceFlow(createBillingSession()),
    ));

  it('a 72 columnas', async () => {
    process.stdout.columns = 72;

    try {
      await golden('clientes/72-columnas', SEARCH_ACME);
    } finally {
      process.stdout.columns = undefined as never;
    }

    expect(panelLines().filter((line) => line.length > 72)).toEqual([]);
  });

  it('a 40 columnas, sin color y en ASCII: ninguna línea pasa de 40 ni tiene otros símbolos', async () => {
    vi.stubEnv('ARCLI_ASCII', '1');
    process.stdout.columns = 40;

    try {
      await golden('clientes/40-columnas-ascii', SEARCH_ACME);
    } finally {
      process.stdout.columns = undefined as never;
    }

    const panels = panelLines();

    expect(panels.length).toBeGreaterThan(10);
    expect(panels.filter((line) => line.length > 40)).toEqual([]);
    // eslint-disable-next-line no-control-regex
    expect(panels.join('\n').match(/[^\u0000-\u007F¿¡áéíóúüñÁÉÍÓÚÜÑ]/g)).toBeNull();
  });
});

/** Con valores habituales de A, B y C: servicios, 10,5%, dólares, una descripción y contado. */
const LORO: ClientData = {
  alias: 'loro',
  condicionIva: 1,
  domicilio: 'Corrientes 1234, CABA',
  nombre: 'Loro Servicios SRL',
  numeroDocumento: '30546689979',
  tipoDocumento: 80,
  valoresPorDefecto: {
    abc: {
      alicuotaIva: '10.5',
      codigoMoneda: 'DOL',
      concepto: 'servicios',
      condicionVenta: 'contado',
      descripcion: 'Mantenimiento mensual del sistema de gestión',
    },
  },
};

const LORO_ACTIONS = /^¿Qué hacemos con Loro Servicios SRL\?/;

/** Buscar a Loro, ver su ficha con los valores habituales y volver. */
const SEARCH_LORO: Steps = [
  [MENU, 'Buscar'],
  [LIST, 'Loro Servicios SRL'],
  [LORO_ACTIONS, BACK],
  [LIST, BACK],
];

/** La Factura C a Loro: la alícuota habitual no va y la vista previa lo avisa. */
const LORO_INVOICE_C: Steps = [
  [/comprobante/, 'Factura C'],
  [/A quién/, 'Cliente guardado'],
  [/^¿A qué cliente\?/, 'Loro Servicios SRL'],
  [/Qué estás facturando/, 'Servicios'],
  [/Monto total en USD/, '1.000'],
  [/Agregamos/, []],
  [/Emitimos/, 'No, dejar sin emitir'],
];

describe('golden de pantallas: los valores habituales de un cliente', () => {
  beforeEach(async () => {
    await seedClients(LORO);
  });

  it('la ficha con los valores habituales', () => golden('clientes/ficha-valores-habituales', SEARCH_LORO));

  it('agregar: "Valores habituales", cuáles cargar y cada pregunta', () =>
    golden('clientes/agregar-valores-habituales', [
      [MENU, 'Agregar'],
      [/documento/, 'CUIT'],
      [/^CUIT del cliente/, '20-20179706-4'],
      [/^Razón social/, 'Empresa de Ejemplo SRL'],
      [/^Alias/, ''],
      [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
      [/^¿Qué datos agregás\?/, ['Valores habituales']],
      [/^¿Qué valores habituales cargás\?/, ['Concepto', 'Alícuota', 'Moneda', 'Condición de venta']],
      [/^Concepto habitual/, 'Productos'],
      [/^Alícuota habitual/, '10,5%'],
      [/^Moneda habitual/, '(USD)'],
      [/^Condición de venta habitual/, 'Contado'],
    ]));

  it('editar: los valores habituales aparte, con su valor, y "Borrar (queda sin cargar)"', () =>
    golden('clientes/editar-valores-habituales', [
      [MENU, 'Buscar'],
      [LIST, 'Loro Servicios SRL'],
      [LORO_ACTIONS, 'Editar'],
      [/^¿Qué querés modificar\?/, 'Moneda'],
      [/^Moneda habitual/, 'Borrar (queda sin cargar)'],
      [/^¿Qué querés modificar\?/, 'Alícuota'],
      [/^Alícuota habitual/, '21%'],
      [/^¿Qué querés modificar\?/, 'Listo'],
      [LORO_ACTIONS, BACK],
      [LIST, BACK],
    ]));

  it('la factura A arranca con sus valores habituales y el comando equivalente usa --cliente', () =>
    golden(
      'clientes/factura-valores-habituales',
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, 'Cliente guardado'],
        [/^¿A qué cliente\?/, 'Loro Servicios SRL'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total en USD/, '1.105'],
        [/Agregamos/, []],
        [/Emitimos/, 'No, dejar sin emitir'],
      ],
      () => runInvoiceFlow(createBillingSession()),
    ));

  it('a 40 columnas, sin color y en ASCII: la ficha y el aviso de la alícuota en la C', async () => {
    vi.stubEnv('ARCLI_ASCII', '1');
    process.stdout.columns = 40;

    try {
      await golden('clientes/valores-habituales-40-columnas-ascii', SEARCH_LORO);

      const sheet = panelLines();

      await golden('clientes/factura-c-valores-habituales-40-columnas-ascii', LORO_INVOICE_C, () =>
        runInvoiceFlow(createBillingSession()),
      );

      const panels = [...sheet, ...panelLines()];

      expect(panels.join('\n')).toContain('Valores habituales');
      // Con NO_COLOR (el beforeEach de este archivo), sin códigos de color en lo escrito.
      expect(process.env.NO_COLOR).toBe('1');
      // eslint-disable-next-line no-control-regex
      expect(screens.transcript()).not.toMatch(/\u001B\[/);
      // El comando equivalente no se parte, para copiarlo entero.
      expect(panels.filter((line) => line.length > 40 && !line.startsWith('| arcli '))).toEqual([]);
      // eslint-disable-next-line no-control-regex
      expect(panels.join('\n').match(/[^\u0000-\u007F¿¡áéíóúüñÁÉÍÓÚÜÑ]/g)).toBeNull();
    } finally {
      process.stdout.columns = undefined as never;
    }
  });
});

/*
 * "Agregar desde tus comprobantes": los receptores de los comprobantes guardados de testing que todavía no son
 * clientes, del que tiene más comprobantes al que tiene menos, y guardar solo los elegidos con los datos de su último
 * comprobante. Los clientes del `beforeEach` (ACME, Juan, la cooperativa y ACME LLC) ya están guardados.
 */

const FROM_VOUCHERS = 'Agregar desde tus comprobantes';
const CANDIDATES = /^¿A cuáles agregamos como clientes\?/;

/** Panadería: tres comprobantes, el último una Factura A con su condición, nombre y domicilio. */
const PANADERIA = { receptorNumeroDocumento: '30700000008', receptorTipoDocumento: 80 } as const;

/** Lo de los comprobantes: ACME (ya cliente), Panadería, una persona con DNI, una E a Globex y consumidores finales. */
async function seedReceivers(): Promise<void> {
  await seedVoucherRecords(
    { ...PANADERIA, fecha: '2026-11-02', receptorNombre: 'Panaderia La Espiga' },
    { ...PANADERIA, fecha: '2026-11-15' },
    {
      ...PANADERIA,
      fecha: '2026-12-01',
      receptorCondicionIva: 1,
      receptorDomicilio: 'Mitre 450, Quilmes',
      receptorNombre: 'Panadería La Espiga SRL',
      tipo: 1,
    },
    { fecha: '2026-11-20', receptorNumeroDocumento: ACME.numeroDocumento, receptorTipoDocumento: 80 },
    {
      fecha: '2026-11-25',
      receptorCondicionIva: 5,
      receptorNombre: 'María López',
      receptorNumeroDocumento: '23456789',
      receptorTipoDocumento: 96,
      tipo: 6,
    },
    ...['2026-11-05', '2026-11-28'].map((fecha) => ({
      fecha,
      receptorDomicilio: 'Av. Principal 1, Ciudad',
      receptorIdImpositivo: 'GX-1',
      receptorNombre: 'Globex Corp.',
      receptorPais: 212,
      servicio: 'wsfex',
      tipo: 19,
    })),
    ...[1, 2, 3, 4].map(() => ({ receptorCondicionIva: 5, receptorNumeroDocumento: '0', receptorTipoDocumento: 99 })),
  );
}

/** Lo que fue a stderr: el panel de los que no se guardaron y los avisos. */
function stderrText(): string {
  return vi
    .mocked(process.stderr.write)
    .mock.calls.map(([chunk]) => String(chunk))
    .join('');
}

describe('golden de pantallas: agregar clientes desde tus comprobantes', () => {
  it('la lista por cantidad, sin los que ya son clientes; guarda solo los elegidos con los datos del último', async () => {
    await seedReceivers();
    await goldenWithErrors('clientes/desde-comprobantes', [
      [MENU, FROM_VOUCHERS],
      [CANDIDATES, ['Panadería La Espiga SRL', 'Globex Corp.']],
      [/^¿Guardamos a los 2 como clientes\?/, 'Sí, guardarlos'],
    ]);

    expect(await savedClientByDocument('30700000008')).toMatchObject({
      condicionIva: 1,
      domicilio: 'Mitre 450, Quilmes',
      nombre: 'Panadería La Espiga SRL',
      tipoDocumento: 80,
    });
    expect(await savedClientByDocument('23456789')).toBeUndefined();
    // El del exterior, con el nombre del país: la ficha no dice "212 (código de ARCA)".
    expect((await savedClients()).find((client) => client.nombre === 'Globex Corp.')).toMatchObject({
      extras: { 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' } },
      pais: 212,
    });
    expect(stderrText()).toBe('');
  });

  it('"No, volver a la lista" vuelve con lo marcado; sin elegir ninguno, no se guarda nada', async () => {
    await seedReceivers();
    await goldenWithErrors('clientes/desde-comprobantes-ninguno', [
      [MENU, FROM_VOUCHERS],
      [CANDIDATES, ['María López']],
      [/^¿Guardamos a María López como cliente\?/, 'No, volver a la lista'],
      [CANDIDATES, []],
    ]);

    expect(screens.transcript()).toContain('No elegiste ninguno: no se guardó nada.');
    expect(await savedClientByDocument('23456789')).toBeUndefined();
    expect(await savedClientByDocument('30700000008')).toBeUndefined();
  });

  it('sin comprobantes guardados, lo dice en lugar de una lista vacía', async () => {
    await seedVoucherRecords({ receptorCondicionIva: 5, receptorNumeroDocumento: '0', receptorTipoDocumento: 99 });
    await goldenWithErrors('clientes/desde-comprobantes-sin-comprobantes', [[MENU, FROM_VOUCHERS]]);

    expect(screens.transcript()).not.toContain('¿A cuáles agregamos');
  });

  // El aviso gris de toda lista vacía (design system, "Un tipo, un componente"); el golden de arriba es sin color.
  it('sin comprobantes guardados, el aviso sale en gris', async () => {
    vi.unstubAllEnvs();
    vi.stubEnv('FORCE_COLOR', '1');
    await seedVoucherRecords({ receptorCondicionIva: 5, receptorNumeroDocumento: '0', receptorTipoDocumento: 99 });

    let output = '';

    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      output += String(chunk);

      return true;
    });
    screens = createScreens([
      [MENU, FROM_VOUCHERS],
      [MENU, BACK],
    ]);
    await clientsMenu();

    expect(output).toContain(noticePanel(clientCandidatesEmptyText('none', 'testing'), 'muted'));
  });

  it('con todos ya como clientes, lo dice en lugar de una lista vacía', async () => {
    await seedVoucherRecords(
      { receptorNumeroDocumento: ACME.numeroDocumento, receptorTipoDocumento: 80 },
      { receptorNumeroDocumento: JUAN.numeroDocumento, receptorTipoDocumento: 96 },
    );
    await goldenWithErrors('clientes/desde-comprobantes-todos-guardados', [[MENU, FROM_VOUCHERS]]);

    expect(screens.transcript()).not.toContain('¿A cuáles agregamos');
  });

  it('uno que no se puede guardar sale con su motivo y no corta a los demás; el aviso del padrón, una vez', async () => {
    // En testing con `consultarPadron`: el aviso de que no se consulta es el mismo para cada CUIT.
    configOverrides.value = { consultarPadron: true };
    await seedReceivers();
    // Un CUIT con el dígito verificador mal: la agenda no lo acepta.
    await seedVoucherRecords(
      ...[1, 2, 3, 4, 5].map(() => ({
        receptorNombre: 'Mal Cargado SA',
        receptorNumeroDocumento: '30700000009',
        receptorTipoDocumento: 80,
      })),
      { receptorNombre: 'Empresa de Ejemplo SRL', receptorNumeroDocumento: '20201797064', receptorTipoDocumento: 80 },
    );
    await goldenWithErrors('clientes/desde-comprobantes-con-fallas', [
      [MENU, FROM_VOUCHERS],
      [CANDIDATES, ['Mal Cargado SA', 'Panadería La Espiga SRL', 'Empresa de Ejemplo SRL']],
      [/^¿Guardamos a los 3 como clientes\?/, 'Sí, guardarlos'],
    ]);

    const errors = stderrText();

    expect(await savedClientByDocument('30700000008')).toBeDefined();
    expect(await savedClientByDocument('20201797064')).toBeDefined();
    expect(await savedClientByDocument('30700000009')).toBeUndefined();
    expect(errors).toContain('Mal Cargado SA: el CUIT 30700000009 no es válido');
    // En el asistente no se nombran flags.
    expect(errors).not.toContain('`--');
    expect(errors.split('En testing no se consulta el padrón').length - 1).toBe(1);
  });

  it('a 40 columnas, sin color y en ASCII: la lista y lo guardado no pasan de 40', async () => {
    vi.stubEnv('ARCLI_ASCII', '1');
    process.stdout.columns = 40;
    await seedReceivers();

    try {
      await goldenWithErrors('clientes/desde-comprobantes-40-columnas-ascii', [
        [MENU, FROM_VOUCHERS],
        [CANDIDATES, ['Panadería La Espiga SRL', 'Globex Corp.']],
        [/^¿Guardamos a los 2 como clientes\?/, 'Sí, guardarlos'],
      ]);
    } finally {
      process.stdout.columns = undefined as never;
    }

    const panels = panelLines();

    expect(panels.length).toBeGreaterThan(3);
    expect(panels.filter((line) => line.length > 40)).toEqual([]);
    // eslint-disable-next-line no-control-regex
    expect(panels.join('\n').match(/[^\u0000-\u007F¿¡áéíóúüñÁÉÍÓÚÜÑ]/g)).toBeNull();
  });
});

/** Tres receptores con CUIT que todavía no son clientes, uno por empresa. */
const THREE_CUITS = [
  ['30700000008', 'Panadería La Espiga SRL'],
  ['20201797064', 'Empresa de Ejemplo SRL'],
  ['20111111112', 'Estudio Contable Uno'],
] as const;

async function seedThreeCuits(): Promise<void> {
  await seedVoucherRecordsIn(
    'produccion',
    ...THREE_CUITS.map(([receptorNumeroDocumento, receptorNombre]) => ({
      receptorNombre,
      receptorNumeroDocumento,
      receptorTipoDocumento: 80,
    })),
  );
}

const CHOOSE_THREE: Steps = [
  [MENU, FROM_VOUCHERS],
  [CANDIDATES, THREE_CUITS.map(([, name]) => name)],
  [/^¿Guardamos a los 3 como clientes\?/, 'Sí, guardarlos'],
];

describe('golden de pantallas: agregar un cliente que ya está guardado', () => {
  const ADD_ACME = (answer: RegExp, reply: ScriptedAnswer, then: Steps = []): Steps => [
    [MENU, 'Agregar'],
    [/documento/, 'CUIT'],
    [/^CUIT del cliente/, '30-71222222-7'],
    [answer, reply],
    ...then,
  ];

  it('en producción: lo guardado y lo del padrón lado a lado, "Elegir qué datos" y la ficha guardada', async () => {
    configOverrides.value = { consultarPadron: true, entornoPorDefecto: 'produccion' };
    getTaxpayer.mockResolvedValue({
      activities: [],
      address: 'Av. Corrientes 1000, CABA',
      cuit: 30712222227,
      ivaCondition: 'responsable-inscripto',
      keyStatus: 'ACTIVO',
      monotributoCategory: null,
      monotributoCategoryLetter: null,
      monotributoCategorySince: null,
      name: 'ACME Argentina S.A.',
      notices: [],
      personType: 'juridica',
      taxes: [],
    });
    await golden(
      'clientes/agregar-existente',
      ADD_ACME(/^¿Querés actualizarlo\?/, 'Elegir qué datos', [[/^¿Qué datos actualizamos\?/, ['Domicilio']]]),
    );
  });

  it('en testing, sin padrón con qué comparar: editar el guardado o dejarlo', () =>
    golden('clientes/agregar-existente-sin-padron', ADD_ACME(/^¿Querés actualizarlo\?/, 'No, dejarlo como está')));
});

describe('golden de pantallas: agregar desde tus comprobantes en producción, con el padrón', () => {
  beforeEach(() => {
    configOverrides.value = { consultarPadron: true, entornoPorDefecto: 'produccion' };
  });

  it('un padrón que no responde se reintenta una vez y se apaga: los tres se guardan y el aviso sale una vez, sin flags', async () => {
    getTaxpayer.mockRejectedValue(
      new AppError('ARCA no respondió a tiempo.', {
        code: 'ARCA_UNAVAILABLE',
        suggestion: 'Probá de nuevo en unos minutos, o usá `--sin-padron`.',
      }),
    );
    await seedThreeCuits();
    await goldenWithErrors('clientes/desde-comprobantes-padron-falla', CHOOSE_THREE);

    const errors = stderrText();

    expect(getTaxpayer).toHaveBeenCalledTimes(2);

    for (const [cuit] of THREE_CUITS) {
      expect(await savedClientByDocument(cuit)).toBeDefined();
    }

    expect(errors.split('No se pudo consultar el padrón de ARCA').length - 1).toBe(1);
    expect(errors).toContain('"Actualizar desde el padrón"');
    expect(errors).not.toContain('--');
    expect(errors).not.toContain('arcli ');
  });

  it('Ctrl+C a mitad del padrón: muestra los ya guardados y vuelve al menú principal', async () => {
    promptCancellation.error = new Error('Ctrl+C');
    getTaxpayer.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockRejectedValueOnce(promptCancellation.error);
    await seedThreeCuits();
    screens = createScreens(CHOOSE_THREE);

    await expect(recordFlow(screens, clientsMenu)).rejects.toBe(promptCancellation.error);
    screens.section('stderr', stderrText().trimEnd());
    await expectScreens(screens, 'clientes/desde-comprobantes-ctrl-c');

    expect(getTaxpayer).toHaveBeenCalledTimes(3);
    expect(
      (await savedClients()).filter((client) => THREE_CUITS.some(([cuit]) => cuit === client.numeroDocumento)),
    ).toHaveLength(2);
  });
});
