import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { escapedLikeMacTerminal } from '../../../testing/dropped-paths';
import { pathInput, suggestionRow } from '../path-input';

import { VirtualTerminal } from './virtual-terminal';

/*
 * El campo para elegir el archivo de "Cargar un archivo" (decisión del 10/12): un solo campo donde se
 * pega o se arrastra la ruta (como la carpeta del Libro IVA, con `normalizeDroppedPath`) y que, escribiendo desde la
 * carpeta personal, sugiere carpetas y archivos (los .json primero y de otro color) y completa con Tab, que solo
 * completa carpetas y .json. Con ↑↓ se elige una pista.
 *
 * Corre el campo de verdad, con las teclas por `input` y lo dibujado en una terminal virtual, como `text-input.test.ts`.
 * La carpeta personal es una carpeta temporal del test.
 *
 * El campo es `pathInput`, un prompt de @inquirer/core como `textInput`, con `{ message, extensions }`; devuelve la
 * ruta absoluta (decisión del 11/12). Las carpetas se sugieren con la barra al final, y los archivos y carpetas ocultos
 * no se sugieren.
 */

const home = vi.hoisted(() => ({ path: '' }));

vi.mock('node:os', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:os')>();
  const patched = { ...original, homedir: () => home.path || original.homedir() };

  return { ...patched, default: patched };
});

// La ruta entera entra letra por letra y el campo lista cada carpeta por la que pasa. La temporal del sistema se ve
// vacía: con miles de carpetas de otros programas, cada letra las leía todas. Lo de adentro se lee de verdad.
vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>();
  const { tmpdir: systemTemporary } = await import('node:os');
  const readdirSync = ((path: string, ...rest: []) =>
    path === resolve(systemTemporary()) ? [] : original.readdirSync(path, ...rest)) as typeof original.readdirSync;

  return { ...original, readdirSync };
});

const ENTER = '\r';
const TAB = '\t';
const UP = '\u001B[A';
const DOWN = '\u001B[B';

const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  home.path = mkdtempSync(join(tmpdir(), 'arcli-inicio-'));
  // La carpeta personal: dos carpetas que empiezan igual, un .json, un .txt y una carpeta oculta.
  mkdirSync(join(home.path, 'Descargas'));
  mkdirSync(join(home.path, 'Documentos', 'Facturas 2026'), { recursive: true });
  mkdirSync(join(home.path, '.oculta'));
  writeFileSync(join(home.path, 'lote-facturas.json'), '[]');
  writeFileSync(join(home.path, 'notas.txt'), '');
  writeFileSync(join(home.path, 'Documentos', 'lote.json'), '[]');
  writeFileSync(join(home.path, 'Documentos', 'otro.txt'), '');
});

afterEach(() => {
  rmSync(home.path, { force: true, recursive: true });
  home.path = '';
});

/**
 * Abre el campo, escribe `keys` (cada una por separado) y devuelve lo que se veía después de cada una (el primero, al
 * abrir) y la respuesta. Si después de las teclas el campo sigue abierto, no espera: `answer` queda `undefined`.
 */
async function run(keys: readonly string[], validate?: (path: string) => string | true) {
  const input = new PassThrough();
  const output = Object.assign(new PassThrough(), { columns: 80, rows: 24 });
  const terminal = new VirtualTerminal(80, 24);
  const frames: string[] = [];

  output.on('data', (chunk: Buffer) => terminal.write(chunk.toString()));

  const answer = pathInput(
    { extensions: ['.json'], message: '¿Qué archivo cargamos?', validate },
    { input, output },
  ).then((value) => ({ value }));

  await tick();
  frames.push(terminal.screen().join('\n'));

  for (const key of keys) {
    input.write(key);
    await tick();
    frames.push(terminal.screen().join('\n'));
  }

  const settled = await Promise.race([answer, tick(50).then(() => undefined)]);

  return { answer: settled?.value, frames };
}

/** Una carpeta sugerida, con la barra al final de cualquier sistema. */
const folderRow = (name: string) => new RegExp(`${name}[\\\\/]`);

