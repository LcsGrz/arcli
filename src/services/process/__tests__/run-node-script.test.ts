import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runNodeScript } from '../run-node-script';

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

  it('al cortarlo, termina recién cuando el proceso ya no está', async () => {
    const abort = new AbortController();
    const running = runNodeScript(script('setInterval(() => {}, 1000);'), [], abort.signal);

    abort.abort();

    expect(await running).toMatchObject({ code: null });
  });

  it('ya cortado, no lanza nada', async () => {
    await expect(runNodeScript(script(''), [], AbortSignal.abort())).rejects.toThrow('aborted');
  });
});
