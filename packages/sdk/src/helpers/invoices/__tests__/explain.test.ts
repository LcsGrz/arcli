import { describe, expect, it } from 'vitest';

import { explicar } from '../explain.js';

const explain = (codigo: number, mensaje = 'El texto de ARCA', servicio?: 'wsfe' | 'wsfex') =>
  explicar({ codigo, mensaje }, servicio);

describe('explicar', () => {
  it.each<[siguiente: string, campo: string | undefined, codigos: readonly number[]]>([
    ['corregir', 'puntoVenta', [10_005, 11_002]],
    ['reintentar', 'fecha', [10_016]],
    ['corregir', 'fecha', [10_152]],
    ['corregir', 'receptor.condicionIva', [10_243]],
    ['corregir', 'opcionales', [10_174]],
    ['reintentar', 'asociado', [10_154]],
    ['corregir', 'moneda.cotizacion', [10_119, 10_038]],
    ['corregir', 'receptor.documento', [10_017, 10_069]],
    ['reintentar', undefined, [500, 501, 502]],
    ['nada', undefined, [10_217, 10_236, 817, 10_235, 816]],
  ])('WSFE, %s en %s: %j', (siguiente, campo, codigos) => {
    for (const codigo of codigos) {
      const explanation = explain(codigo);

      expect(explanation).toMatchObject({ conocido: true, siguiente });
      expect('campo' in explanation ? explanation.campo : undefined).toBe(campo);
    }
  });

  it('antes de reintentar una falla de ARCA hay que mirar si salió', () => {
    expect(explain(501)).toMatchObject({ queHacer: expect.stringContaining('Consultar el último número') as string });
  });

  it.each<[text: string, codigos: readonly number[]]>([
    ['El número no es', [1535]],
    ['El punto de venta', [1510]],
    ['comprobante asociado', [1749, 2048]],
    ['a más de 5 días', [1500]],
    ['El CUIT del país', [1570, 1580]],
    ['La moneda no está', [1590, 1667]],
    ['exactamente la oficial', [1604]],
    ['En servicios', [2053]],
    ['incoterm', [1640, 1641, 1642]],
    ['permiso de embarque', [1720, 1730, 1740, 1750]],
    ['exportador', [1668]],
    ['La actividad', [2102, 2105]],
    ['nota de servicios', [2049, 2050, 2051]],
    ['fecha anterior', [2052]],
    ['la categoría de Monotributo', [15]],
    ['la categoría más alta', [14]],
    ['La nota de crédito supera', [17]],
  ])('WSFEX, "%s": %j', (text, codigos) => {
    for (const codigo of codigos) {
      expect(explain(codigo, undefined, 'wsfex')).toMatchObject({
        quePaso: expect.stringContaining(text) as string,
        siguiente: codigo < 20 ? 'nada' : 'corregir',
      });
    }
  });

  it('en exportación, el texto solo decide si no vino un código', () => {
    const mensaje = 'Permiso_existente debe ir vacío';

    expect(explain(1550, mensaje, 'wsfex')).toEqual({ conocido: false, quePaso: mensaje });
    expect(explain(0, 'Falta el permiso', 'wsfex')).toMatchObject({ conocido: true });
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
