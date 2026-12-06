import { afterEach, describe, expect, it, vi } from 'vitest';

import { uiSymbol, withIcon } from '../symbols';

describe('uiSymbol', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses the unicode symbol by default', () => {
    expect(uiSymbol('check')).toBe('✓');
  });

  it('uses the ascii fallback with ARCLI_ASCII=1', () => {
    vi.stubEnv('ARCLI_ASCII', '1');

    expect(uiSymbol('check')).toBe('v');
  });
});

// UI-49: el ícono de un botón va adelante, como la flecha de "← Volver".
describe('withIcon', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('pone el ícono Unicode adelante del texto', () => {
    expect(withIcon('check', 'Sí, emitir ahora')).toBe('✓ Sí, emitir ahora');
    expect(withIcon('cross', 'No, dejarlo')).toBe('✕ No, dejarlo');
    expect(withIcon('edit', 'No, editar datos')).toBe('✎ No, editar datos');
    expect(withIcon('back', 'Volver')).toBe('← Volver');
  });

  it('con ARCLI_ASCII=1, el respaldo ASCII', () => {
    vi.stubEnv('ARCLI_ASCII', '1');

    expect(withIcon('check', 'Sí')).toBe('v Sí');
    expect(withIcon('cross', 'No')).toBe('x No');
    expect(withIcon('edit', 'No, editar datos')).toBe('~ No, editar datos');
    expect(withIcon('back', 'Volver')).toBe('< Volver');
  });
});
