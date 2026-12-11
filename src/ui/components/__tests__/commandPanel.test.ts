import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bold, colorize, stripAnsi } from '../../primitives/text';
import { commandPanel } from '../commandPanel';

const COMMAND = 'arcli fc -m 1500 --cs --consumidor-final --testing --emitir';

describe('commandPanel', () => {
  it('rotula el comando: el texto arriba y el comando abajo, sin línea en blanco ni borde a la derecha', () => {
    expect(stripAnsi(commandPanel('Esto equivale a:', COMMAND)).split('\n')).toEqual([
      '▎ Esto equivale a:',
      `▎ ${COMMAND}`,
    ]);
  });

  it('con instruction deja una línea en blanco entre lo que hay que hacer y el comando', () => {
    expect(
      stripAnsi(commandPanel('Pegalo en la terminal:', 'npm i -g arcli', { instruction: true })).split('\n'),
    ).toEqual(['▎ Pegalo en la terminal:', '▎', '▎ npm i -g arcli']);
  });

  describe('con color', () => {
    beforeEach(() => {
      vi.stubEnv('NO_COLOR', '');
      vi.stubEnv('FORCE_COLOR', '1');
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('el rótulo va atenuado y el comando en info, sin negrita', () => {
      const lines = commandPanel('Esto equivale a:', COMMAND).split('\n');

      expect(lines[0]).toContain(colorize('Esto equivale a:', 'muted'));
      expect(lines[1]).toContain(colorize(COMMAND, 'info'));
      expect(lines[1]).not.toContain(bold(colorize(COMMAND, 'info')));
    });

    it('con instruction el texto va sin color y el comando en info y negrita', () => {
      const lines = commandPanel('Pegalo en la terminal:', 'npm i -g arcli', { instruction: true }).split('\n');

      expect(lines[0]).toContain('Pegalo en la terminal:');
      expect(lines[0]).not.toContain(colorize('Pegalo en la terminal:', 'muted'));
      expect(lines[2]).toContain(bold(colorize('npm i -g arcli', 'info')));
    });
  });
});
