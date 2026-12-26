import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { debugLog, isDebugging, setDebugOutput } from '../../lib/debug/debug-log';
import { panelText } from '../../testing/terminal-layout';
import { dataDirectory } from '../data-directory';
import { forwardDebug, startDebug, withDebugFlag } from '../debug';

let stderr = '';

beforeEach(() => {
  stderr = '';
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderr += String(chunk);

    return true;
  });
});

afterEach(() => {
  setDebugOutput(undefined);
  vi.restoreAllMocks();
});

const start = (argv: readonly string[], env: Record<string, string> = {}, assistant = false) =>
  startDebug({ argv, assistant, env });

describe('cuándo se prende', () => {
  it.each([
    [['fc', '--debug'], {}, true],
    [['fc'], { ARCLI_DEBUG: '1' }, true],
    [['fc'], { ARCLI_DEBUG: '0' }, false],
    [['fc'], {}, false],
  ] as const)('%j con %j: %s', (argv, env, on) => {
    start(argv, env);

    expect(isDebugging()).toBe(on);
    expect(stderr).toMatch(on ? /^\[debug\] \+\d+ms inicio arcli=\d.* node=v\d.* sistema=\w+-\w+\n$/ : /^$/);
  });
});

describe('en el asistente', () => {
  it('va al archivo, no a la pantalla, y al salir dice dónde quedó', () => {
    const once = vi.spyOn(process, 'once').mockReturnThis();

    start(['--debug'], {}, true);
    debugLog('espera', { ms: 5 });

    expect(stderr).toBe('');
    const file = `debug-${process.pid}.log`;

    expect(readFileSync(join(dataDirectory(), file), 'utf8')).toMatch(/ inicio .*\n.* espera ms=5\n$/);

    const onExit = once.mock.calls.find(([event]) => event === 'exit')?.[1] as () => void;

    onExit();
    // El renglón se puede cortar en medio del nombre, según el largo de la carpeta.
    expect(panelText(stderr).replaceAll(' ', '')).toContain(file);
  });
});

describe('en `arcli mcp`, los `arcli` que lanza', () => {
  const error = '\n{\n  "codigo": "X"\n}\n\n';
  const result = { code: 1, stderr: `[debug] +1ms inicio\n${error}[debug] +2ms error\n`, stdout: '{}' };

  it('llevan --debug y sus líneas pasan a stderr, fuera de la respuesta', () => {
    start(['mcp', '--debug']);
    stderr = '';

    expect(withDebugFlag(['estado', '--json'])).toEqual(['--debug', 'estado', '--json']);
    expect(forwardDebug(result)).toEqual({ ...result, stderr: error });
    expect(stderr).toBe('[debug] +1ms inicio\n[debug] +2ms error\n');
  });

  it('sin --debug quedan igual', () => {
    expect(withDebugFlag(['estado'])).toEqual(['estado']);
    expect(forwardDebug(result)).toBe(result);
  });
});
