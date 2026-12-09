import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UI_THEME } from '../../ui';
import { configureSpanishHelp } from '../help';

/**
 * En `--ayuda`, un comando entre backticks de la descripción de una opción se ve con el color `code` y sin los
 * backticks, solo si la ayuda sale con colores a una terminal; si no, como siempre.
 */

const CODE = UI_THEME.colors.code;
let stdoutTTY: boolean | undefined;
let stderrTTY: boolean | undefined;

function help(hasColors: boolean, error = false): string {
  const command = new Command('datos').option('--clientes', 'la de clientes (con `ultima`, la más nueva)');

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

    expect(text).toContain(`(con ${CODE}ultima\u001B[39m, la más nueva)`);
  });

  it('sin color, con los backticks', () => {
    expect(help(false)).toContain('(con `ultima`, la más nueva)');
  });

  it('con ARCLI_ASCII, con los backticks', () => {
    vi.stubEnv('ARCLI_ASCII', '1');

    expect(help(true)).toContain('(con `ultima`, la más nueva)');
  });

  it('a un pipe, con los backticks aunque commander deje colores', () => {
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: false });

    expect(help(true)).toContain('(con `ultima`, la más nueva)');
  });

  it('por stderr (tras un error) mira stderr: en la terminal, pintado; redirigido, con los backticks', () => {
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: false });

    expect(help(true, true)).toContain(`(con ${CODE}ultima\u001B[39m, la más nueva)`);

    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });
    Object.defineProperty(process.stderr, 'isTTY', { configurable: true, value: false });

    expect(help(true, true)).toContain('(con `ultima`, la más nueva)');
  });
});
