import { describe, expect, it } from 'vitest';

import { fitsArcaRewrite, isArcaRewrite, lettersLostInArca, toArcaText } from '../arca-rewrite';

describe('isArcaRewrite', () => {
  // Lo que contestó testing el 22/12/2026.
  it('con ¿ en lo que no es Latin-1, y lo demás igual', () => {
    expect(isArcaRewrite('Łódź O’Neill', '¿ód¿ O¿Neill')).toBe(true);
  });

  it('un emoji vuelve como dos ¿', () => {
    expect(isArcaRewrite('Café 🙂', 'Café ¿¿')).toBe(true);
    expect(isArcaRewrite('Café 🙂', 'Café ¿')).toBe(false);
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

describe('toArcaText', () => {
  it.each([
    ['apóstrofos', 'O’Neill ‘x’', "O'Neill 'x'"],
    ['comillas', '“ACME” „x‟', '"ACME" "x"'],
    ['rayas y guiones', 'a–b—c‑d−1', 'a-b-c-d-1'],
    ['primas de pies y pulgadas', '5′ 12″', '5\' 12"'],
    ['espacios raros', 'a\u2009b\u202fc\u3000d', 'a b c d'],
    ['espacios de ancho cero', '\ufeffAC\u200bME\u2060', 'ACME'],
    ['tildes sueltas (NFD)', 'Mun\u0303oz Pe\u0301rez', 'Muñoz Pérez'],
  ])('cambia %s', (_name, written, sent) => {
    expect(toArcaText(written)).toBe(sent);
  });

  it('todo Latin-1 imprimible queda igual, byte por byte', () => {
    const latin1 = Array.from({ length: 0x100 }, (_, code) => String.fromCharCode(code)).join('');

    expect(toArcaText(latin1)).toBe(latin1);
  });

  it.each(['Łódź', '€ 5…', 'Œuvre', 'Erdős', 'Жук', '株式会社', 'Café 🙂', '👨\u200d👩\u200d👧', 'می\u200cخواهم'])(
    'no toca las letras sin equivalente exacto: %s',
    (text) => {
      expect(toArcaText(text)).toBe(text);
    },
  );
});

describe('lettersLostInArca', () => {
  it('una vez cada una, en orden y como se ven', () => {
    expect(lettersLostInArca('Łódź Łuk €')).toEqual(['Ł', 'ź', '€']);
    expect(lettersLostInArca('👨\u200d👩\u200d👧 ❤\ufe0f')).toEqual(['👨\u200d👩\u200d👧', '❤\ufe0f']);
  });

  it('lo que no se ve, por su código', () => {
    expect(lettersLostInArca('ACME\u200e SA')).toEqual(['U+200E']);
  });

  it('nada en tildes, eñe, ü, °, & y ¿', () => {
    expect(lettersLostInArca('Muñoz & Pérez, ¿ü 5°?')).toEqual([]);
  });
});

describe('fitsArcaRewrite', () => {
  it('cualquier letra donde hay un ¿, y lo demás igual', () => {
    expect(fitsArcaRewrite("Łódź O'Neill", '¿ód¿ O¿Neill')).toBe(true);
    expect(fitsArcaRewrite('Lodz SA', '¿od¿ SRL')).toBe(false);
    expect(fitsArcaRewrite('ACME', '¿ACME')).toBe(false);
  });

  it('con solo ¿, espacios y signos no se sabe', () => {
    expect(fitsArcaRewrite('ACME', '¿¿¿¿')).toBe(false);
    expect(fitsArcaRewrite('AB-CD.', '¿¿-¿¿.')).toBe(false);
    expect(fitsArcaRewrite('Жук 7', '¿¿¿ 7')).toBe(true);
  });
});
