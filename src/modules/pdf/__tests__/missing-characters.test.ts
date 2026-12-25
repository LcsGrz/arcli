import { describe, expect, it } from 'vitest';

import { missingCharacterNotices } from '../missing-characters';

const notice = (itemCount: number, ...texts: ReadonlyArray<readonly [field: string, characters: string[]]>) =>
  missingCharacterNotices({
    missingCharacters: { itemCount, texts: texts.map(([field, characters]) => ({ characters, field })) },
    path: '/a.pdf',
  });

const sentence = (described: string) => [
  `El PDF tiene un recuadro en lugar de los caracteres que no puede dibujar: ${described}. El comprobante emitido no cambia.`,
];

describe('missingCharacterNotices', () => {
  it('sin PDF, con error o con todo dibujado, nada', () => {
    expect(missingCharacterNotices(undefined)).toEqual([]);
    expect(missingCharacterNotices({ error: { code: 'PDF_GENERATION_ERROR', message: 'x' } })).toEqual([]);
    expect(missingCharacterNotices({ path: '/a.pdf' })).toEqual([]);
  });

  it('un solo aviso con cada dato y sus caracteres', () => {
    expect(notice(1, ['receptor.razonSocial', ['王', '芳']], ['emisor.razonSocial', ['😀']])).toEqual(
      sentence('"王" y "芳" en el nombre del receptor; "😀" en tu nombre o razón social'),
    );
  });

  it('la misma descripción en todos los renglones se nombra una vez', () => {
    expect(notice(2, ['items.0.descripcion', ['😀']], ['items.1.descripcion', ['😀']])).toEqual(
      sentence('"😀" en la descripción'),
    );
  });

  it('con ítems distintos, dice en cuál', () => {
    expect(notice(3, ['items.1.descripcion', ['😀']], ['items.2.codigo', ['王']])).toEqual(
      sentence('"王" en el código del ítem 3; "😀" en la descripción del ítem 2'),
    );
  });

  it('el ID impositivo está en dos datos del PDF y se nombra una vez', () => {
    expect(notice(1, ['receptor.documentoNro', ['王']], ['receptor.idImpositivo', ['王']])).toEqual(
      sentence('"王" en el ID impositivo del receptor'),
    );
  });

  it('un carácter que no se ve va por su código, y de un texto largo se listan los primeros', () => {
    expect(notice(1, ['receptor.domicilio', ['\t']])).toEqual(sentence('"U+0009" en el domicilio del receptor'));
    expect(notice(1, ['observaciones', [...'一二三四五六七八九十王芳']])[0]).toContain(
      '"十" y 2 más en las observaciones',
    );
  });

  it('un dato de una tabla de ARCA no tiene nombre propio', () => {
    expect(notice(1, ['divisa', ['王']])).toEqual(sentence('"王" en los datos del comprobante'));
  });
});
