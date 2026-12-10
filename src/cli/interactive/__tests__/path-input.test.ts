import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { VirtualTerminal } from './virtual-terminal';

/*
 * Tests primero del campo para elegir el archivo de "Cargar un archivo" (decisión del 10/12): un solo campo donde se
 * pega o se arrastra la ruta (como la carpeta del Libro IVA, con `normalizeDroppedPath`) y que, escribiendo desde la
 * carpeta personal, sugiere carpetas y archivos .json y completa con Tab.
 *
 * Corre el campo de verdad, con las teclas por `input` y lo dibujado en una terminal virtual, como `text-input.test.ts`.
 * La carpeta personal es una carpeta temporal del test.
 *
 * Propuesta: el campo es `pathInput` de `src/cli/interactive/path-input.ts`, un prompt de @inquirer/core como
 * `textInput`, con `{ message, extensions }`; devuelve la ruta absoluta. Se importa al correr para que, mientras no
 * exista, cada test falle por su aserción y no el archivo entero: al implementarlo, cambialo por un import normal.
 * Propuesta: las carpetas se sugieren con la barra al final, y los archivos y carpetas ocultos no se sugieren.
 */

const home = vi.hoisted(() => ({ path: '' }));

vi.mock('node:os', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:os')>();
  const patched = { ...original, homedir: () => home.path || original.homedir() };

  return { ...patched, default: patched };
});

interface PathInputConfig {
  readonly extensions: readonly string[];
  readonly message: string;
}

type PathInput = (
  config: PathInputConfig,
  context: { readonly input: NodeJS.ReadableStream; readonly output: NodeJS.WritableStream },
) => Promise<string>;

/** Propuesta: el módulo del campo. Una variable, para que no exista no rompa la compilación ni el archivo. */
const PATH_INPUT_MODULE = '../path-input';

async function loadPathInput(): Promise<PathInput | undefined> {
  try {
    const loaded = (await import(/* @vite-ignore */ PATH_INPUT_MODULE)) as { readonly pathInput?: PathInput };

    return loaded.pathInput;
  } catch {
    return undefined;
  }
}

const ENTER = '\r';
const TAB = '\t';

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
async function run(keys: readonly string[]) {
  const pathInput = await loadPathInput();

  expect(pathInput, 'falta el campo: pathInput en src/cli/interactive/path-input.ts (Propuesta)').toBeTypeOf(
    'function',
  );

  const input = new PassThrough();
  const output = Object.assign(new PassThrough(), { columns: 80, rows: 24 });
  const terminal = new VirtualTerminal(80, 24);
  const frames: string[] = [];

  output.on('data', (chunk: Buffer) => terminal.write(chunk.toString()));

  const answer = (pathInput as PathInput)(
    { extensions: ['.json'], message: '¿Qué archivo cargamos?' },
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
  it.fails(
    'al abrir sugiere las carpetas y los .json de la carpeta personal, sin otros archivos ni ocultos',
    async () => {
      // Tests primero (lote en el asistente): pasa a it() al implementarlo.
      const { frames } = await run([]);
      const opened = frames[0] ?? '';

      expect(opened).toMatch(folderRow('Descargas'));
      expect(opened).toMatch(folderRow('Documentos'));
      expect(opened).toContain('lote-facturas.json');
      expect(opened).not.toContain('notas.txt');
      expect(opened).not.toContain('.oculta');
    },
  );

  it.fails('Tab completa la única carpeta que coincide y pasa a sugerir lo de adentro', async () => {
    // Tests primero (lote en el asistente): pasa a it() al implementarlo.
    const { frames } = await run(['Doc', TAB]);
    const completed = frames.at(-1) ?? '';

    expect(completed).toMatch(/Documentos[\\/]/);
    expect(completed).toMatch(folderRow('Facturas 2026'));
    expect(completed).toContain('lote.json');
    expect(completed).not.toContain('otro.txt');
    expect(completed).not.toMatch(folderRow('Descargas'));
  });

  it.fails('con dos que coinciden, Tab no elige una: deja las dos sugeridas', async () => {
    // Tests primero (lote en el asistente): pasa a it() al implementarlo.
    const { frames } = await run(['D', TAB]);
    const after = frames.at(-1) ?? '';

    expect(after).toMatch(folderRow('Descargas'));
    expect(after).toMatch(folderRow('Documentos'));
    expect(after).not.toMatch(/Documentos[\\/].*lote\.json/s);
  });

  it.fails('Tab completa un .json y Enter devuelve su ruta absoluta', async () => {
    // Tests primero (lote en el asistente): pasa a it() al implementarlo.
    const { answer } = await run(['Doc', TAB, 'lo', TAB, ENTER]);

    expect(answer).toBe(join(home.path, 'Documentos', 'lote.json'));
  });

  it.fails('acepta la ruta pegada o arrastrada entre comillas, con espacios', async () => {
    // Tests primero (lote en el asistente): pasa a it() al implementarlo.
    const target = join(home.path, 'Documentos', 'Facturas 2026', 'lote.json');

    writeFileSync(target, '[]');

    const { answer } = await run([`'${target}'`, ENTER]);

    expect(answer).toBe(target);
  });

  // En Windows la barra invertida es el separador, no un escape (normalizeDroppedPath).
  it.skipIf(process.platform === 'win32').fails(
    'acepta la ruta arrastrada desde la Terminal de macOS, con los espacios escapados',
    async () => {
      // Tests primero (lote en el asistente): pasa a it() al implementarlo.
      const target = join(home.path, 'Documentos', 'Facturas 2026', 'lote.json');

      writeFileSync(target, '[]');

      const { answer } = await run([`${target.replace(/ /g, '\\ ')} `, ENTER]);

      expect(answer).toBe(target);
    },
  );
});
