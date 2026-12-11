import { describe, expect, it } from 'vitest';

import { stripAnsi } from '../../primitives/text';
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
});
