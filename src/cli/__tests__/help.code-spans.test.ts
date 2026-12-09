import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CONFIG_FIELDS } from '../../modules/interactive/config-fields';
import { codeSpans, UI_THEME } from '../../ui';
import { configureSpanishHelp } from '../help';
import { createProgram } from '../program';

/**
 * En `--ayuda`, un comando entre backticks de la descripción de una opción se ve con el color `code` y sin los
 * backticks, solo si la ayuda sale con colores a una terminal; si no, como siempre.
 */

const CODE = UI_THEME.colors.code;
let stdoutTTY: boolean | undefined;
let stderrTTY: boolean | undefined;

function help(hasColors: boolean, error = false): string {
  const command = new Command('datos').option('--clientes', 'de clientes (`--testing` o `ultima`)');

  configureSpanishHelp(command);
  command.configureOutput({ getErrHasColors: () => hasColors, getOutHasColors: () => hasColors });

  return command.helpInformation({ error });
}

beforeEach(() => {
  stdoutTTY = process.stdout.isTTY;
  stderrTTY = process.stderr.isTTY;
  Object.defineProperty(process.stderr, 'isTTY', { configurable: true, value: true });
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });
  vi.stubEnv('NO_COLOR', '');
  vi.stubEnv('FORCE_COLOR', '');
  vi.stubEnv('ARCLI_ASCII', '');
  vi.stubEnv('TERM', 'xterm-256color');
});

afterEach(() => {
  vi.unstubAllEnvs();
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: stdoutTTY });
  Object.defineProperty(process.stderr, 'isTTY', { configurable: true, value: stderrTTY });
});

describe('ayuda con comandos entre backticks', () => {
  it('con color, el comando de la descripción va pintado y sin backticks', () => {
    const text = help(true);

    expect(text).toContain(`(${CODE}--testing\u001B[39m o \`ultima\`)`);
  });

  it('sin color, con los backticks', () => {
    expect(help(false)).toContain('(`--testing` o `ultima`)');
  });

  it('con ARCLI_ASCII, con los backticks', () => {
    vi.stubEnv('ARCLI_ASCII', '1');

    expect(help(true)).toContain('(`--testing` o `ultima`)');
  });

  it('a un pipe, con los backticks aunque commander deje colores', () => {
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: false });

    expect(help(true)).toContain('(`--testing` o `ultima`)');
  });

  it('por stderr (tras un error) mira stderr: en la terminal, pintado; redirigido, con los backticks', () => {
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: false });

    expect(help(true, true)).toContain(`(${CODE}--testing\u001B[39m o \`ultima\`)`);

    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });
    Object.defineProperty(process.stderr, 'isTTY', { configurable: true, value: false });

    expect(help(true, true)).toContain('(`--testing` o `ultima`)');
  });

  it('el programa registra las claves de config: `puntoVenta` se pinta y `ultima` no', () => {
    createProgram();

    expect(CONFIG_FIELDS.some((field) => field.key === 'puntoVenta')).toBe(true);
    expect(codeSpans('Guardá `puntoVenta` o usá `ultima`')).toBe(`Guardá ${CODE}puntoVenta\u001B[39m o usá \`ultima\``);
  });
});
