import { describe, expect, it } from 'vitest';

import { lowerFirst, titleCaseName, upperFirst } from '../title-case';

describe('titleCaseName: los nombres en mayúsculas de las tablas de ARCA', () => {
  it.each([
    ['ESTADOS UNIDOS', 'Estados Unidos'],
    ['REPUBLICA DE COREA', 'Republica de Corea'],
    ['TRINIDAD Y TOBAGO', 'Trinidad y Tobago'],
    ['GUINEA-BISSAU', 'Guinea-Bissau'],
    ['EL SALVADOR', 'El Salvador'],
    // Revisión de #362: las abreviaturas con puntos quedan como vienen y la elisión va en minúscula.
    ['EE.UU.', 'EE.UU.'],
    ['ISLAS VIRGENES (EE.UU.)', 'Islas Virgenes (EE.UU.)'],
    ["COTE D'IVOIRE", "Cote d'Ivoire"],
    ['COTE D’IVOIRE', 'Cote d’Ivoire'],
  ])('%s: %s', (name, expected) => {
    expect(titleCaseName(name)).toBe(expected);
  });
});

describe('upperFirst y lowerFirst: la primera letra', () => {
  it('upperFirst sube solo la primera letra', () => {
    expect(upperFirst('testing')).toBe('Testing');
    expect(upperFirst('ñandú SRL')).toBe('Ñandú SRL');
    expect(upperFirst('')).toBe('');
  });

  it('lowerFirst baja la primera letra para seguir una oración', () => {
    expect(lowerFirst('Falta la ruta del certificado')).toBe('falta la ruta del certificado');
    expect(lowerFirst('Él no')).toBe('él no');
    expect(lowerFirst('')).toBe('');
  });

  // Revisión de #362: `ARCA no respondió` no puede quedar `aRCA no respondió`.
  it.each(['ARCA no respondió', 'CUIT inválido', 'WSAA: token vencido', 'WSFEv1 no responde'])(
    'lowerFirst no toca una sigla: %s',
    (text) => {
      expect(lowerFirst(text)).toBe(text);
    },
  );
});
