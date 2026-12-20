import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import { BACK } from '../../../modules/interactive/wizard';
import type { Taxpayer } from '../../../modules/padron/padron';
import { stripAnsi } from '../../../ui';
import { runClientsMenu } from '../clients.flow';

import {
  ACME,
  ACME_US,
  isScriptError,
  JUAN,
  savedClient,
  savedClientByDocument,
  savedClients,
  seedClients,
} from './saved-clients.fixture';
import { createScreens, recordFlow, withoutTerminal } from './screens';
import { createBillingSession } from './screens.fixtures';
import type { ScriptedAnswer } from './script';

/**
 * Clientes › Agregar en el asistente con un cliente que ya está guardado (mismo CUIT, o del exterior con el mismo país
 * y el mismo ID impositivo): en vez de abrir su ficha o de guardarlo duplicado, dice que ya está, muestra el guardado y
 * el nuevo con lo distinto y deja elegir, como `arcli clientes agregar` en una terminal
 * (src/cli/commands/__tests__/clientes.agregar-existente.test.ts). El menú Clientes de verdad, con un guion estricto y
 * la base de SQLite en una carpeta temporal. Datos ficticios.
 *
 * Con un CUIT ya guardado (decidido el 20/12): apenas se escribe, se compara lo guardado con lo que trae el padrón para
 * ese CUIT. Sin padrón (testing, un DNI, el padrón que no responde) no hay con qué comparar: lo dice y ofrece editar el
 * guardado o dejarlo. Uno del exterior se compara al final, con el país y el nombre o el ID impositivo ya cargados.
 *
 * Lo que estos tests suponen y el pedido no fija:
 * - La pregunta termina en "actualizarlo?", con "Sí, actualizarlo", "Elegir qué datos" y "No, dejarlo"; "Elegir qué
 *   datos" pregunta algo que nombra "datos", con una opción por dato que empieza con su nombre.
 * - Después, vuelve al menú Clientes, como después de agregar.
 */

let screens = createScreens([]);

/** El entorno de la config y el padrón: en producción, el asistente consulta el padrón al escribir un CUIT. */
const arca = vi.hoisted(() => ({ environment: 'testing' as ArcliEnvironment }));
const getTaxpayer = vi.hoisted(() => vi.fn<(cuit: number) => Promise<null | Taxpayer>>());

vi.mock('../../../services/arca/arca-padron.gateway', () => ({
  ArcaPadronGateway: class {
    public getTaxpayer = getTaxpayer;
  },
}));

vi.mock('../../version', () => ({ CLI_VERSION: '2.7.0' }));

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
  confirm: (...args: Parameters<typeof screens.prompts.confirm>) => screens.prompts.confirm(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
  isPromptCancellation: () => false,
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public changeValues() {}
    public getConfig() {
      return { ...createBillingSession().runtime.config, consultarPadron: true, entornoPorDefecto: arca.environment };
    }
  },
}));

vi.mock('../session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session')>()),
  createInteractiveSession: () => createBillingSession(),
}));

/** La tabla de países de WSFEX, para el nombre del país de los del exterior: cuántas veces se pide. */
const getDestinationCountries = vi.hoisted(() => vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]));

vi.mock('../../export-voucher-gateway', () => ({ createExportVoucherGateway: () => ({ getDestinationCountries }) }));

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

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const MENU = /^¿Qué querés hacer con tus clientes\?/;
/**
 * La pregunta de qué hacer con el que ya está. Es la misma con padrón (las tres opciones) y sin él (editar o dejarlo):
 * lo que cambia son las opciones, que cada test mira.
 */
const UPDATE = /^¿Querés actualizarlo\?/;
/** Las opciones con algo para comparar, y sin padrón. */
const THREE_OPTIONS = [
  expect.stringMatching(/^(\S+ )?Sí, actualizarlo/),
  expect.stringMatching(/^(\S+ )?Elegir qué datos/),
  expect.stringMatching(/^(\S+ )?No, dejarlo/),
];
const EDIT_OR_LEAVE_OPTIONS = [
  expect.stringMatching(/^(\S+ )?Editar el cliente guardado$/),
  expect.stringMatching(/^(\S+ )?No, dejarlo como está$/),
];
const WHICH = /^¿Qué datos actualizamos\?/;

/** Lo que trae el padrón para el CUIT de ACME: otra razón social y otro domicilio, la misma condición. */
const ACME_TAXPAYER: Taxpayer = {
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
};

