import { Separator } from '@inquirer/core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EnvironmentFlags } from '../../../modules/config/arca-profile';
import { stripAnsi } from '../../../ui';
import {
  clientCount,
  CLIENTS_COPY_26,
  COPY_26,
  COPY_27,
  CUIT,
  hashOf,
  localDataPaths,
  seedClients,
  seedVouchers,
  setAsideIn,
  voucherCount,
} from '../../__tests__/local-data-seed.fixture';
import { withConfigService } from '../../config-service';
import { runConfigMenu } from '../config.flow';
import { listSelect } from '../list-select';

/**
 * Tests primero de DATOS-1 en el asistente (docs/backlog/diseno-libro-1-4.md, "Asistente", y diseno-libro-1.md 3.2):
 * Configuración > "Datos locales (nuevo)" con Ver datos locales (el panel de `arcli datos`), Copias (las de
 * comprobantes del entorno de la sesión y, debajo, las de clientes) y Restaurar una copia (elegir de la lista y la
 * misma confirmación que `arcli datos restaurar`).
 *
 * Corre `runConfigMenu` de verdad, con la carpeta de config del test y bases de SQLite de verdad; solo se reemplaza
 * `listSelect`, donde terminan todas las preguntas de listas (menús, pasos y `confirm`). Cada pregunta se contesta con
 * la primera respuesta del guion que esté entre sus opciones; si no está, se vuelve (la opción "Volver" de la
 * pregunta) sin gastarla. Así el guion no depende de a qué menú vuelve cada flujo al terminar. Sin guion, se vuelve
 * hasta salir.
 */

vi.mock('../list-select', async (original) => ({
  ...(await original<typeof import('../list-select')>()),
  listSelect: vi.fn(),
}));
// "(nuevo)" depende de la versión: la que sale con DATOS-1.
vi.mock('../../version', () => ({ CLI_VERSION: '2.7.0' }));
vi.mock('../../spinner', () => ({
  queryWithSpinner: (_text: unknown, run: () => unknown) => run(),
  startSpinner: () => null,
  withSpinner: (_text: unknown, run: () => unknown) => run(),
}));

interface Question {
  readonly message: string;
  readonly options: readonly string[];
}

let directory = '';
let output = '';
let questions: Question[] = [];
/** Lo que se había escrito cuando se contestó cada respuesta del guion, para mirar lo que vino después. */
let outputAt = new Map<string, number>();

const paths = () => localDataPaths(directory);

/** El texto sin color ni bordes, con los espacios juntos; `·` también en ASCII. */
const plain = (text: string) =>
  stripAnsi(text)
    .replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯\s]+/g, ' ')
    .replace(/ - /g, ' · ');

/** Lo escrito desde que se contestó `answer`. */
const shownAfter = (answer: string) => plain(output.slice(outputAt.get(answer) ?? output.length));

const cancellation = () => Object.assign(new Error('Ctrl+C'), { name: 'ExitPromptError' });

/** Corre Configuración con ese guion hasta que vuelve al menú principal. */
async function runScript(answers: readonly string[], flags: EnvironmentFlags = {}): Promise<void> {
  const pending = [...answers];
  let turns = 0;

  vi.mocked(listSelect).mockImplementation(async ({ back, choices, message }) => {
    const options = choices.flatMap((choice) => (Separator.isSeparator(choice) ? [] : [choice]));
    const names = options.map(({ name }) => stripAnsi(name));
    const next = pending[0];
    const index = next === undefined ? -1 : names.findIndex((name) => name.includes(next));

    questions.push({ message: stripAnsi(message), options: names });
    turns += 1;

    if (turns > 40) {
      throw new Error(`El guion no termina: quedan ${pending.join(' | ')}`);
    }

    if (next !== undefined && index >= 0) {
      pending.shift();
      outputAt.set(next, output.length);

      return options[index]?.value as never;
    }

    if (back) {
      return back.value as never;
    }

    throw cancellation();
  });

  try {
    await runConfigMenu(flags);
  } catch (error) {
    if (!(error instanceof Error && error.name === 'ExitPromptError')) {
      throw error;
    }
  }

  expect(pending, `quedó sin contestar; preguntas: ${JSON.stringify(questions)}`).toEqual([]);
}

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-datos-asistente-'));
  output = '';
  questions = [];
  outputAt = new Map();
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  vi.stubEnv('NO_COLOR', '1');

  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk) => {
      output += String(chunk);

      return true;
    });
  }

  withConfigService((service) => service.setValue('cuit', CUIT));
  await seedVouchers(directory);
  await seedClients(directory);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.mocked(listSelect).mockReset();
  rmSync(directory, { force: true, recursive: true });
});

