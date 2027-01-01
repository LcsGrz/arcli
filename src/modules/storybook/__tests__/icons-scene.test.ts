import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { visibleWidth } from '../../../ui/primitives';
import { UI_THEME, type UiSymbolName } from '../../../ui/theme';
import { buttonExamples } from '../icons-scene';
import { renderStorybookShowcase } from '../showcase';

const NAMES = Object.keys(UI_THEME.symbols).filter((name): name is UiSymbolName => name in UI_THEME.symbols);
const SRC = join(__dirname, '../../..');

const plain = (value: string): string =>
  // eslint-disable-next-line no-control-regex
  value.replace(/\u001b\[[0-9;]*m/g, '');

/** El codigo de la app, sin los tests ni el storybook: donde tienen que estar los botones de los ejemplos. */
const appSource = (): string =>
  ['cli', 'modules']
    .flatMap((folder) =>
      readdirSync(join(SRC, folder), { recursive: true, encoding: 'utf8' }).map((file) => join(SRC, folder, file)),
    )
    .filter((file) => file.endsWith('.ts') && !/__tests__|storybook/.test(file))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');

describe('storybook iconos', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('muestra cada simbolo del tema con su ASCII, una sola vez', () => {
    const lines = plain(renderStorybookShowcase('iconos')).split('\n');

    for (const name of NAMES) {
      const { ascii, unicode } = UI_THEME.symbols[name];

      expect(lines.filter((line) => line === `${unicode}  ${name}  (ASCII: ${ascii})`)).toHaveLength(1);
    }
  });

  it('usa en los ejemplos de botones textos que existen en la app', () => {
    const source = appSource();

    expect(buttonExamples().length).toBeGreaterThan(0);

    for (const text of buttonExamples()) {
      expect(source).toContain(`'${text}`);
    }
  });

  it.each(['', '1'])('entra en 80 columnas (ARCLI_ASCII=%s)', (ascii) => {
    vi.stubEnv('ARCLI_ASCII', ascii);
    vi.stubEnv('COLUMNS', '80');
    const columns = process.stdout.columns;

    process.stdout.columns = 80;

    try {
      for (const line of renderStorybookShowcase('iconos').split('\n')) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(80);
      }
    } finally {
      process.stdout.columns = columns;
    }
  });
});