const EDIT_LIST = /^¿Qué (querés )?(modificar|cambiar|cambiamos)/;

/**
 * Agregar el CUIT de ACME, que ya está: apenas se escribe, la pregunta de qué hacer, que contesta `answer`; después, lo
 * que siga (`then`) y Esc en el menú.
 */
const addAcmeAgain = (answer: ScriptedAnswer, then: Steps = []): Steps => [
  [MENU, 'Agregar'],
  [/documento/, 'CUIT'],
  [/^CUIT del cliente/, '30-71222222-7'],
  [UPDATE, answer],
  ...then,
  [MENU, BACK],
];

let directory = '';

async function walk(steps: Steps): Promise<string> {
  screens = createScreens(steps);
  await recordFlow(screens, () => runClientsMenu({}));
  expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return stripAnsi(screens.transcript()).replace(/\s+/g, ' ');
}

/** Las opciones de la primera vez que se preguntó `message` (anclada con `^`), sin color. */
function optionsOf(message: RegExp): string[] {
  if (!message.source.startsWith('^')) {
    throw new Error(`optionsOf necesita una pregunta anclada: ${message}`);
  }

  const call = screens.script.chooseStep.mock.calls.find(([asked]) => message.test(stripAnsi(asked)));

  return (call?.[1] ?? []).flatMap((choice) =>
    'name' in choice && typeof choice.name === 'string' ? [stripAnsi(choice.name)] : [],
  );
}

let restoreTerminal: () => void;

beforeAll(() => {
  restoreTerminal = withoutTerminal();
});

afterAll(() => {
  restoreTerminal();
});

beforeEach(() => {
  arca.environment = 'produccion';
  getTaxpayer.mockReset();
  getTaxpayer.mockResolvedValue(ACME_TAXPAYER);
  directory = mkdtempSync(join(tmpdir(), 'arcli-cliente-existente-'));
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  vi.stubEnv('NO_COLOR', '1');
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(directory, { force: true, recursive: true });
});

describe('Clientes › Agregar con un CUIT ya guardado, con el padrón', () => {
  it('apenas se escribe el CUIT, dice que ya está, muestra lo guardado y lo del padrón, y las tres opciones', async () => {
    await seedClients(ACME);

    const written = await walk(addAcmeAgain('No, dejarlo'));

    expect(getTaxpayer).toHaveBeenCalledWith(30712222227);
    expect(written).toContain('Ese cliente ya está guardado como ACME S.A.');
    expect(written).toContain('Av. Siempreviva 742, CABA');
    expect(written).toContain('Av. Corrientes 1000, CABA');
    expect(written).toContain('ACME Argentina S.A.');
    // Lo nuevo viene de ARCA, y se dice.
    expect(written).toContain('Padrón de ARCA');
    expect(optionsOf(UPDATE)).toEqual(THREE_OPTIONS);
  });

  it('"Sí, actualizarlo": el guardado queda con lo del padrón y conserva lo que el padrón no trae', async () => {
    await seedClients(ACME);

    const written = await walk(addAcmeAgain('Sí, actualizarlo'));

    expect(written).toMatch(/GUARDADO/);
    expect(await savedClientByDocument('30712222227')).toMatchObject({
      alias: 'acme',
      domicilio: 'Av. Corrientes 1000, CABA',
      emails: ['compras@acme.example'],
      nombre: 'ACME Argentina S.A.',
      // Como al agregar con el padrón: cuándo se consultó.
      padronConsultadoEl: expect.any(String),
      telefono: '11 4444-5555',
    });
    expect(await savedClients()).toHaveLength(1);
  });

  it('"Elegir qué datos": pasa solo lo marcado', async () => {
    await seedClients(ACME);
    await walk(addAcmeAgain('Elegir qué datos', [[WHICH, ['Domicilio']]]));

    expect(await savedClientByDocument('30712222227')).toMatchObject({
      domicilio: 'Av. Corrientes 1000, CABA',
      nombre: 'ACME S.A.',
    });
  });

  it('"No, dejarlo": no cambia nada y lo dice', async () => {
    await seedClients(ACME);

    const before = await savedClientByDocument('30712222227');
    const written = await walk(addAcmeAgain('No, dejarlo'));

    expect(written).toContain('No se cambió nada.');
    expect(await savedClientByDocument('30712222227')).toEqual(before);
    expect(await savedClients()).toHaveLength(1);
  });

  it('Esc en "¿Querés actualizarlo?" es "No": no cambia nada y vuelve al menú', async () => {
    await seedClients(ACME);

    const before = await savedClientByDocument('30712222227');
    const written = await walk(addAcmeAgain(BACK));

    expect(written).toContain('No se cambió nada.');
    expect(await savedClientByDocument('30712222227')).toEqual(before);
  });

  it('Esc en "¿Qué datos actualizamos?" vuelve a las tres opciones', async () => {
    await seedClients(ACME);
    await walk(
      addAcmeAgain('Elegir qué datos', [
        [WHICH, BACK],
        [UPDATE, 'Sí, actualizarlo'],
      ]),
    );

    expect(screens.script.chooseStep.mock.calls.filter(([asked]) => UPDATE.test(stripAnsi(asked)))).toHaveLength(2);
    expect(await savedClientByDocument('30712222227')).toMatchObject({ domicilio: 'Av. Corrientes 1000, CABA' });
  });

  it('"Elegir qué datos" sin marcar ninguno: no se cambió nada', async () => {
    await seedClients(ACME);

    const before = await savedClientByDocument('30712222227');
    const written = await walk(addAcmeAgain('Elegir qué datos', [[WHICH, []]]));

    expect(written).toContain('No se cambió nada.');
    expect(await savedClientByDocument('30712222227')).toEqual(before);
  });

  it('si el padrón trae lo mismo que lo guardado, lo dice y vuelve al menú sin preguntar', async () => {
    await seedClients(ACME);
    getTaxpayer.mockResolvedValue({ ...ACME_TAXPAYER, address: ACME.domicilio ?? null, name: 'ACME S.A.' });

    const written = await walk([
      [MENU, 'Agregar'],
      [/documento/, 'CUIT'],
      [/^CUIT del cliente/, '30-71222222-7'],
      [MENU, BACK],
    ]);

    expect(written).toContain('ACME S.A.');
    expect(written).toMatch(/Los datos coinciden con los .*guardados\./);
    expect(screens.script.chooseStep.mock.calls.some(([asked]) => UPDATE.test(stripAnsi(asked)))).toBe(false);
  });
});

