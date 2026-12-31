import { describe, expect, it } from 'vitest';

import { escapeMarkup } from '../escape-markup';

describe('escapeMarkup', () => {
  it('escapa etiquetas y no escapa dos veces el &', () => {
    expect(escapeMarkup('<b>Pérez & Cía</b> &lt;')).toBe('&lt;b&gt;Pérez &amp; Cía&lt;/b&gt; &amp;lt;');
  });
});
