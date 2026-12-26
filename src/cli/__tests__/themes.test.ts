import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { colorize, setActiveTheme, stripAnsi } from '../../ui';
import { applyConfiguredTheme, currentThemeName } from '../theme';

import { configPath, runCli, useConfigKeysFixture } from './config-keys.fixture';

/**
 * Temas de colores: `arcli temas`, `temas probar` y `temas usar`, la clave `tema` y lo que hace un nombre que esta
 * versión no conoce.
 */

useConfigKeysFixture();

afterEach(() => setActiveTheme(undefined));

const saved = () => JSON.parse(readFileSync(configPath(), 'utf8')) as Record<string, unknown>;
const json = async (...args: readonly string[]) => {
  const { code, stderr, stdout } = await runCli(...args, '--json');

  expect(code, stderr).toBe(0);

  return JSON.parse(stdout) as Record<string, unknown>;
};

describe('arcli temas', () => {
  it('lista los 11 con su fondo y cuál está en uso', async () => {
    const list = (await json('temas')) as { enUso: string; temas: Array<Record<string, unknown>> };

    expect(list.enUso).toBe('arcli');
    expect(list.temas).toHaveLength(11);
    expect(list.temas[0]).toEqual({ autor: 'ARCLI', enUso: true, fondo: 'terminal', nombre: 'arcli' });
    expect(list.temas.find(({ nombre }) => nombre === 'github')).toMatchObject({ enUso: false, fondo: 'claro' });
    expect(new Set(list.temas.map(({ fondo }) => fondo))).toEqual(new Set(['claro', 'oscuro', 'terminal']));

    const text = stripAnsi((await runCli('temas')).stdout);

    expect(text).toContain('TEMAS DE COLORES');
    expect(text).toContain('según tu terminal');
    expect(text).toContain('measured-light');
  });

  it('usar guarda el tema, avisa del fondo y temas y config lo dicen', async () => {
    const used = await json('temas', 'usar', 'GitHub');

    expect(used.tema).toBe('github');
    expect(used.avisos).toEqual([expect.stringContaining('en una terminal oscura se lee mal')]);
    expect(saved().tema).toBe('github');
    expect(await json('temas')).toHaveProperty('enUso', 'github');
    expect(await json('config')).toHaveProperty('tema', 'github');
  });

  it('usar en texto confirma y manda el aviso aparte', async () => {
    const { code, stderr, stdout } = await runCli('temas', 'usar', 'dracula');

    expect(code).toBe(0);
    expect(stripAnsi(stdout)).toContain('Tema dracula guardado.');
    expect(stripAnsi(stderr)).toMatch(/terminal clara/);
  });

  it('config establecer tema también avisa, y config eliminar vuelve a arcli', async () => {
    expect(await json('config', 'establecer', 'tema', 'dayfox')).toHaveProperty('avisos');
    expect((await runCli('config', 'eliminar', 'tema')).code).toBe(0);
    expect(await json('temas')).toHaveProperty('enUso', 'arcli');
    expect(await json('config')).not.toHaveProperty('tema');
  });

  it.each([
    ['temas', 'usar', 'nord'],
    ['config', 'establecer', 'tema', 'nord'],
  ])('%s %s con un tema que no existe: INPUT_VALIDATION_ERROR con los disponibles', async (...args) => {
    const { code, stderr } = await runCli(...args, '--json');

    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: expect.stringContaining('Disponibles: arcli, arcli-oscuro'),
    });
  });

  it('probar con un tema que no existe lo dice con los disponibles', async () => {
    const { code, stderr } = await runCli('temas', 'probar', 'nord');

    expect(code).toBe(1);
    expect(stripAnsi(stderr)).toContain('El tema "nord" no existe.');
  });

  it('probar muestra testing y producción sin guardar nada', async () => {
    const { code, stdout } = await runCli('temas', 'probar', 'dracula');
    const text = stripAnsi(stdout);

    expect(code).toBe(0);
    expect(text).toContain('TESTING');
    expect(text).toContain('PRODUCCIÓN');
    expect(text).toContain('arcli temas usar dracula');
    expect(existsSync(configPath())).toBe(false);
  });
});

