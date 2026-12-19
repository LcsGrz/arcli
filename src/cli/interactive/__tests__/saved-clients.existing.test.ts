import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { stripAnsi } from '../../../ui';
import { runClientsMenu } from '../clients.flow';

import {
  ACME,
  ACME_US,
  isScriptError,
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
 * Lo que estos tests suponen y el pedido no fija:
 * - Con un CUIT ya guardado se siguen pidiendo los datos (razón social, alias, "¿Agregás más datos?") y la comparación
 *   va al final, como con uno del exterior: sin datos nuevos no hay nada que comparar.
 * - La pregunta termina en "actualizarlo?", con "Sí, actualizarlo", "Elegir qué datos" y "No, dejarlo"; "Elegir qué
 *   datos" pregunta algo que nombra "datos", con una opción por dato que empieza con su nombre.
 * - Después, vuelve al menú Clientes, como después de agregar.
 */

let screens = createScreens([]);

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
      return createBillingSession().runtime.config;
    }
  },
}));

vi.mock('../session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session')>()),
  createInteractiveSession: () => createBillingSession(),
}));

/** La tabla de países de WSFEX, para el nombre del país de los del exterior. */
vi.mock('../../export-voucher-gateway', () => ({
  createExportVoucherGateway: () => ({
    getDestinationCountries: async () => [{ code: 212, name: 'ESTADOS UNIDOS' }],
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

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const MENU = /^¿Qué querés hacer con tus clientes\?/;
/** La pregunta de qué hacer con el que ya está. */
const UPDATE = /actualizarlo\?/;

/**
 * Agregar el CUIT de ACME con otro domicilio y un teléfono nuevo (el guardado tiene "11 4444-5555"), sin alias, hasta
 * la pregunta de qué hacer, que contesta `answer`; después, lo que siga (`then`) y Esc en el menú.
 */
const addAcmeAgain = (answer: string, then: Steps = []): Steps => [
  [MENU, 'Agregar'],
  [/documento/, 'CUIT'],
  [/^CUIT del cliente/, '30-71222222-7'],
  [/^Razón social/, 'ACME S.A.'],
  [/^Alias/, ''],
  [/^¿Agregás más datos\?/, 'Sí, agregar más datos'],
  [/^¿Qué datos agregás\?/, ['Domicilio', 'Teléfono']],
  [/^Domicilio/, 'Av. Corrientes 1000, CABA'],
  [/^Teléfono/, '11 5555-6666'],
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

/** Las opciones de la pregunta de qué hacer, sin color. */
function updateOptions(): string[] {
  const call = screens.script.chooseStep.mock.calls.find(([message]) => UPDATE.test(stripAnsi(message)));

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

describe('Clientes › Agregar con un CUIT ya guardado', () => {
  it.fails('dice que ya está, muestra el guardado y el nuevo con lo distinto, y las tres opciones', async () => {
    // Tests primero: pasa a it() al implementarlo.
    await seedClients(ACME);

    const written = await walk(addAcmeAgain('No, dejarlo'));

    expect(written).toContain('Ese cliente ya está guardado como ACME S.A.');
    expect(written).toContain('Av. Siempreviva 742, CABA');
    expect(written).toContain('Av. Corrientes 1000, CABA');
    expect(written).toContain('11 4444-5555');
    expect(written).toContain('11 5555-6666');
    expect(updateOptions()).toEqual([
      expect.stringMatching(/^Sí, actualizarlo/),
      expect.stringMatching(/^Elegir qué datos/),
      expect.stringMatching(/^No, dejarlo/),
    ]);
  });

  it.fails('"Sí, actualizarlo": el guardado queda con lo nuevo y conserva lo que el nuevo no trae', async () => {
    // Tests primero: pasa a it() al implementarlo.
    await seedClients(ACME);
    await walk(addAcmeAgain('Sí, actualizarlo'));

    expect(await savedClientByDocument('30712222227')).toMatchObject({
      alias: 'acme',
      domicilio: 'Av. Corrientes 1000, CABA',
      emails: ['compras@acme.example'],
      telefono: '11 5555-6666',
    });
    expect(await savedClients()).toHaveLength(1);
  });

  it.fails('"Elegir qué datos": pasa solo lo marcado', async () => {
    // Tests primero: pasa a it() al implementarlo.
    await seedClients(ACME);
    await walk(addAcmeAgain('Elegir qué datos', [[/datos/i, ['Teléfono']]]));

    expect(await savedClientByDocument('30712222227')).toMatchObject({
      domicilio: 'Av. Siempreviva 742, CABA',
      telefono: '11 5555-6666',
    });
  });

  it.fails('"No, dejarlo": no cambia nada', async () => {
    // Tests primero: pasa a it() al implementarlo.
    await seedClients(ACME);

    const before = await savedClientByDocument('30712222227');

    await walk(addAcmeAgain('No, dejarlo'));

    expect(await savedClientByDocument('30712222227')).toEqual(before);
    expect(await savedClients()).toHaveLength(1);
  });
});

describe('Clientes › Agregar con uno del exterior ya guardado', () => {
  it.fails('el mismo país y el mismo ID impositivo, escrito sin guion: lo compara y no lo duplica', async () => {
    // Tests primero: pasa a it() al implementarlo.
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
});
