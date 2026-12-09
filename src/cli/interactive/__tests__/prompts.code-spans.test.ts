import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi, UI_THEME } from '../../../ui';
import { listSelect } from '../list-select';
import { chooseOne } from '../prompts';

vi.mock('../list-select', () => ({ listSelect: vi.fn() }));

const selectMock = vi.mocked(listSelect);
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
  vi.stubEnv('FORCE_COLOR', '');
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

  it('sin color, como hoy', async () => {
    vi.stubEnv('NO_COLOR', '1');

    expect(await renderedDescription()).toBe(`${DESCRIPTION}\n`);
  });
});