describe('un tema guardado que esta versión no conoce', () => {
  it('no rompe los comandos, usa arcli y config revisar lo dice', async () => {
    writeFileSync(configPath(), JSON.stringify({ tema: 'del-futuro' }));

    expect((await runCli('config', '--json')).code).toBe(0);
    expect(currentThemeName()).toBe('arcli');

    const report = (await json('config', 'revisar')) as { chequeos: Array<Record<string, string>> };

    expect(report.chequeos).toContainEqual({
      categoria: 'warning',
      detalle: expect.stringContaining('"del-futuro" no existe en esta versión'),
      etiqueta: 'Tema',
    });
  });

  it.each([[''], [5], [null], [{}]])(
    'con `tema` mal escrito (%o) la config se lee igual y revisar lo dice',
    async (tema) => {
      writeFileSync(configPath(), JSON.stringify({ puntoVenta: 3, tema }));

      expect((await runCli('config', '--json')).code).toBe(0);
      expect(currentThemeName()).toBe('arcli');

      const report = (await json('config', 'revisar')) as { chequeos: Array<Record<string, string>> };

      expect(report.chequeos.map(({ etiqueta }) => etiqueta)).toContain('Tema');
    },
  );

  it('con mayúsculas en el archivo se reconoce', async () => {
    writeFileSync(configPath(), JSON.stringify({ tema: ' Dracula ' }));

    expect(currentThemeName()).toBe('dracula');
    expect((await json('config')).tema).toBe('dracula');

    const report = (await json('config', 'revisar')) as { chequeos: Array<Record<string, string>> };

    expect(report.chequeos.map(({ etiqueta }) => etiqueta)).not.toContain('Tema');
  });

  it('con un tema conocido, config revisar no suma nada', async () => {
    writeFileSync(configPath(), JSON.stringify({ tema: 'dracula' }));

    const report = (await json('config', 'revisar')) as { chequeos: Array<Record<string, string>> };

    expect(report.chequeos.map(({ etiqueta }) => etiqueta)).not.toContain('Tema');
  });
});

describe('en una terminal de 16 colores', () => {
  const inTerminal = (forceColor: string) => {
    const { isTTY } = process.stdout;

    process.stdout.isTTY = true;
    onTestFinished(() => {
      process.stdout.isTTY = isTTY;
    });
    vi.stubEnv('NO_COLOR', '');
    vi.stubEnv('FORCE_COLOR', forceColor);
  };

  const shown = async (...args: string[]) => stripAnsi((await runCli(...args)).stdout).replace(/[│╏\s]+/g, ' ');

  it.each(['temas', 'temas usar dracula', 'temas probar dracula'])(
    '%s dice que los temas no se notan',
    async (line) => {
      const command = line.split(' ');

      inTerminal('1');
      expect(await shown(...command)).toContain('16 colores');

      inTerminal('3');
      expect(await shown(...command)).not.toContain('16 colores');
    },
  );
});

describe('el tema al arrancar', () => {
  const paint = () => colorize('x', 'success');

  const inColor = () => {
    vi.stubEnv('NO_COLOR', '');
    vi.stubEnv('FORCE_COLOR', '3');
  };

  it('sin config no la crea y pinta como siempre', () => {
    inColor();
    applyConfiguredTheme();

    expect(paint()).toBe('\u001B[32mx\u001B[39m');
    expect(existsSync(configPath())).toBe(false);
  });

  it('pinta con el guardado, sin tocar el archivo', () => {
    inColor();
    const content = JSON.stringify({ tema: 'dracula' });

    writeFileSync(configPath(), content);
    applyConfiguredTheme();

    expect(paint()).toBe('\u001B[38;2;80;250;123mx\u001B[39m');
    expect(readFileSync(configPath(), 'utf8')).toBe(content);
  });

  it('con la config rota, los de siempre', () => {
    inColor();
    writeFileSync(configPath(), '{');
    applyConfiguredTheme();

    expect(paint()).toBe('\u001B[32mx\u001B[39m');
  });
});
