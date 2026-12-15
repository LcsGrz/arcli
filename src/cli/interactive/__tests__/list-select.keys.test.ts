import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import { listSelect, type ListSelectKey } from '../list-select';

/*
 * Las teclas propias de una lista (`ListSelectKey`), como "c copiar el comando" en "¿Emitimos?": van en la ayuda de
 * teclas, lo que devuelven queda debajo de la lista y no eligen ni escriben nada.
 */

const DOWN = '\u001B[B';
const ENTER = '\r';
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

const THEME = {
  style: {
    description: (text: string) => text,
    keysHelpTip: (keys: Array<[string, string]>) => keys.map(([key, action]) => `${key} ${action}`).join(' · '),
  },
};

const copyKey = (run: () => string): ListSelectKey => ({ action: 'copiar el comando', key: 'c', run });

async function run(keys: readonly string[], ownKeys: readonly ListSelectKey[], filter?: boolean) {
  const input = new PassThrough();
  const output = new PassThrough();
  const frames: string[] = [];
  let pending = '';

  output.on('data', (chunk: Buffer) => {
    pending += chunk.toString();
  });

  const answer = listSelect<string, never>(
    {
      choices: [
        { name: 'Sí, emitir ahora', value: 'emitir' },
        { name: 'No, dejar sin emitir', value: 'no' },
      ],
      ...(filter === undefined ? {} : { filter }),
      keys: ownKeys,
      message: '¿Emitimos?',
      pageSize: 5,
      theme: THEME,
    },
    { input, output },
  );

  for (const key of keys) {
    await tick();
    frames.push(stripAnsi(pending));
    pending = '';
    input.write(key);
  }

  return { answer: await answer, frames };
}

describe('listSelect con teclas propias', () => {
  it('la tecla va en la ayuda, corre su accion, muestra lo que dice y la lista sigue abierta', async () => {
    const copy = vi.fn(() => 'Copiado.');
    const { answer, frames } = await run(['c', DOWN, ENTER], [copyKey(copy)], false);

    expect(frames[0]).toContain('c copiar el comando');
    expect(frames[0]).not.toContain('Copiado.');
    expect(copy).toHaveBeenCalledTimes(1);
    // Despues de la c: el aviso, y la misma opcion marcada.
    expect(frames[1]).toContain('Copiado.');
    expect(frames[1]).toContain('❯ Sí, emitir ahora');
    // La proxima tecla lo borra.
    expect(frames[2]).toContain('❯ No, dejar sin emitir');
    expect(frames[2]).not.toContain('Copiado.');
    expect(answer).toBe('no');
  });

  it('cada vez que se aprieta dice lo de esa vez', async () => {
    const outcomes = ['No se pudo copiar.', 'Copiado.'];
    const { frames } = await run(['c', 'c', ENTER], [copyKey(() => outcomes.shift() ?? '')], false);

    expect(frames[1]).toContain('No se pudo copiar.');
    expect(frames[2]).toContain('Copiado.');
    expect(frames[2]).not.toContain('No se pudo copiar.');
  });

  it('con el filtro, la tecla no filtra: lo escrito no cambia', async () => {
    const copy = vi.fn(() => 'Copiado.');
    const { answer, frames } = await run(['c', ENTER], [copyKey(copy)]);

    expect(copy).toHaveBeenCalledTimes(1);
    expect(frames[1]).not.toContain('Filtrar');
    expect(answer).toBe('emitir');
  });

  it('con Shift no es la tecla', async () => {
    const copy = vi.fn(() => 'Copiado.');

    await run(['C', ENTER], [copyKey(copy)], false);

    expect(copy).not.toHaveBeenCalled();
  });
});
