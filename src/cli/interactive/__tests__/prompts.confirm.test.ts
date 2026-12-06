import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import { askEmission } from '../emission-prompt';
import { confirm, type ConfirmOptions } from '../prompts';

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

/**
 * Abre la pregunta, aprieta Enter sin moverse y devuelve la respuesta, lo dibujado antes del Enter (`screen`) y lo que
 * quedó escrito después (`answered`, la línea "✔ pregunta respuesta").
 */
async function enterOn<T>(ask: () => Promise<T>) {
  const input = new PassThrough();
  const output = new PassThrough();
  let drawn = '';

  output.on('data', (chunk: Buffer) => {
    drawn += chunk.toString();
  });
  streams.input = input;
  streams.output = output;

  const answer = ask();

  await tick();
  const screen = stripAnsi(drawn);

  drawn = '';
  input.write('\r');

  const result = await answer;

  return { answer: result, answered: stripAnsi(drawn), screen };
}

const enterRightAway = (options?: ConfirmOptions) =>
  enterOn(() => confirm('¿Lo reemplazamos por el nuevo?', 'Sí, reemplazar', 'No, dejar el actual', undefined, options));

describe('confirm con la lista real', () => {
  afterEach(() => {
    streams.input = undefined;
    streams.output = undefined;
    vi.unstubAllEnvs();
  });

  it('con defaultAnswer: false arranca en "No": Enter responde que no', async () => {
    const { answer, screen } = await enterRightAway({ defaultAnswer: false });

    expect(answer).toBe(false);
    expect(screen).toMatch(/❯\s*✕ No, dejar el actual/);
    expect(screen).not.toMatch(/❯\s*✓ Sí, reemplazar/);
  });

  it('sin defaultAnswer arranca en "Sí"', async () => {
    const { answer } = await enterRightAway();

    expect(answer).toBe(true);
  });

  // UI-49: los botones llevan su ícono adelante, como "← Volver"; la respuesta escrita va sin él.
  describe('íconos de los botones (UI-49)', () => {
    it('"¿Lo eliminamos?": ✓ en el sí y ✕ en el no, y la respuesta sin el ícono', async () => {
      const { answer, answered, screen } = await enterOn(() =>
        confirm('¿Lo eliminamos?', 'Sí, eliminar', 'No, dejarlo', undefined, { defaultAnswer: false }),
      );

      expect(answer).toBe(false);
      expect(screen).toContain('✓ Sí, eliminar');
      expect(screen).toContain('✕ No, dejarlo');
      expect(answered).toContain('¿Lo eliminamos? No, dejarlo');
      expect(answered).not.toContain('✕');
    });

    it('con ARCLI_ASCII=1, los íconos ASCII', async () => {
      vi.stubEnv('ARCLI_ASCII', '1');

      const { screen } = await enterOn(() => confirm('¿Lo eliminamos?', 'Sí, eliminar', 'No, dejarlo'));

      expect(screen).toContain('v Sí, eliminar');
      expect(screen).toContain('x No, dejarlo');
    });

    it('con icons en null, ninguno de los dos lleva ícono (abre otra pantalla o vuelve)', async () => {
      const { screen } = await enterOn(() =>
        confirm('¿Agregás uno ahora?', 'Sí, agregar un cliente', 'No, volver', undefined, {
          icons: { no: null, yes: null },
        }),
      );

      expect(screen).toMatch(/❯\s*Sí, agregar un cliente/);
      expect(screen).toMatch(/ {2}No, volver/);
      expect(screen).not.toMatch(/[✓✕] (Sí, agregar un cliente|No, volver)/);
    });

    // Revisión de #375: el que guarda es el "No", marcado al abrir; el "Sí" abre la lista de datos.
    it('"¿Agregás más datos?": ✓ en "No, guardarlo así" y el "Sí" sin ícono', async () => {
      const { answer, answered, screen } = await enterOn(() =>
        confirm('¿Agregás más datos?', 'Sí, agregar más datos', 'No, guardarlo así', undefined, {
          defaultAnswer: false,
          icons: { no: 'check', yes: null },
        }),
      );

      expect(answer).toBe(false);
      expect(screen).toMatch(/❯\s*✓ No, guardarlo así/);
      expect(screen).toMatch(/ {2}Sí, agregar más datos/);
      expect(screen).not.toMatch(/[✓✕] Sí, agregar más datos/);
      expect(answered).toContain('¿Agregás más datos? No, guardarlo así');
    });

    it('"¿Emitimos?": ✓ emitir, ✎ editar y ✕ no emitir; la respuesta sin el ícono', async () => {
      const { answer, answered, screen } = await enterOn(() =>
        askEmission('¿Emitimos la factura C?', { initial: 'emitir', offerPdf: true }, 'volver', { editable: true }),
      );

      expect(answer).toBe('emitir');
      expect(screen).toContain('✓ Sí, emitir ahora');
      expect(screen).toContain('✓ Sí, emitir y generar el PDF');
      expect(screen).toContain('✎ No, editar datos');
      expect(screen).toContain('✕ No, dejar sin emitir');
      expect(answered).toContain('¿Emitimos la factura C? Sí, emitir ahora');
      expect(answered).not.toContain('✓');
    });
  });
});
