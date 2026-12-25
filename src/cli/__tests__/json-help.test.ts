import { afterEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../ui';
import { createProgram } from '../program';

/** Corre el programa como lo deja `normalizeHelpArgv` y devuelve stdout; la ayuda corta con `commander.helpDisplayed`. */
async function help(...args: string[]): Promise<{ readonly code: unknown; readonly stdout: string }> {
  let stdout = '';
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout += String(chunk);

    return true;
  });

  try {
    await createProgram().parseAsync(['node', 'arcli', ...args]);

    return { code: undefined, stdout };
  } catch (error) {
    return { code: (error as { code?: unknown }).code, stdout };
  } finally {
    write.mockRestore();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('la ayuda con --json', () => {
  it.each([[['fc', '--json', '--ayuda']], [['fc', '--ayuda', '--json']], [['factura', 'c', '--json', '--ayuda']]])(
    '%j sale en JSON por stdout',
    async (args) => {
      const { code, stdout } = await help(...args);
      const json = JSON.parse(stdout) as Record<string, unknown>;

      expect(code).toBe('commander.helpDisplayed');
      expect(json).toMatchObject({
        argumentos: expect.any(Array),
        comando: expect.stringMatching(/^arcli f/),
        comandos: [],
        descripcion: expect.any(String),
        detalle: expect.stringContaining('Ejemplos'),
        uso: expect.stringContaining('[opciones]'),
      });
      expect(json.opciones).toEqual(
        expect.arrayContaining([{ descripcion: expect.any(String), flags: '-m, --monto <numero>' }]),
      );
      // Las ocultas (alias) no salen, igual que en el texto.
      expect(json.opciones).not.toEqual(expect.arrayContaining([expect.objectContaining({ flags: '--pv <numero>' })]));
    },
  );

  it('los argumentos dicen si son obligatorios', async () => {
    const json = JSON.parse((await help('consultar', '--json', '--ayuda')).stdout) as Record<string, unknown>;

    expect(json.argumentos).toEqual([
      { descripcion: expect.any(String), nombre: 'tipo', obligatorio: true },
      { descripcion: 'número del comprobante', nombre: 'numero', obligatorio: true },
    ]);
  });

  it('la del programa lista los comandos y, en el detalle, los comprobantes', async () => {
    const json = JSON.parse((await help('--json', '--ayuda')).stdout) as { comandos: Array<{ nombre: string }> };

    expect(json).toMatchObject({ comando: 'arcli', detalle: expect.stringContaining('fc') });
    expect(json.comandos.map((command) => command.nombre)).toEqual(expect.arrayContaining(['config', 'ultimos']));
    expect(json.comandos.map((command) => command.nombre)).not.toContain('__completar');
  });

  it('sin --json sigue en texto', async () => {
    const { code, stdout } = await help('fc', '--ayuda');

    expect(code).toBe('commander.helpDisplayed');
    expect(stripAnsi(stdout)).toContain('Uso: arcli fc [opciones]');
  });

  it('un --json después de -- no cuenta', async () => {
    const { stdout } = await help('fc', '--ayuda', '--', '--json');

    expect(stripAnsi(stdout)).toContain('Uso: arcli fc [opciones]');
  });
});
