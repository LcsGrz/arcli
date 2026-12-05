import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { stripAnsi } from '../../../ui';
import { multiSelect } from '../multi-select';

const DOWN = '\u001B[B';
const ENTER = '\r';
const SPACE = ' ';

const THEME = {
  style: {
    description: (text: string) => text,
    keysHelpTip: (keys: Array<[string, string]>) => keys.map(([key]) => key).join(' '),
  },
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Corre el prompt de verdad: las teclas entran por `input` y lo dibujado sale por `output`. */
async function run(
  keys: readonly string[],
  selected: readonly string[] = [],
  choices: ReadonlyArray<{ readonly name: string; readonly value: string }> = [
    { name: 'Moneda extranjera', value: 'moneda' },
    { name: 'Exento', value: 'exento' },
  ],
  pageSize = 12,
  hint?: string,
) {
  const input = new PassThrough();
  const output = new PassThrough();
  let screen = '';

  output.on('data', (chunk: Buffer) => {
    screen += chunk.toString();
  });

  const answer = multiSelect(
    {
      backLabel: '← Volver',
      choices,
      hint,
      message: '¿Agregamos algún opcional?',
      pageSize,
      selected,
      theme: THEME,
    },
    { input, output },
  );

  for (const key of keys) {
    await tick();
    input.write(key);
  }

  return { answer: await answer, screen: stripAnsi(screen) };
}

describe('multiSelect', () => {
  it('si no entran todas, avisa cuantas quedan arriba y abajo y "Volver" no se desplaza', async () => {
    const many = Array.from({ length: 10 }, (_, index) => ({ name: `Opción ${index + 1}`, value: String(index + 1) }));
    const { answer, screen } = await run([DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER], [], many, 4);

    expect(screen).toContain('↓ 6 más');
    expect(screen).toMatch(
      /↑ 4 más\n {2}◯ Opción 5\n.*\n❯ ◯ Opción 7\n {2}◯ Opción 8\n {2}↓ 2 más\s*\n\s*\n {2}← Volver/,
    );
    expect(answer).toEqual([]);
  });

  it('la linea de ayuda va una sola vez, debajo de la lista y de "Volver", con cualquier fila marcada (TUI-29)', async () => {
    const hint = 'El tipo de comprobante no se cambia acá.';
    const choices = [
      { description: 'La moneda y la cotización', name: 'Moneda extranjera', value: 'moneda' },
      { name: 'Exento', value: 'exento' },
    ];
    const { screen } = await run([ENTER], [], choices, 12, hint);
    const idle = screen.slice(0, screen.lastIndexOf('¿Agregamos'));

    expect(idle.split(hint)).toHaveLength(2);
    expect(idle).toMatch(
      /← Volver\n[\s\S]*La moneda y la cotización\n[\s\S]*El tipo de comprobante no se cambia acá\./,
    );
  });

  it('sin linea de ayuda ni descripcion, debajo de "Volver" va solo la ayuda de las teclas', async () => {
    const { screen } = await run([ENTER]);
    const idle = screen.slice(0, screen.lastIndexOf('¿Agregamos'));
    const below = idle.slice(idle.indexOf('← Volver') + '← Volver'.length);

    // La ayuda de las teclas del THEME de arriba (y los codigos del cursor del final del dibujo).
    expect(below.split('\n').filter((line) => line.trim() !== '')).toEqual([expect.stringMatching(/^↑↓ space a i ⏎/)]);
  });

  it('muestra "Volver" como un boton, sin circulo, y el cursor separado del icono', async () => {
    const { screen } = await run([ENTER]);

    expect(screen).toContain('❯ ◯ Moneda extranjera');
    expect(screen).toContain('  ◯ Exento');
    expect(screen).toContain('  ← Volver');
    expect(screen).not.toMatch(/◯ ← Volver/);
  });

  it('Enter sobre "Volver" vuelve, aunque haya opciones marcadas', async () => {
    const { answer } = await run([SPACE, DOWN, DOWN, ENTER]);

    expect(answer).toBe(BACK);
  });

  it('espacio no marca "Volver"', async () => {
    const { answer, screen } = await run([DOWN, DOWN, SPACE, DOWN, ENTER]);

    expect(answer).toBe(BACK);
    expect(screen).not.toMatch(/◉ ← Volver/);
  });

  it('confirma lo marcado, en el orden de las opciones', async () => {
    const { answer } = await run([SPACE, ENTER], ['exento']);

    expect(answer).toEqual(['moneda', 'exento']);
  });

  it('lo marcado que ya no esta entre las opciones (una respuesta vieja) no se devuelve', async () => {
    const { answer } = await run([ENTER], ['exento', 'alicuota']);

    expect(answer).toEqual(['exento']);
  });

  it('`a` marca todas las opciones y deja afuera a "Volver"', async () => {
    const { answer, screen } = await run(['a', ENTER]);

    expect(answer).toEqual(['moneda', 'exento']);
    expect(screen).toContain('◉ Exento');
    expect(screen).not.toMatch(/◉ ← Volver/);
  });

  it('`i` invierte solo las opciones', async () => {
    const { answer } = await run(['i', ENTER], ['exento']);

    expect(answer).toEqual(['moneda']);
  });
});
