import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ClientData } from '../../../modules/clients/client-store';
import { offerSavingClient } from '../save-client.flow';

import { COOP, seedClients } from './saved-clients.fixture';
import { createScreens, expectScreens, recordFlow, withoutTerminal } from './screens';
import { createBillingSession, NOW } from './screens.fixtures';
import type { ScriptedAnswer } from './script';

/**
 * Golden de "¿Guardamos a … como cliente para la próxima?" después de emitir (CLIENTES-1 PR 5, criterio 18), con el
 * mecanismo de `screens.golden.test.ts`: la pregunta con sus tres opciones, el alias propuesto (y uno tomado que se
 * vuelve a pedir), el nombre de un DNI sin nombre, "Guardado: …" y "No volver a preguntar". La base de clientes es de
 * SQLite de verdad, en una carpeta temporal, sin color y con la hora fija. A 72 y a 40 columnas (este, en ASCII). Para
 * regenerarlos a propósito, `bun run test <archivo> -u` y revisar el diff.
 */

let screens = createScreens([]);

vi.mock('../../version', () => ({ CLI_VERSION: '2.7.0' }));

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  askTextStep: (...args: Parameters<typeof screens.prompts.askTextStep>) => screens.prompts.askTextStep(...args),
  chooseOne: (...args: Parameters<typeof screens.prompts.chooseOne>) => screens.prompts.chooseOne(...args),
  isPromptCancellation: () => false,
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public changeValues() {}
  },
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const QUESTION = /como cliente para la próxima\?/;
const ALIAS = /^Alias/;
const CAE = '86400940834693';

/** El receptor de una factura A con el padrón ya consultado. */
const ACME_RECEIVER: ClientData = {
  condicionIva: 1,
  domicilio: 'Av. Siempreviva 742, CABA',
  nombre: 'ACME S.A.',
  numeroDocumento: '30712222227',
  tipoDocumento: 80,
};

/** Un DNI sin PDF: sin nombre. */
const DNI_RECEIVER: ClientData = { condicionIva: 5, numeroDocumento: '30123456', tipoDocumento: 96 };

let directory = '';

async function golden(name: string, steps: Steps, receiver: ClientData = ACME_RECEIVER): Promise<void> {
  screens = createScreens(steps);
  await recordFlow(screens, () => offerSavingClient(createBillingSession().runtime, { cae: CAE, receiver }, false));
  await expectScreens(screens, name);
}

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

let restoreTerminal: () => void;

beforeAll(() => {
  restoreTerminal = withoutTerminal();
});

afterAll(() => {
  restoreTerminal();
});

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-guardar-cliente-golden-'));
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  vi.stubEnv('NO_COLOR', '1');
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  await seedClients(COOP);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(directory, { force: true, recursive: true });
});

/** "Sí, guardarlo" con un alias tomado y otro libre: la pantalla que miran los golden de ancho. */
const SAVE_ACME: Steps = [
  [QUESTION, 'Sí, guardarlo'],
  [ALIAS, 'coop'],
  [ALIAS, 'acme-sa'],
];

describe('golden de pantallas: "¿Guardamos a … como cliente?" (CLIENTES-1 PR 5)', () => {
  it('"Sí, guardarlo": la pregunta, el alias propuesto, uno tomado y "Guardado: …"', () =>
    golden('clientes/guardar-cliente', SAVE_ACME));

  it('un DNI sin nombre: antes del alias, "Nombre del cliente (Enter para omitir)"', () =>
    golden(
      'clientes/guardar-cliente-sin-nombre',
      [
        [QUESTION, 'Sí, guardarlo'],
        [/^Nombre del cliente/, 'Juan Pérez'],
        [ALIAS, 'juan-perez'],
      ],
      DNI_RECEIVER,
    ));

  it('"No volver a preguntar": cómo volver a prenderla', () =>
    golden('clientes/guardar-cliente-no-preguntar', [[QUESTION, 'No volver a preguntar']]));

  it('a 72 columnas', async () => {
    process.stdout.columns = 72;

    try {
      await golden('clientes/guardar-cliente-72-columnas', SAVE_ACME);
    } finally {
      process.stdout.columns = undefined as never;
    }

    expect(panelLines().filter((line) => line.length > 72)).toEqual([]);
  });

  it('a 40 columnas, sin color y en ASCII: ninguna línea pasa de 40 ni tiene otros símbolos', async () => {
    vi.stubEnv('ARCLI_ASCII', '1');
    process.stdout.columns = 40;

    try {
      await golden('clientes/guardar-cliente-40-columnas-ascii', [...SAVE_ACME.slice(0, 1), ...SAVE_ACME.slice(2)]);
    } finally {
      process.stdout.columns = undefined as never;
    }

    const saved = panelLines();

    vi.stubEnv('ARCLI_ASCII', '1');
    process.stdout.columns = 40;

    try {
      await golden(
        'clientes/guardar-cliente-no-preguntar-40-columnas-ascii',
        [[QUESTION, 'No volver a preguntar']],
        // ACME ya quedó guardado: otro receptor.
        DNI_RECEIVER,
      );
    } finally {
      process.stdout.columns = undefined as never;
    }

    const panels = [...saved, ...panelLines()];

    expect(panels.length).toBeGreaterThan(6);
    expect(panels.filter((line) => line.length > 40)).toEqual([]);
    // eslint-disable-next-line no-control-regex
    expect(panels.join('\n').match(/[^\u0000-\u007F¿¡áéíóúüñÁÉÍÓÚÜÑ]/g)).toBeNull();
  });
});
