import { afterEach, describe, expect, it, vi } from 'vitest';

import { describeLocalSaves, type LocalSaveSubject } from '../../modules/local-data/local-save.presenter';
import { at } from '../../testing/indices';
import { attentionNoticesPanel, stripAnsi } from '../../ui';

/**
 * El panel "Datos locales" (LIBRO-1 PR 2) a 40 columnas, sin color y en ASCII: entra entero y la lista de un lote
 * sigue alineada al texto al partirse (docs/design-system.md, "Listas").
 */

const columns = Object.getOwnPropertyDescriptor(process.stdout, 'columns');

afterEach(() => {
  vi.unstubAllEnvs();

  if (columns) {
    Object.defineProperty(process.stdout, 'columns', columns);
  } else {
    Reflect.deleteProperty(process.stdout, 'columns');
  }
});

const BATCH: readonly LocalSaveSubject[] = [42, 43, 44].map((number, position) => ({
  cae: `751234567890${number}`,
  environment: 'testing',
  number,
  pointOfSale: 3,
  report: position === 0 ? { kind: 'failed', reason: 'locked' } : { kind: 'skipped', reason: 'locked' },
  shortcut: 'fc',
}));

describe('el panel de un lote sin guardar', () => {
  it.each([
    ['Unicode', '', '•'],
    ['ASCII', '1', '-'],
  ])('%s, a 40 columnas y sin color: entra y la lista tiene sangría colgante', (_name, ascii, bullet) => {
    vi.stubEnv('ARCLI_ASCII', ascii);
    vi.stubEnv('NO_COLOR', '1');
    Object.defineProperty(process.stdout, 'columns', { configurable: true, value: 40 });

    const panel = attentionNoticesPanel('Datos locales', describeLocalSaves(BATCH));
    const lines = stripAnsi(panel).split('\n');
    const item = lines.findIndex((line) => line.includes(`${bullet} fc 42, 43 y`));

    expect(panel).toBe(stripAnsi(panel));
    expect(lines.every((line) => line.length <= 40)).toBe(true);
    expect(item).toBeGreaterThan(-1);

    // La línea que sigue al ítem arranca donde arranca el texto del ítem, no debajo de la viñeta.
    const textColumn = at(lines, item).indexOf(`${bullet} fc`) + bullet.length + 1;
    const next = lines[item + 1] ?? '';

    expect(next.slice(1, textColumn).trim()).toBe('');
    expect(next[textColumn]).not.toBe(' ');
  });
});
