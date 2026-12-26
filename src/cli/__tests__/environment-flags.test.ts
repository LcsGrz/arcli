import type { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import { resolveActiveEnvironment } from '../../modules/interactive/config-fields';
import { reportCliError } from '../error-output';
import { createProgram } from '../program';

import { commandVariants } from './required-arguments.fixture';

/** Corre el CLI con `--json` e imprime el error como `index.ts`; devuelve el JSON de error, con el código de salida. */
async function runJsonError(argv: string[]): Promise<Record<string, unknown>> {
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

  try {
    let thrown: unknown;

    try {
      await createProgram().parseAsync(['node', 'arcli', ...argv, '--json']);
    } catch (error) {
      thrown = error;
    }

    if (thrown === undefined) {
      throw new Error(`se esperaba un error con ${argv.join(' ')}`);
    }

    stderr.mockClear();
    const exitCode = reportCliError(thrown, true);

    return {
      ...(JSON.parse(stderr.mock.calls.map(([chunk]) => String(chunk)).join('')) as Record<string, unknown>),
      exitCode,
    };
  } finally {
    stderr.mockRestore();
    stdout.mockRestore();
  }
}

/** Los comandos que declaran los dos flags, el del asistente incluido: los dos flags fallan antes de pedir la terminal. */
function commandsWithBothFlags(): Array<[string, string[]]> {
  const found: Array<[string, string[]]> = [];

  function walk(parent: Command, parentPath: string): void {
    for (const command of parent.commands) {
      const path = `${parentPath} ${command.name()}`.trim();
      const flags = command.options.map(({ long }) => long);

      if (flags.includes('--testing') && flags.includes('--produccion')) {
        const variants = commandVariants(command, path);

        for (const args of variants) {
          found.push([
            variants.length > 1 ? `${path} ${args[0]}` : path,
            [...path.split(' '), ...args, '--testing', '--produccion'],
          ]);
        }
      }

      walk(command, path);
    }
  }

  walk(createProgram(), '');

  return found;
}

describe('--testing con --produccion', () => {
  const MESSAGE = 'Usá `--testing` o `--produccion`, pero no ambos a la vez.';
  const COMMANDS = commandsWithBothFlags();

  it('recorre los comandos registrados', () => {
    expect(COMMANDS.map(([name]) => name)).toEqual(
      expect.arrayContaining([
        'fa',
        'rc',
        'fcea',
        'fe',
        'nce',
        'factura e',
        'recibo c',
        'consultar',
        'monotributo',
        'interactivo',
      ]),
    );
  });

  it.each(COMMANDS)('%s: INPUT_VALIDATION_ERROR y código de salida 1', async (_name, argv) => {
    expect(await runJsonError(argv)).toEqual({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: null,
      error: MESSAGE,
      exitCode: 1,
      sugerencia: null,
    });
  });

  it('`parametros` sin tabla no usa el entorno y lista las tablas', async () => {
    await expect(runJsonError(['parametros', '--testing', '--produccion'])).rejects.toThrow('se esperaba un error');
  });

  it('la config que falta sigue siendo CONFIGURATION_ERROR', async () => {
    expect(await runJsonError(['estado', '--testing'])).toMatchObject({ codigo: 'CONFIGURATION_ERROR', exitCode: 1 });
  });

  // La sesión de ARCA del modo interactivo pasa por el mismo resolver; antes, la revisión de lo
  // que falta configurar no da error y mira el entorno de la config.
  it('la revisión de la configuración del modo interactivo se queda con el entorno de la config', () => {
    expect(resolveActiveEnvironment({ entornoPorDefecto: 'produccion' }, { produccion: true, testing: true })).toBe(
      'produccion',
    );
    expect(resolveActiveEnvironment({ entornoPorDefecto: 'testing' }, { produccion: true, testing: true })).toBe(
      'testing',
    );
  });
});
