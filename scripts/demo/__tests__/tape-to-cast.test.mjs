import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const RUNNER = resolve('scripts/demo/tape-to-cast.py');

// Usa un pty de verdad: en Windows no hay, y las demos se graban en macOS.
describe.skipIf(process.platform === 'win32')('tape-to-cast.py', () => {
  let folder = '';

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'arcli-cast-'));
  });
  afterAll(() => rmSync(folder, { force: true, recursive: true }));

  const file = (name, text) => {
    writeFileSync(join(folder, name), text);
    return join(folder, name);
  };
  const env = () => ({ ARCLI_DEMO_HOME: folder, PATH: process.env.PATH });

  it('graba lo que se ve, sin lo de Hide, con la ventana del guion', () => {
    const tape = file(
      'demo.tape',
      [
        'Set FontSize 15',
        'Set Width 1000',
        'Set Height 780',
        'Set Padding 20',
        'Set WindowBar Colorful',
        'Set TypingSpeed 5ms',
        'Hide',
        'Type "echo oculto && clear" Enter',
        'Sleep 4s',
        'Show',
        'Type "echo hola" Enter Sleep 500ms',
      ].join('\n'),
    );
    const cast = join(folder, 'demo.cast');

    execFileSync('python3', [RUNNER, tape, cast], { env: env() });
    const [header, ...events] = readFileSync(cast, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const seen = events.map((event) => event[2]).join('');

    expect(header).toEqual({ height: 39, version: 2, width: 106 });
    expect(seen).toContain('hola\r\n');
    expect(seen).not.toContain('oculto');
    // Lo oculto no ocupa tiempo: queda lo tipeado y la ultima pausa.
    expect(events.at(-1)[0]).toBeLessThan(4);
  });

  it.each([
    ['Screenshot a.png', 'mal.tape:1: comando no soportado: Screenshot'],
    ['Set Framerate 30', 'mal.tape:1: Set Framerate no está soportado'],
    ['Type "a" Sleep', 'mal.tape:1: a Sleep le falta un valor'],
  ])('corta ante "%s"', (line, message) => {
    const run = spawnSync('python3', [RUNNER, file('mal.tape', line), join(folder, 'mal.cast')], {
      encoding: 'utf8',
      env: env(),
    });

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(message);
  });

  it('no escribe la grabacion si se ve el CUIT, con un color en el medio y en dos escrituras', () => {
    // Lo tipeado tiene las dos mitades separadas: el numero entero solo aparece en lo que escribe el comando.
    const tape = file('cuit.tape', `Type "printf '201234'; sleep 0.2; printf '\\e[31m56786'" Enter Sleep 2s`);
    const run = spawnSync('python3', [RUNNER, tape, join(folder, 'cuit.cast')], {
      encoding: 'utf8',
      env: { ...env(), ARCLI_DEMO_CUIT: '20123456786' },
    });

    expect(run.stderr).toContain('muestra el CUIT');
    expect(existsSync(join(folder, 'cuit.cast'))).toBe(false);
  });

  it('no escribe la grabacion si se ve una carpeta de la maquina', () => {
    const tape = file('ruta.tape', 'Type "echo $HOME" Enter Sleep 2s');
    const run = spawnSync('python3', [RUNNER, tape, join(folder, 'ruta.cast')], { encoding: 'utf8', env: env() });

    expect(run.stderr).toContain('muestra una carpeta de esta máquina');
    expect(existsSync(join(folder, 'ruta.cast'))).toBe(false);
  });
});
