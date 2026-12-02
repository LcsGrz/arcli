import { describe, expect, it } from 'vitest';

import { importPending } from '../../../testing/pending-module';

/**
 * DATOS-1 (docs/backlog/diseno-libro-1-4.md, "JSON"): `formatBytes`, el tamaño de una base o una copia como lo lee
 * una persona: `830 B`, `56 KB`, `1,2 MB`, con coma decimal. Va en src/lib/numbers/format-bytes.ts y en la tabla de
 * formatos de docs/design-system.md. Se supone base 1024 (`56 KB` son 57.344 bytes), como `ls -h` y el Explorador de
 * Windows.
 */

const { formatBytes } = await importPending<{ formatBytes: (bytes: number) => string }>(
  new URL('../format-bytes.ts', import.meta.url),
);

describe('formatBytes (DATOS-1)', () => {
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails.each([
    [0, '0 B'],
    [830, '830 B'],
    [1024, '1 KB'],
    [56 * 1024, '56 KB'],
    [Math.round(1.2 * 1024 * 1024), '1,2 MB'],
  ])('%i bytes se ven como %s', (bytes, expected) => {
    expect(formatBytes?.(bytes)).toBe(expected);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('los decimales van con coma, nunca con punto', () => {
    expect(formatBytes?.(Math.round(3.5 * 1024 * 1024))).toBe('3,5 MB');
    expect(formatBytes?.(Math.round(1.2 * 1024 * 1024))).not.toContain('.');
  });
});
