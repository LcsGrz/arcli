import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { bold, codeSpans, colorize, stripAnsi } from '../../primitives/text';
import { withTheme } from '../../theme/active-theme';
import { commandPanel } from '../commandPanel';

const COMMAND = 'arcli fc -m 1500 --cs --consumidor-final --testing --emitir';

describe('commandPanel', () => {
  it('rotula el comando: el texto arriba y el comando abajo, sin línea en blanco ni borde a la derecha', () => {
    expect(stripAnsi(commandPanel('Esto equivale a:', COMMAND)).split('\n')).toEqual([
      '▎ Esto equivale a:',
      `▎ ${COMMAND}`,
    ]);
  });

  describe('con color', () => {
    beforeEach(() => {
      vi.stubEnv('NO_COLOR', '');
      vi.stubEnv('FORCE_COLOR', '1');
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    // Antes el comando iba en `info` (celeste) y el de un texto en `code`: los dos van con el mismo color.
    it('el rótulo va en caption; la barra y el comando en code, como en un texto, sin negrita', () => {
      vi.stubEnv('FORCE_COLOR', '2');
      const lines = commandPanel('Esto equivale a:', COMMAND).split('\n');

      const bar = colorize('▎ ', 'code');

      expect(lines).toEqual([`${bar}${colorize('Esto equivale a:', 'caption')}`, `${bar}${colorize(COMMAND, 'code')}`]);
      expect(lines[1]).not.toContain(bold(colorize(COMMAND, 'code')));
    });

    it.each([undefined, 'dracula'])(
      'el comando del panel va con el mismo color que el de un texto (tema %s)',
      (theme) => {
        vi.stubEnv('FORCE_COLOR', '2');
        // `codeSpans` solo pinta en una terminal.
        const isTTY = process.stdout.isTTY;
        onTestFinished(() => void Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: isTTY }));
        Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });
        const [open] = withTheme(theme, () => colorize('x', 'code')).split('x');

        expect(withTheme(theme, () => commandPanel('Esto equivale a:', COMMAND))).toContain(`${open}${COMMAND}`);
        expect(withTheme(theme, () => codeSpans(`Corré \`${COMMAND}\``, 'stdout'))).toContain(`${open}${COMMAND}`);
      },
    );

    it('en una terminal de 16 colores, el comando va en magenta y el rótulo atenuado', () => {
      const panel = commandPanel('Esto equivale a:', COMMAND);

      expect(panel).toContain(`\u001B[35m${COMMAND}`);
      expect(panel).toContain('\u001B[2mEsto equivale a:\u001B[22m');
    });
  });
});