describe('el campo de la ruta', () => {
  it('al abrir sugiere las carpetas y los archivos de la carpeta personal, sin los ocultos', async () => {
    const { frames } = await run([]);
    const opened = frames[0] ?? '';

    expect(opened).toMatch(folderRow('Descargas'));
    expect(opened).toMatch(folderRow('Documentos'));
    expect(opened).toContain('lote-facturas.json');
    expect(opened).toContain('notas.txt');
    expect(opened).not.toContain('.oculta');
  });

  it('Tab completa la única carpeta que coincide y pasa a sugerir lo de adentro', async () => {
    const { frames } = await run(['Doc', TAB]);
    const completed = frames.at(-1) ?? '';

    expect(completed).toMatch(/Documentos[\\/]/);
    expect(completed).toMatch(folderRow('Facturas 2026'));
    expect(completed).toContain('lote.json');
    expect(completed).toContain('otro.txt');
    expect(completed).not.toMatch(folderRow('Descargas'));
  });

  it('con dos que coinciden, Tab no elige una: deja las dos sugeridas', async () => {
    const { frames } = await run(['D', TAB]);
    const after = frames.at(-1) ?? '';

    expect(after).toMatch(folderRow('Descargas'));
    expect(after).toMatch(folderRow('Documentos'));
    expect(after).not.toMatch(/Documentos[\\/].*lote\.json/s);
  });

  it('Tab completa un .json y Enter devuelve su ruta absoluta', async () => {
    const { answer } = await run(['Doc', TAB, 'lo', TAB, ENTER]);

    expect(answer).toBe(join(home.path, 'Documentos', 'lote.json'));
  });

  it('acepta la ruta pegada o arrastrada entre comillas, con espacios', async () => {
    const target = join(home.path, 'Documentos', 'Facturas 2026', 'lote.json');

    writeFileSync(target, '[]');

    const { answer } = await run([`'${target}'`, ENTER]);

    expect(answer).toBe(target);
  });

  // En Windows la barra invertida es el separador, no un escape (normalizeDroppedPath).
  it.skipIf(process.platform === 'win32')(
    'acepta la ruta arrastrada desde la Terminal de macOS, con los espacios escapados',
    async () => {
      const target = join(home.path, 'Documentos', 'Facturas 2026', 'lote.json');

      writeFileSync(target, '[]');

      const { answer } = await run([`${escapedLikeMacTerminal(target)} `, ENTER]);

      expect(answer).toBe(target);
    },
  );

  it('deja una línea en blanco arriba y otra abajo de la lista de pistas', async () => {
    const { frames } = await run([]);
    const lines = (frames[0] ?? '').split('\n');
    const first = lines.findIndex((line) => /Descargas[\\/]/.test(line));
    const last = lines.findIndex((line) => line.includes('notas.txt'));

    expect(lines[first - 1]?.trim()).toBe('');
    expect(lines[last + 1]?.trim()).toBe('');
    expect(lines[last + 2]).toContain('[enter] para elegir • [tab] para completar');
  });

  it('Tab solo completa carpetas y archivos del formato', async () => {
    writeFileSync(join(home.path, 'lote.txt'), '');

    const { answer } = await run(['lote', TAB, ENTER]);

    expect(answer).toBe(join(home.path, 'lote-facturas.json'));
  });

  describe('elegir con las flechas', () => {
    it('↓ marca la primera pista y Enter en una carpeta entra a ella, sin elegirla', async () => {
      const { answer, frames } = await run([DOWN, ENTER]);
      const inside = frames.at(-1) ?? '';

      expect(frames.at(-2)).toMatch(/❯ Descargas[\\/]|> Descargas[\\/]/);
      expect(answer).toBeUndefined();
      expect(inside).toMatch(/Descargas[\\/]/);
      expect(inside).not.toMatch(folderRow('Documentos'));
    });

    it('con ↓ hasta un archivo, Enter lo elige', async () => {
      const { answer } = await run([DOWN, DOWN, DOWN, ENTER]);

      expect(answer).toBe(join(home.path, 'lote-facturas.json'));
    });

    it('↑ sin nada marcado va a la última pista y ↓ desde la última vuelve a no marcar ninguna', async () => {
      const { answer, frames } = await run([UP]);

      expect(frames.at(-1)).toMatch(/(❯|>) notas\.txt/);

      const back = await run([UP, DOWN]);

      expect(back.frames.at(-1)).not.toMatch(/(❯|>) \S/);
      expect(answer).toBeUndefined();
    });

    it('escribir suelta la marca y Enter usa lo escrito', async () => {
      const { answer } = await run([DOWN, DOWN, DOWN, 'Documentos/lote.json', ENTER]);

      expect(answer).toBe(join(home.path, 'Documentos', 'lote.json'));
    });

    it('las flechas no tocan lo escrito', async () => {
      const { frames } = await run(['Doc', DOWN, UP]);

      expect((frames.at(-1) ?? '').split('\n')[0]).toMatch(/Doc$/);
    });

    it('la lista no cambia de alto al moverse con más de 8 pistas', async () => {
      for (let index = 0; index < 12; index += 1) {
        writeFileSync(join(home.path, `serie-${String(index).padStart(2, '0')}.json`), '[]');
      }

      const { frames } = await run(['serie', DOWN, DOWN, DOWN, DOWN, DOWN, DOWN]);
      const heights = frames
        .slice(1)
        .map((frame) => frame.split('\n').findIndex((line) => line.includes('[tab] para completar')));

      expect(new Set(heights).size).toBe(1);
    });

    it('el historial de readline no pisa lo escrito', async () => {
      const BACKSPACE = '\u007F';
      const { frames } = await run(['x', ENTER, BACKSPACE, 'Doc', UP], () => 'No existe.');

      expect((frames.at(-1) ?? '').split('\n')[0]).toMatch(/Doc$/);
    });

    it('Enter sobre un archivo marcado que no valida muestra el error y deja la ruta escrita', async () => {
      const input = new PassThrough();
      const output = Object.assign(new PassThrough(), { columns: 80, rows: 24 });
      const terminal = new VirtualTerminal(80, 24);

      output.on('data', (chunk: Buffer) => terminal.write(chunk.toString()));
      const controller = new AbortController();
      const answer = pathInput(
        { extensions: ['.json'], message: '¿Qué archivo?', validate: () => 'No es un JSON.' },
        { input, output, signal: controller.signal },
      );
      await tick();

      for (const key of [UP, ENTER]) {
        input.write(key);
        await tick();
      }

      const screen = terminal.screen().join('\n');

      expect(screen).toContain('No es un JSON.');
      expect(terminal.screen()[0]).toContain('notas.txt');

      // Sigue abierto a propósito: si no se cierra, al terminar el proceso queda un rechazo que nadie atrapa.
      controller.abort();
      await expect(answer).rejects.toThrow();
    });
  });
});

