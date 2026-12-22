import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderStorybookShowcase, STORYBOOK_SCENE_ORDER } from '../../../modules/storybook/showcase';
import { showStorybookScenes } from '../../interactive/prompts';
import { createProgram } from '../../program';

vi.mock('../../interactive/prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../interactive/prompts')>()),
  showStorybookScenes: vi.fn(async () => undefined),
}));

const original = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };

function setTerminal(interactive: boolean): void {
  Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: interactive });
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: interactive });
}

async function run(argv: string[]): Promise<string> {
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

  try {
    await createProgram().parseAsync(['node', 'arcli', 'storybook', ...argv]);

    return stdout.mock.calls.map(([chunk]) => String(chunk)).join('');
  } finally {
    stdout.mockRestore();
  }
}

beforeEach(() => {
  vi.stubEnv('NO_COLOR', '1');
  vi.mocked(showStorybookScenes).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: original.stdin });
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: original.stdout });
});

describe('arcli storybook', () => {
  it('en una terminal, sin escena, abre la vista de a una escena, en el orden de la salida completa', async () => {
    setTerminal(true);

    expect(await run([])).toBe('');
    expect(showStorybookScenes).toHaveBeenCalledOnce();

    const items = vi.mocked(showStorybookScenes).mock.calls[0]?.[0] ?? [];

    expect(items.map(({ index }) => index)).toEqual(STORYBOOK_SCENE_ORDER.map((_, position) => position + 1));
    expect(items[0]?.panel).toBe(renderStorybookShowcase('colores'));
    expect(items[1]?.panel).toBe(renderStorybookShowcase(STORYBOOK_SCENE_ORDER[1]));
  });

  it('sin terminal (a un archivo o un pipe) imprime todas las escenas seguidas, como siempre', async () => {
    setTerminal(false);

    const output = await run([]);

    expect(showStorybookScenes).not.toHaveBeenCalled();
    expect(output).toContain('COLORES UI');
    expect(output).toContain('ERRORES');
  });

  it('--completo imprime todas las escenas seguidas aunque haya terminal, igual que sin ella', async () => {
    setTerminal(false);

    const piped = await run([]);

    setTerminal(true);

    expect(await run(['--completo'])).toBe(piped);
    expect(showStorybookScenes).not.toHaveBeenCalled();
  });

  it('con una escena, la imprime sola, con o sin terminal', async () => {
    setTerminal(true);

    const output = await run(['errores']);

    expect(showStorybookScenes).not.toHaveBeenCalled();
    expect(output).toContain('ERRORES');
    expect(output).not.toContain('COLORES UI');
  });
});
