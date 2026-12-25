import { describe, expect, it } from 'vitest';

import { explicar } from '../explain.js';

const explain = (codigo: number, mensaje = 'El texto de ARCA', servicio?: 'wsfe' | 'wsfex') =>
  explicar({ codigo, mensaje }, servicio);

describe('explicar', () => {
  it.each([
    10_005, 11_002, 10_016, 10_152, 10_243, 10_174, 10_154, 10_119, 10_038, 10_017, 10_217, 10_236, 817, 10_235, 816,
    10_069,
  ])('conoce el %i de WSFE, el de las A, B y C', (codigo) => {
    expect(explain(codigo).conocido).toBe(true);
  });

  it.each([
    1535, 1510, 1749, 2048, 1500, 1570, 1580, 1590, 1667, 1604, 2053, 1640, 1641, 1642, 1720, 1730, 1740, 1750, 1668,
    2102, 2105, 2049, 2050, 2051, 2052, 15, 14, 17,
  ])('conoce el %i de WSFEX, el de exportación', (codigo) => {
    expect(explain(codigo, undefined, 'wsfex').conocido).toBe(true);
  });

  it('dice qué pasó, dónde y cómo seguir', () => {
    expect(explain(10_069)).toEqual({
      campo: 'receptor.documento',
      conocido: true,
      queHacer: 'Usar el documento del cliente.',
      quePaso: 'El receptor es el mismo CUIT que emite.',
      siguiente: 'corregir',
    });
    // Un aviso viene con CAE: proponer emitir de nuevo lo duplicaría.
    expect(explain(10_236)).toMatchObject({ siguiente: 'nada' });
  });

  it.each([
    ['El CUIT no se encuentra registrado en los padrones de AFIP', 'receptor.documento'],
    ['El campo cuit receptora 20 no existe', 'receptor.documento'],
    ['El objeto IVA es obligatorio', 'items'],
  ])('por el texto, si el código no alcanza: %s', (mensaje, campo) => {
    expect(explain(10_015, mensaje)).toMatchObject({ campo });
  });

  it('el código manda sobre el texto', () => {
    expect(explain(2053, 'La cotización de la moneda', 'wsfex')).toMatchObject({
      quePaso: expect.stringContaining('En servicios') as string,
    });
  });

  it('uno desconocido devuelve lo que dijo ARCA, y un código de otro servicio no se confunde', () => {
    expect(explain(99_999)).toEqual({ conocido: false, quePaso: 'El texto de ARCA' });
    expect(explain(15)).toEqual({ conocido: false, quePaso: 'El texto de ARCA' });
  });
});