describe('los colores de las pistas', () => {
  const saved = { force: process.env.FORCE_COLOR, none: process.env.NO_COLOR };

  afterEach(() => {
    for (const [key, value] of [
      ['FORCE_COLOR', saved.force],
      ['NO_COLOR', saved.none],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('una carpeta, un archivo del formato y otro archivo se ven en tres colores distintos', () => {
    delete process.env.NO_COLOR;
    process.env.FORCE_COLOR = '1';

    const folder = suggestionRow({ folder: true, name: 'Descargas', valid: false });
    const valid = suggestionRow({ folder: false, name: 'lote.json', valid: true });
    const other = suggestionRow({ folder: false, name: 'notas.txt', valid: false });
    // eslint-disable-next-line no-control-regex
    const opening = (row: string) => /^(?:\u001B\[[\d;]*m)+/.exec(row)?.[0];

    expect(new Set([opening(folder), opening(valid), opening(other)]).size).toBe(3);
  });

  it('sin color, las carpetas se reconocen por la barra del final', () => {
    delete process.env.FORCE_COLOR;
    process.env.NO_COLOR = '1';

    expect(suggestionRow({ folder: true, name: 'Descargas', valid: false })).toMatch(/^Descargas[\\/]$/);
    expect(suggestionRow({ folder: false, name: 'lote.json', valid: true })).toBe('lote.json');
  });
});
