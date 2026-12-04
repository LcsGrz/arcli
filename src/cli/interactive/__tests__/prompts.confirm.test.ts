import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import { confirm } from '../prompts';

/**
 * `confirm` con la lista de verdad (`listSelect`), no un doble: las teclas entran por un stream propio y lo dibujado
 * sale por otro. Revisión de #362: `defaultAnswer: false` tiene que dejar el cursor en "No" (restaurar, eliminar,
 * reemplazar el certificado), así un Enter de más no toca nada.
 */

const streams = vi.hoisted(() => ({ input: undefined as unknown, output: undefined as unknown }));

vi.mock('../list-select', async (importOriginal) => {
  const real = await importOriginal<typeof import('../list-select')>();

  return {
    ...real,
    listSelect: ((config: never, context: object = {}) =>
      real.listSelect(config, { ...context, input: streams.input, output: streams.output } as never)) as never,
  };
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Abre la confirmación, aprieta Enter sin moverse y devuelve la respuesta y lo dibujado antes del Enter. */
async function enterRightAway(options?: { defaultAnswer?: boolean }) {
  const input = new PassThrough();
  const output = new PassThrough();
  let drawn = '';

  output.on('data', (chunk: Buffer) => {
    drawn += chunk.toString();
  });
  streams.input = input;
  streams.output = output;

  const answer = confirm('¿Lo reemplazamos por el nuevo?', 'Sí, reemplazar', 'No, dejar el actual', undefined, options);

  await tick();
  const screen = stripAnsi(drawn);

  input.write('\r');

  return { answer: await answer, screen };
}

describe('confirm con la lista real', () => {
  afterEach(() => {
    streams.input = undefined;
    streams.output = undefined;
  });

  it('con defaultAnswer: false arranca en "No": Enter responde que no', async () => {
    const { answer, screen } = await enterRightAway({ defaultAnswer: false });

    expect(answer).toBe(false);
    expect(screen).toMatch(/❯\s*No, dejar el actual|>\s*No, dejar el actual/);
    expect(screen).not.toMatch(/❯\s*Sí, reemplazar|>\s*Sí, reemplazar/);
  });

  it('sin defaultAnswer arranca en "Sí"', async () => {
    const { answer } = await enterRightAway();

    expect(answer).toBe(true);
  });
});
