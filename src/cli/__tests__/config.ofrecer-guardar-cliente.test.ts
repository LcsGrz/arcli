import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { CONFIG_SECTIONS } from '../../modules/config/config.sections';
import { CONFIG_FIELDS } from '../../modules/interactive/config-fields';

import { configPath, normalize, runCli, storedBytes, useConfigKeysFixture } from './config-keys.fixture';

/**
 * Tests primero de CLIENTES-1 PR 5, criterio 17 (docs/backlog/diseno-clientes-1-5.md §3): la clave
 * `asistente.ofrecerGuardarCliente` decide si el asistente pregunta "¿Guardamos a … como cliente?" después de emitir.
 * Es de sí o no, por defecto sí, en la sección "Asistente" junto a `asistente.comandoEquivalente`. Acá, lo que ve
 * quien la configura por comando; el asistente está en `interactive/__tests__/save-client.invoice.test.ts`. Sigue a
 * `config.comando-equivalente.test.ts`.
 *
 * El nombre de la fila no está decidido: se busca una que nombre "cliente" en la sección Asistente.
 */

useConfigKeysFixture();

const KEY = 'asistente.ofrecerGuardarCliente';
const ROW = /^\S.*cliente.*\S {2,}\S/i;

type Json = Record<string, unknown>;

async function runJson(...args: readonly string[]): Promise<Json> {
  const { code, stderr, stdout } = await runCli(...args, '--json');

  expect({ code, stderr }).toEqual({ code: 0, stderr: '' });

  return JSON.parse(stdout) as Json;
}

/** Las líneas del panel de `arcli config`, sin bordes ni espacios a los lados. */
async function configLines(...args: readonly string[]): Promise<string[]> {
  const { code, stderr, stdout } = await runCli(...args);

  expect({ code, stderr }).toEqual({ code: 0, stderr: '' });

  return normalize(stdout)
    .split('\n')
    .map((line) => line.replace(/^\s*│/, '').replace(/│\s*$/, '').trim());
}

describe('`config establecer asistente.ofrecerGuardarCliente` (CLIENTES-1 PR 5)', () => {
  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 17: "no" se guarda como false y `--json` lo devuelve en `asistente`', async () => {
    const json = await runJson('config', 'establecer', KEY, 'no');

    expect(json.asistente).toMatchObject({ ofrecerGuardarCliente: false });
    expect((JSON.parse(storedBytes()) as Json).asistente).toEqual({ ofrecerGuardarCliente: false });
  });

  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 17: un valor que no es sí o no se rechaza con los valores válidos', async () => {
    const { code, stderr } = await runCli('config', 'establecer', KEY, 'quizas', '--json');

    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: `\`${KEY}\` no acepta "quizas". Usá true/false, si/no o 1/0.`,
    });
  });

  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 17: `config eliminar` vuelve al por defecto (true)', async () => {
    await runJson('config', 'establecer', KEY, 'no');

    expect((await runJson('config', 'eliminar', KEY)).asistente).toMatchObject({ ofrecerGuardarCliente: true });
  });
});

describe('`arcli config` con asistente.ofrecerGuardarCliente (CLIENTES-1 PR 5)', () => {
  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 17: `--json` sin nada guardado la trae en true, junto a comandoEquivalente', async () => {
    expect((await runJson('config')).asistente).toEqual({ comandoEquivalente: true, ofrecerGuardarCliente: true });
  });

  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 17: `--json` trae el valor guardado', async () => {
    writeFileSync(configPath(), JSON.stringify({ asistente: { ofrecerGuardarCliente: false } }));

    expect((await runJson('config')).asistente).toMatchObject({ ofrecerGuardarCliente: false });
  });

  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 17: la fila va en la sección "Asistente", con "sí (por defecto)"', async () => {
    const lines = await configLines('config');
    const assistant = lines.indexOf('Asistente');
    const next = lines.findIndex((line, index) => index > assistant && line !== '' && !/\S {2,}\S/.test(line));
    const section = lines.slice(assistant + 1, next < 0 ? undefined : next);
    const row = section.find((line) => ROW.test(line));

    expect(assistant).toBeGreaterThan(-1);
    expect(row ?? `sin fila en ${section.join(' | ')}`).toMatch(/sí \(por defecto\)$/);
  });

  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 17: `config establecer --ayuda` la lista con sus valores y el por defecto', async () => {
    const lines = await configLines('config', 'establecer', '--ayuda');

    expect(
      lines.some((line) => line.startsWith(`- ${KEY}: `) && line.endsWith('(true/false, si/no o 1/0; por defecto si)')),
    ).toBe(true);
  });
});

describe('"Modificar configuración" del asistente (CLIENTES-1 PR 5)', () => {
  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails(
    'criterio 17: la clave está en la sección Asistente, después de comandoEquivalente, y se puede cambiar',
    () => {
      expect(CONFIG_SECTIONS.find(({ id }) => id === 'asistente')?.keys).toEqual(['asistente.comandoEquivalente', KEY]);
      expect(CONFIG_FIELDS.map(({ key }) => key)).toContain(KEY);
    },
  );
});