describe('Clientes › Agregar con un documento ya guardado, sin padrón con qué comparar', () => {
  /** Agregar el documento, que ya está, y contestar el aviso de editar o dejarlo con `answer`. */
  const addSaved = (kind: string, number: string, answer: string, then: Steps = []): Steps => [
    [MENU, 'Agregar'],
    [/documento/, kind],
    [new RegExp(`^${kind} del cliente`), number],
    [UPDATE, answer],
    ...then,
    [MENU, BACK],
  ];

  it('en testing: lo dice, ofrece editar el guardado o dejarlo, y "No" no cambia nada', async () => {
    arca.environment = 'testing';
    await seedClients(ACME);

    const before = await savedClientByDocument('30712222227');
    const written = await walk(addSaved('CUIT', '30-71222222-7', 'No, dejarlo como está'));

    expect(getTaxpayer).not.toHaveBeenCalled();
    expect(written).toContain('Ese cliente ya está guardado como ACME S.A.');
    expect(optionsOf(UPDATE)).toEqual(EDIT_OR_LEAVE_OPTIONS);
    // En testing no se consultó: no hay un "por qué" del padrón.
    expect(written).not.toContain('padrón de ARCA');
    expect(written).toContain('No se cambió nada.');
    expect(await savedClientByDocument('30712222227')).toEqual(before);
  });

  it('"Editar el cliente guardado" abre Editar con sus datos y guarda lo cambiado', async () => {
    arca.environment = 'testing';
    await seedClients(ACME);

    const written = await walk(
      addSaved('CUIT', '30-71222222-7', 'Editar el cliente guardado', [
        [EDIT_LIST, 'Teléfono'],
        [/^Teléfono/, '11 5555-6666'],
        [EDIT_LIST, 'Listo'],
      ]),
    );

    expect(written).toMatch(/GUARDADO/);
    expect(await savedClientByDocument('30712222227')).toMatchObject({
      domicilio: ACME.domicilio,
      telefono: '11 5555-6666',
    });
  });

  it('si el padrón no responde, lo mismo: editar el guardado o dejarlo', async () => {
    await seedClients(ACME);
    getTaxpayer.mockRejectedValue(new Error('el padrón no responde'));

    const written = await walk(addSaved('CUIT', '30-71222222-7', 'No, dejarlo como está'));

    expect(getTaxpayer).toHaveBeenCalled();
    expect(written).toContain('No se pudo consultar el padrón de ARCA (el padrón no responde): no podemos comparar.');
    expect(optionsOf(UPDATE)).toEqual(EDIT_OR_LEAVE_OPTIONS);
    expect(await savedClients()).toHaveLength(1);
  });

  it('si el padrón no tiene ese CUIT, lo dice: no podemos comparar', async () => {
    await seedClients(ACME);
    getTaxpayer.mockResolvedValue(null);

    const written = await walk(addSaved('CUIT', '30-71222222-7', 'No, dejarlo como está'));

    expect(written).toContain('El padrón de ARCA no tiene el CUIT 30-71222222-7: no podemos comparar.');
    expect(optionsOf(UPDATE)).toEqual(EDIT_OR_LEAVE_OPTIONS);
  });

  it('con un DNI ya guardado, sin padrón: editar el guardado o dejarlo', async () => {
    await seedClients(JUAN);

    const written = await walk(addSaved('DNI', '12345678', 'No, dejarlo como está'));

    expect(getTaxpayer).not.toHaveBeenCalled();
    expect(written).toContain('Ese cliente ya está guardado como Juan Pérez.');
    expect(optionsOf(UPDATE)).toEqual(EDIT_OR_LEAVE_OPTIONS);
  });
});

