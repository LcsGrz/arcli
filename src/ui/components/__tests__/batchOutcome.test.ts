import { afterEach, describe, expect, it, vi } from 'vitest';

import { bold, colorize, stripAnsi } from '../../primitives/text';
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

  describe('con dot (el paginador del resultado)', () => {
    it('con color, un punto del color de cómo salió; el actual, el punto lleno en negrita', () => {
      vi.stubEnv('NO_COLOR', '');
      vi.stubEnv('FORCE_COLOR', '1');
      vi.stubEnv('ARCLI_ASCII', '');

      expect(batchOutcomeMark('ok', { dot: true })).toBe(colorize('●', 'success'));
      expect(batchOutcomeMark('warning', { dot: true })).toBe(colorize('●', 'warning'));
      expect(batchOutcomeMark('problem', { dot: true })).toBe(colorize('●', 'danger'));
      expect(batchOutcomeMark('problem', { current: true, dot: true })).toBe(colorize(bold('◉'), 'danger'));
      // Sin emitir ya tiene forma de punto propia.
      expect(batchOutcomeMark('pending', { dot: true })).toBe(colorize('◌', 'muted'));
    });

    it.each([
      ['NO_COLOR', { ARCLI_ASCII: '', FORCE_COLOR: '', NO_COLOR: '1' }, ['✓', '!', '✕'], '[✕]'],
      [
        'ARCLI_ASCII=1, aunque haya color',
        { ARCLI_ASCII: '1', FORCE_COLOR: '1', NO_COLOR: '' },
        ['v', '!', 'x'],
        '[x]',
      ],
    ])('con %s, el ícono, que se distingue solo', (_name, env, icons, current) => {
      for (const [key, value] of Object.entries(env)) {
        vi.stubEnv(key, value);
      }

      const plain = (['ok', 'warning', 'problem'] as const).map((outcome) =>
        stripAnsi(batchOutcomeMark(outcome, { dot: true })),
      );

      expect(plain).toEqual(icons);
      expect(stripAnsi(batchOutcomeMark('problem', { current: true, dot: true }))).toBe(current);
    });
  });
});