describe('el guion (guarda de los tests de DATOS-1)', () => {
  // Vale hoy: el guion entra a un submenú de Configuración, vuelve y sale.
  it('entra a Plugin de PDF, ve su pregunta y vuelve', async () => {
    await runScript(['Plugin de PDF']);

    expect(questions.map(({ message }) => message)).toEqual([
      'Configuración',
      '¿Qué hacemos con el plugin de PDF?',
      'Configuración',
    ]);
  });
});

describe('Configuración > Datos locales (DATOS-1)', () => {
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('Configuración ofrece "Datos locales (nuevo)" con ver, copias y restaurar', async () => {
    await runScript(['Datos locales']);

    const [config, submenu] = questions;

    expect(config?.message).toBe('Configuración');
    expect(config?.options).toContain('Datos locales (nuevo)');
    expect(submenu?.options).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Ver datos locales/),
        expect.stringMatching(/^Copias/),
        expect.stringMatching(/^Restaurar una copia/),
      ]),
    );
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('Ver datos locales muestra el panel de arcli datos', async () => {
    await runScript(['Datos locales', 'Ver datos locales']);

    const shown = shownAfter('Ver datos locales');

    expect(shown).toContain('Datos locales');
    expect(shown).toMatch(/Comprobantes · testing Base \d+ KB · 4 comprobantes/);
    expect(shown).toMatch(/Clientes \(los dos entornos\) Base \d+ KB · 2 clientes/);
    expect(shown).toMatch(/datos\/20111111112/);
    expect(shown).not.toContain(directory);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('Copias lista las de comprobantes del entorno de la sesión y, debajo, las de clientes', async () => {
    await runScript(['Datos locales', 'Copias']);

    const shown = shownAfter('Copias');

    expect(shown.indexOf(COPY_27)).toBeGreaterThanOrEqual(0);
    expect(shown.indexOf(COPY_27)).toBeLessThan(shown.indexOf(COPY_26));
    expect(shown.indexOf(COPY_26)).toBeLessThan(shown.indexOf(CLIENTS_COPY_26));
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('con la sesión en producción, Copias no muestra las de testing', async () => {
    await runScript(['Datos locales', 'Copias'], { produccion: true });

    const shown = shownAfter('Copias');

    expect(shown).not.toContain(COPY_26);
    expect(shown).toContain(CLIENTS_COPY_26);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('Restaurar una copia: se elige de la lista, muestra lo mismo que el comando y pregunta igual', async () => {
    await runScript(['Datos locales', 'Restaurar una copia', COPY_26, 'Sí, restaurar']);

    const confirmation = questions.find(({ message }) => message === '¿Restauramos?');
    const shown = shownAfter(COPY_26);

    expect(confirmation?.options).toEqual(['Sí, restaurar', 'No, dejar la actual']);
    expect(shown).toContain('26/11/2026 12:00');
    expect(shown).toMatch(/reemplazada/);
    expect(shown).toMatch(/\b3 comprobantes\b/);
    expect(shown).toMatch(/otros ARCLI/);
    expect(voucherCount(paths().vouchersFile())).toBe(1);
    expect(setAsideIn(dirname(paths().vouchersFile()))).toEqual([expect.stringMatching(/^comprobantes\.reemplazada-/)]);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('Restaurar una copia de clientes desde la misma lista', async () => {
    await runScript(['Datos locales', 'Restaurar una copia', CLIENTS_COPY_26, 'Sí, restaurar']);

    expect(clientCount(paths().clientsFile())).toBe(1);
    expect(voucherCount(paths().vouchersFile())).toBe(4);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('"No, dejar la actual" no toca nada y el menú sigue', async () => {
    const before = hashOf(paths().vouchersFile());

    await runScript(['Datos locales', 'Restaurar una copia', COPY_26, 'No, dejar la actual', 'Ver datos locales']);

    expect(hashOf(paths().vouchersFile())).toBe(before);
    expect(setAsideIn(dirname(paths().vouchersFile()))).toEqual([]);
    expect(shownAfter('Ver datos locales')).toMatch(/\b4 comprobantes\b/);
  });

  // El asistente abre la base por operación: lo que muestra después de restaurar es la restaurada.
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('después de restaurar, Ver datos locales muestra la base restaurada', async () => {
    await runScript([
      'Datos locales',
      'Restaurar una copia',
      COPY_26,
      'Sí, restaurar',
      'Datos locales',
      'Ver datos locales',
    ]);

    expect(shownAfter('Ver datos locales')).toMatch(/Comprobantes · testing Base \d+ KB · 1 comprobantes?\b/);
  });
});
