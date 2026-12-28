import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { setActiveTheme, stripAnsi, UI_THEME } from '../../../ui';
import { listSelect } from '../list-select';
import { multiSelect } from '../multi-select';
import { chooseManyStep, chooseOne } from '../prompts';

vi.mock('../list-select', () => ({ listSelect: vi.fn() }));
vi.mock('../multi-select', () => ({ multiSelect: vi.fn() }));

const selectMock = vi.mocked(listSelect);
const multiMock = vi.mocked(multiSelect);
const DESCRIPTION = 'Las copias de este entorno, como `arcli datos copias`';
let stdoutTTY: boolean | undefined;

/** La descripción de la opción marcada, como la dibuja el menú del asistente. */
async function renderedDescription(): Promise<string> {
  selectMock.mockResolvedValueOnce('copias' as never);
  await chooseOne('¿Qué querés ver?', [{ description: DESCRIPTION, name: 'Copias', value: 'copias' }]);

  const { theme } = selectMock.mock.calls.at(-1)?.[0] as unknown as {
    theme: { style: { description: (text: string) => string } };
  };

  return theme.style.description(DESCRIPTION);
}

beforeEach(() => {
  stdoutTTY = process.stdout.isTTY;
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.stubEnv('NO_COLOR', '');
  // 256 colores, como la terminal que simula TERM: en 16, `code` va con otro color.
  vi.stubEnv('FORCE_COLOR', '2');
  vi.stubEnv('ARCLI_ASCII', '');
  vi.stubEnv('TERM', 'xterm-256color');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: stdoutTTY });
});

describe('descripción de una opción del asistente', () => {
  it('con color, el comando va con el color code y sin backticks, y el resto en info', async () => {
    const description = await renderedDescription();

    expect(description).toContain(`${UI_THEME.colors.code}arcli datos copias\u001B[39m`);
    expect(description.startsWith(UI_THEME.colors.info)).toBe(true);
    expect(stripAnsi(description)).toBe('Las copias de este entorno, como arcli datos copias\n');
  });

  it('con un tema, los colores de la pregunta son los suyos', async () => {
    vi.stubEnv('FORCE_COLOR', '3');
    setActiveTheme('dracula');
    onTestFinished(() => setActiveTheme(undefined));

    const description = await renderedDescription();
    const { theme } = selectMock.mock.calls.at(-1)?.[0] as unknown as {
      theme: { style: { highlight: (text: string) => string } };
    };

    expect(theme.style.highlight('x')).toBe('\u001B[38;2;139;233;253mx\u001B[39m');
    expect(description).toContain('\u001B[38;2;');
  });

  it('sin color, como hoy', async () => {
    vi.stubEnv('NO_COLOR', '1');

    expect(await renderedDescription()).toBe(`${DESCRIPTION}\n`);
  });

  it('en los opcionales (multiSelect de verdad), un dato con backticks queda tal cual y el comando se pinta', async () => {
    const { multiSelect: realMultiSelect } = await vi.importActual<typeof import('../multi-select')>('../multi-select');

    multiMock.mockResolvedValueOnce([] as never);
    await chooseManyStep('¿Agregamos algún opcional?', [
      { description: 'Para ACME `SA`, como `--descripcion`', name: 'Descripción', value: 'descripcion' },
    ]);

    const config = multiMock.mock.calls.at(-1)?.[0] as Parameters<typeof realMultiSelect>[0];
    const input = new PassThrough();
    const output = new PassThrough();
    let screen = '';

    output.on('data', (chunk: Buffer) => {
      screen += chunk.toString();
    });

    const answer = realMultiSelect(config, { input, output });

    await new Promise((resolve) => setTimeout(resolve, 10));
    input.write('\r');
    await answer;

    expect(stripAnsi(screen)).toContain('Para ACME `SA`, como --descripcion');
    expect(screen).toContain(`${UI_THEME.colors.code}--descripcion\u001B[39m`);
  });
});
