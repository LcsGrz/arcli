import { afterEach, describe, expect, it, vi } from 'vitest';

import { bold, colorize } from '../../primitives/text';
import { type BatchOutcome, batchOutcomeMark } from '../batchOutcome';

afterEach(() => {
  vi.unstubAllEnvs();
});

const OUTCOMES: readonly BatchOutcome[] = ['ok', 'warning', 'problem', 'pending', 'excluded'];

describe('batchOutcomeMark', () => {
  it.each([
    ['Unicode', '', ['✓', '!', '✕', '◌', '○']],
    ['ARCLI_ASCII=1', '1', ['v', '!', 'x', 'o', '-']],
  ])('sin color (%s), un ícono distinto por estado; el actual, entre corchetes', (_name, ascii, icons) => {
    vi.stubEnv('NO_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', ascii);

    expect(OUTCOMES.map((outcome) => batchOutcomeMark(outcome))).toEqual(icons);
    expect(new Set(icons).size).toBe(OUTCOMES.length);
    expect(OUTCOMES.map((outcome) => batchOutcomeMark(outcome, { current: true }))).toEqual(
      icons.map((icon) => `[${icon}]`),
    );
  });

  it('con color, cada uno en el suyo; el actual también en negrita', () => {
    vi.stubEnv('NO_COLOR', '');
    vi.stubEnv('FORCE_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', '');

    expect(batchOutcomeMark('ok')).toBe(colorize('✓', 'success'));
    expect(batchOutcomeMark('warning')).toBe(colorize('!', 'warning'));
    expect(batchOutcomeMark('problem', { current: true })).toBe(colorize(bold('[✕]'), 'danger'));
    expect(batchOutcomeMark('excluded')).toBe(colorize('○', 'muted'));
  });
});
