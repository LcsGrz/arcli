import { describe, expect, it } from 'vitest';

import { isArcaRewrite } from '../arca-rewrite';

describe('isArcaRewrite', () => {
  // Lo que contestó testing el 22/12/2026.
  it('con ¿ en lo que no es Latin-1, y lo demás igual', () => {
    expect(isArcaRewrite('Łódź O’Neill', '¿ód¿ O¿Neill')).toBe(true);
  });

  it.each([
    ['el mismo texto', 'Muñoz', 'Muñoz'],
    ['otro texto', 'Łódź', 'Otro'],
    ['un ¿ en una letra que ARCA sí guarda', 'Muñoz', 'Mu¿oz'],
    ['las letras cambiadas y además otra cosa', 'Łódź SA', '¿ód¿ SRL'],
  ])('%s: no', (_name, sent, received) => {
    expect(isArcaRewrite(sent, received)).toBe(false);
  });
});
