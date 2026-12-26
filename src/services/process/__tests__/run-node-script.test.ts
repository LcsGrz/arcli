import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runNodeScript } from '../run-node-script';

const program = vi.hoisted(() => ({ isStandalone: false }));

vi.mock('../../../lib/standalone-program', () => ({ isStandaloneProgram: () => program.isStandalone }));

let folder = '';

beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'arcli-script-'))));
afterEach(() => rmSync(folder, { force: true, recursive: true }));

function script(code: string): string {
  const path = join(folder, 'script.cjs');

  writeFileSync(path, code);

  return path;
}

describe('runNodeScript', () => {
  it('pasa los argumentos sin shell y da el código y las dos salidas', async () => {
    const echo = script(
      `console.log(JSON.stringify(process.argv.slice(2))); console.error('mal'); process.exitCode = 3;`,
    );
    const args = ['--cliente=$(whoami); echo "x"', 'a b', '*'];

    expect(await runNodeScript(echo, args, new AbortController().signal)).toEqual({
      code: 3,
      stderr: 'mal\n',
      stdout: `${JSON.stringify(args)}\n`,
    });
  });

  it('suma las variables que recibe a las de este proceso', async () => {
    vi.stubEnv('ARCLI_PRUEBA', 'de antes');

    const print = script('console.log(process.env.ARCLI_PRUEBA, process.env.ARCLI_EMISOR);');
    const { stdout } = await runNodeScript(print, [], new AbortController().signal, { ARCLI_EMISOR: '20111111112' });

    vi.unstubAllEnvs();
    expect(stdout).toBe('de antes 20111111112\n');
  });

  it('al cortarlo, termina recién cuando el proceso ya no está', async () => {
    const abort = new AbortController();
    const running = runNodeScript(script('setInterval(() => {}, 1000);'), [], abort.signal);

    abort.abort();

    expect(await running).toMatchObject({ code: null });
  });

  it('en el programa armado no pasa el script: va adentro, y llegaría como un argumento de más', async () => {
    program.isStandalone = true;

    try {
      // Acá `process.execPath` es Node: con solo los argumentos, corre el código que se le pasa.
      const { stdout } = await runNodeScript('/$bunfs/root/arcli', ['-p', '"solo"'], new AbortController().signal);

      expect(stdout).toBe('solo\n');
    } finally {
      program.isStandalone = false;
    }
  });

  it('ya cortado, no lanza nada', async () => {
    await expect(runNodeScript(script(''), [], AbortSignal.abort())).rejects.toThrow('aborted');
  });
});
