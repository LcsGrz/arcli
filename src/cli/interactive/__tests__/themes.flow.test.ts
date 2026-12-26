import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { setActiveTheme, stripAnsi } from '../../../ui';
import { chooseStep, confirm } from '../prompts';
import { runThemesMenu } from '../themes.flow';

/** Configuración > Temas de colores: mirar un tema, guardarlo o no, y el comando equivalente. */

vi.mock('../prompts', () => ({ chooseStep: vi.fn(), confirm: vi.fn(), fitPageSize: () => 12 }));

let directory = '';
let screen = '';

const configPath = () => join(directory, 'config.json');
const savedTheme = () => (JSON.parse(readFileSync(configPath(), 'utf8')) as { tema?: string }).tema;
const shown = () => stripAnsi(screen);

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-temas-'));
  screen = '';
  writeFileSync(configPath(), '{}');
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  vi.stubEnv('NO_COLOR', '1');
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    screen += String(chunk);

    return true;
  });
  vi.mocked(chooseStep).mockReset();
  vi.mocked(confirm).mockReset();
});

afterEach(() => {
  setActiveTheme(undefined);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(directory, { force: true, recursive: true });
});

describe('Temas de colores', () => {
  it('muestra el ejemplo, guarda lo confirmado, avisa del fondo y dice el comando', async () => {
    vi.mocked(chooseStep).mockResolvedValueOnce('github');
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await runThemesMenu();

    expect(savedTheme()).toBe('github');
    expect(shown()).toContain('PRODUCCIÓN');
    expect(shown()).toContain('Tema github guardado.');
    expect(shown()).toContain('en una terminal oscura se lee mal');
    expect(shown()).toContain('arcli temas usar github');
  });

  it('con "Ver otro" no guarda y vuelve a la lista hasta Volver', async () => {
    vi.mocked(chooseStep).mockResolvedValueOnce('dracula').mockResolvedValueOnce(BACK);
    vi.mocked(confirm).mockResolvedValueOnce(false);

    await runThemesMenu();

    expect(savedTheme()).toBeUndefined();
    expect(vi.mocked(chooseStep)).toHaveBeenCalledTimes(2);
  });

  it('el que ya está en uso no se pregunta', async () => {
    vi.mocked(chooseStep).mockResolvedValueOnce('arcli').mockResolvedValueOnce(BACK);

    await runThemesMenu();

    expect(confirm).not.toHaveBeenCalled();
    expect(shown()).toContain('es el que estás usando');
  });

  it('con el comando equivalente apagado no lo muestra', async () => {
    writeFileSync(configPath(), JSON.stringify({ asistente: { comandoEquivalente: false } }));
    vi.mocked(chooseStep).mockResolvedValueOnce('dracula');
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await runThemesMenu();

    expect(savedTheme()).toBe('dracula');
    expect(shown()).not.toContain('Esto equivale a:\n arcli temas usar');
    expect(shown().match(/arcli temas usar/g)).toBeNull();
  });
});
