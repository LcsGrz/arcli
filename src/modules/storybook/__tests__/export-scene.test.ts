import { describe, expect, it } from 'vitest';

import { useTerminal } from '../../../testing/terminal-layout';
import { visibleWidth } from '../../../ui/primitives';
import { renderStorybookShowcase } from '../showcase';

/**
 * La escena `exportacion` del storybook: las pantallas de la factura E y sus notas (vista previa, aprobada, rechazada,
 * lista, lista vacía y detalle), fijadas antes de unificarlas con las de A, B y C. Cada terminal se compara con su
 * archivo de `__golden__/`; para regenerarlos a propósito, `bun run test <este archivo> -u` y revisar el diff.
 */

// Lo que no es ASCII ni una letra del español: ARCLI_ASCII cambia bordes y símbolos, no el idioma.
// eslint-disable-next-line no-control-regex
const NOT_ASCII = /[^\u0000-\u007F¿¡áéíóúüñÁÉÍÓÚÜÑ]/g;

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[/;

/** Comparable en cualquier sistema: con `\n` y sin espacios al final de cada línea. */
function screen(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n');
}

describe('storybook: escena de la factura E', () => {
  const terminal = useTerminal();
  const scene = () => renderStorybookShowcase('exportacion');

  it('muestra la vista previa, la aprobada, la rechazada, la lista, la vacía y el detalle', () => {
    terminal.set({ color: 'no-color', columns: 92 });

    const output = scene();

    expect(output).toContain('SIN EMITIR');
    expect(output).toContain('APROBADO');
    expect(output).toContain('RECHAZADO');
    expect(output).toContain('ÚLTIMAS FACTURAS DE EXPORTACIÓN E');
    expect(output).toContain('No hay facturas de exportación E emitidas en el punto de venta 4.');
    expect(output).toContain('Comprobante asociado');
  });

  it('en una terminal ancha, con NO_COLOR', async () => {
    terminal.set({ color: 'no-color', columns: 92 });

    const output = scene();

    expect(output).not.toMatch(ANSI);
    await expect(screen(output)).toMatchFileSnapshot('__golden__/exportacion.txt');
  });

  it('a 40 columnas, con NO_COLOR: ninguna línea pasa de 40', async () => {
    terminal.set({ color: 'no-color', columns: 40 });

    const output = scene();
    const wide = output.split('\n').filter((line) => visibleWidth(line) > 40);

    expect(output).not.toMatch(ANSI);
    expect(wide).toEqual([]);
    await expect(screen(output)).toMatchFileSnapshot('__golden__/exportacion-40.txt');
  });

  // Con color los comandos van pintados y sin backticks (`codeSpans`): el texto cambia, el ancho no.
  it('a 40 columnas con color: ninguna línea pasa de 40', () => {
    terminal.set({ color: 'forzado', columns: 40 });

    const output = scene();

    expect(output).toMatch(ANSI);
    expect(output.split('\n').filter((line) => visibleWidth(line) > 40)).toEqual([]);
  });

  it('a 40 columnas, con ARCLI_ASCII=1: solo ASCII y ninguna línea pasa de 40', async () => {
    terminal.set({ ascii: true, color: 'no-color', columns: 40 });

    const output = scene();
    const wide = output.split('\n').filter((line) => visibleWidth(line) > 40);

    expect(output.match(NOT_ASCII)).toBeNull();
    expect(wide).toEqual([]);
    await expect(screen(output)).toMatchFileSnapshot('__golden__/exportacion-40-ascii.txt');
  });
});