describe('Clientes › Agregar con uno del exterior ya guardado', () => {
  it('el mismo país y el mismo ID impositivo, escrito sin guion: lo compara y no lo duplica', async () => {
    await seedClients(ACME_US);

    const written = await walk([
      [MENU, 'Agregar'],
      [/documento/, 'Del exterior'],
      [/^Nombre o razón social del cliente del exterior/, 'ACME LLC'],
      [/^País/, '212'],
      [/^CUIT del país/, ''],
      [/^ID impositivo/, '12 3456789'],
      [/^Alias/, ''],
      [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
      [/^¿Qué datos agregás\?/, ['Teléfono']],
      [/^Teléfono/, '+1 305 555 0100'],
      [UPDATE, 'Sí, actualizarlo'],
      [MENU, BACK],
    ]);

    expect(written).toContain('Ese cliente ya está guardado como ACME LLC.');
    expect(await savedClients()).toHaveLength(1);
    expect(await savedClient('acme-us')).toMatchObject({ telefono: '+1 305 555 0100' });
  });

  it('con el alias del mismo cliente guardado: no lo rechaza, lo compara', async () => {
    await seedClients(ACME_US);

    await walk([
      [MENU, 'Agregar'],
      [/documento/, 'Del exterior'],
      [/^Nombre o razón social del cliente del exterior/, 'ACME LLC'],
      [/^País/, '212'],
      [/^CUIT del país/, ''],
      [/^ID impositivo/, '12-3456789'],
      [/^Alias/, 'acme-us'],
      [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
      [/^¿Qué datos agregás\?/, ['Teléfono']],
      [/^Teléfono/, '+1 305 555 0100'],
      [UPDATE, 'Sí, actualizarlo'],
      [MENU, BACK],
    ]);

    expect(await savedClients()).toHaveLength(1);
    expect(await savedClient('acme-us')).toMatchObject({ telefono: '+1 305 555 0100' });
  });

  it('un país que no existe se corrige en "¿Qué querés corregir?" y recién ahí resulta guardado: lo compara', async () => {
    await seedClients(ACME_US);
    getDestinationCountries.mockClear();

    const written = await walk([
      [MENU, 'Agregar'],
      [/documento/, 'Del exterior'],
      [/^Nombre o razón social del cliente del exterior/, 'ACME LLC'],
      [/^País/, 'Narnia'],
      [/^CUIT del país/, ''],
      [/^ID impositivo/, '12-3456789'],
      [/^Alias/, ''],
      [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
      [/^¿Qué datos agregás\?/, ['Teléfono']],
      [/^Teléfono/, '+1 305 555 0100'],
      [/^¿Qué querés corregir\?/, 'País'],
      [/^País/, 'Estados Unidos'],
      [/^¿Qué querés corregir\?/, 'Guardar'],
      [UPDATE, 'No, dejarlo'],
      [MENU, BACK],
    ]);

    expect(written).toContain('El país de destino "Narnia" no existe');
    expect(written).toContain('Ese cliente ya está guardado como ACME LLC.');
    expect(await savedClients()).toHaveLength(1);
    // Una vez por Agregar, aunque se busque dos veces.
    expect(getDestinationCountries).toHaveBeenCalledTimes(1);
  });
});
