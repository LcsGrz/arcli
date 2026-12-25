import { describe, expect, it } from 'vitest';

import type { Receptor, Venta } from '../types.js';
import { fechasValidas, type OpcionesValidar, tiposAsociables, validar } from '../validate.js';

const hoy = '2026-12-10';
const cuit = '20333333334';
const empresa: Receptor = {
  condicionIva: 'responsable inscripto',
  documento: { numero: '30-50001091-2', tipo: 'CUIT' },
};
const c: Venta = { items: [{ precio: 1500 }], letra: 'C', puntoVenta: 1 };
const b: Venta = { items: [{ iva: 21, precio: 1210 }], letra: 'B', preciosConIva: true, puntoVenta: 1 };
const a: Venta = {
  items: [{ iva: 21, precio: 1210 }],
  letra: 'A',
  preciosConIva: true,
  puntoVenta: 1,
  receptor: empresa,
};
const servicio = { desde: '2026-12-01', hasta: '2026-12-31', vencimientoPago: '2026-12-31' };
const factura = { numero: 1, puntoVenta: 1, tipo: 11 };
const nota = { asociado: factura, clase: 'nota de credito' };
const periodo = (desde: string, hasta: string) => ({
  asociado: { periodo: { desde, hasta } },
  clase: 'nota de credito',
});

/** Cada problema como `campo codigo`. */
const problems = (base: Venta, changes: object = {}, options: OpcionesValidar = {}) =>
  validar({ ...base, ...changes } as Venta, { cuit, hoy, ...options }).map(({ campo, codigo }) =>
    [campo, codigo].filter((part) => part !== undefined).join(' '),
  );

describe('lo que está bien no tiene problemas', () => {
  it.each<[string, Venta, object]>([
    ['una C', c, {}],
    ['una B', b, {}],
    ['una A', a, {}],
    ['una M', a, { letra: 'M' }],
    ['un recibo', c, { clase: 'recibo' }],
    [
      'servicios, y el pago vence el mismo día',
      c,
      { concepto: 'servicios', servicio: { ...servicio, vencimientoPago: hoy } },
    ],
    ['productos 5 días antes', c, { fecha: '2026-12-05' }],
    ['productos 5 días después', c, { fecha: '2026-12-15' }],
    ['servicios 10 días antes', c, { concepto: 'servicios', fecha: '2026-11-30', servicio }],
    ['una nota', c, nota],
    ['una nota por un período que termina ese día', c, periodo('2026-11-01', hoy)],
    ['una nota A sobre una M: no está probado, decide ARCA', a, { ...nota, asociado: { ...factura, tipo: 51 } }],
    ['una nota sobre un tipo que el SDK no conoce', c, { ...nota, asociado: { ...factura, tipo: 49 } }],
    ['una C a un responsable inscripto', c, { receptor: empresa }],
    ['$ 9.999.999,99 sin identificar', c, { items: [{ precio: '9999999.99' }] }],
    ['$ 10.000.000 identificado', c, { items: [{ precio: 10_000_000 }], receptor: empresa }],
    ['dólares', c, { moneda: { codigo: 'DOL', cotizacion: 1450 } }],
    ['una moneda que puede valer 1 peso', c, { moneda: { codigo: '019', cotizacion: 1 } }],
  ])('%s', (_case, base, changes) => {
    expect(problems(base, changes)).toEqual([]);
  });
});

describe('las reglas de ARCA', () => {
  const uncategorized = {
    receptor: { condicionIva: 'no categorizado', documento: { numero: '23000000000', tipo: 'CUIT' } },
  };

  it.each<[string, Venta, object, string]>([
    ['productos 6 días antes', c, { fecha: '2026-12-04' }, 'fecha 10016'],
    ['productos 6 días después', c, { fecha: '2026-12-16' }, 'fecha 10016'],
    ['servicios 11 días antes', c, { concepto: 'servicios', fecha: '2026-11-29', servicio }, 'fecha 10016'],
    [
      'un servicio al revés',
      c,
      { concepto: 'servicios', servicio: { ...servicio, desde: '2027-01-01' } },
      'servicio.desde 10032',
    ],
    [
      'un pago ya vencido',
      c,
      { concepto: 'servicios', servicio: { ...servicio, vencimientoPago: '2026-12-09' } },
      'servicio.vencimientoPago 10036',
    ],
    ['una A a un exento', a, { receptor: { ...empresa, condicionIva: 'exento' } }, 'receptor.condicionIva 10243'],
    ['una B a un responsable inscripto', b, { receptor: empresa }, 'receptor.condicionIva 10243'],
    [
      'a uno mismo',
      a,
      { receptor: { ...empresa, documento: { numero: '20-33333333-4', tipo: 'CUIT' } } },
      'receptor.documento 10069',
    ],
    ['$ 10.000.000 sin identificar', c, { items: [{ precio: 10_000_000 }] }, 'receptor 10015'],
    [
      'lo mismo en dólares',
      c,
      { items: [{ precio: 7750 }], moneda: { codigo: 'DOL', cotizacion: 1290.322_581 } },
      'receptor 10015',
    ],
    ['una B a un no categorizado sin el tributo', b, uncategorized, 'tributos 10067'],
    ['una nota C sobre una B', c, { ...nota, asociado: { ...factura, tipo: 6 } }, 'asociado.tipo 10040'],
    ['un período de antes de 2006', c, periodo('2005-12-31', hoy), 'asociado.periodo.desde 10206'],
    ['un período al revés', c, periodo('2026-12-02', '2026-12-01'), 'asociado.periodo.desde 10207'],
    ['un período que termina después', c, periodo('2026-12-01', '2026-12-11'), 'asociado.periodo.hasta 10208'],
    ['pesos con cotización', c, { moneda: { codigo: 'PES', cotizacion: 2 } }, 'moneda.cotizacion 10039'],
    ['dólares a 1 peso', c, { moneda: { codigo: 'DOL', cotizacion: 1 } }, 'moneda.cotizacion 10119'],
  ])('%s', (_case, base, changes, expected) => {
    expect(problems(base, changes)).toEqual([expected]);
  });

  it('con el tributo 13, a un no categorizado sí', () => {
    const tributos = [{ alicuota: 10.5, base: 1000, descripcion: 'Percepción', id: 13, importe: 105 }];

    expect(problems(b, { ...uncategorized, tributos })).toEqual([]);
  });

  it('un tributo cuenta para llegar al tope', () => {
    const tributos = [{ alicuota: 0, base: 0, descripcion: 'x', id: 99, importe: '0.01' }];

    expect(problems(c, { items: [{ precio: '9999999.99' }], tributos })).toEqual(['receptor 10015']);
  });

  it('los productos no pasan de mes para adelante', () => {
    expect(problems(c, { fecha: '2027-01-01' }, { hoy: '2026-12-29' })).toEqual(['fecha 10152']);
    expect(problems(c, { fecha: '2026-12-31' }, { hoy: '2026-12-29' })).toEqual([]);
  });
});

describe('todo junto', () => {
  it.each([a, b, c])('un receptor sin condición de IVA no se toma como consumidor final ($letra)', (base) => {
    expect(problems(base, { receptor: { documento: empresa.documento } })).toEqual(['receptor.condicionIva']);
  });

  it('un servicio que quedó en una venta de productos no se manda, y no es un problema', () => {
    const old = { desde: '2026-12-31', hasta: '2026-12-01', vencimientoPago: '2026-01-01' };

    expect(problems(c, { servicio: old })).toEqual([]);
  });

  it('lo mal escrito y lo que ARCA rechazaría, cada uno con su campo', () => {
    expect(
      problems(c, {
        concepto: 'servicios',
        fecha: '2026-10-01',
        items: [{ precio: -1 }],
        moneda: { codigo: 'DOL', cotizacion: 0 },
        puntoVenta: 0,
        servicio: { desde: '2026-12-31', hasta: '2026-12-01', vencimientoPago: '31/12/2026' },
      }),
    ).toEqual(['puntoVenta', 'servicio.vencimientoPago', 'moneda', 'items', 'fecha 10016', 'servicio.desde 10032']);
  });

  it('desde JavaScript, un dato que falta es un problema y no una excepción', () => {
    expect(validar({ letra: 'C', puntoVenta: 1, receptor: {} } as unknown as Venta, { hoy })).toEqual(
      expect.arrayContaining([
        { campo: 'receptor.documento', mensaje: 'Falta un dato, o es de otro tipo.' },
        expect.objectContaining({ campo: 'items' }),
      ]),
    );
  });

  it('lo que no se puede escribir en el pedido también se ve', () => {
    expect(problems(c, { opcionales: [{ id: '1', valor: 'a\u0001' }] })).toEqual(['']);
  });
});

it('las fechas válidas, para un selector', () => {
  expect(fechasValidas('productos', '2026-12-29')).toEqual({ desde: '2026-12-24', hasta: '2026-12-31' });
  expect(fechasValidas('servicios', '2026-12-29')).toEqual({ desde: '2026-12-19', hasta: '2027-01-08' });
  expect(fechasValidas('productos', '2028-02-26')).toEqual({ desde: '2028-02-21', hasta: '2028-02-29' });
});

it('una nota corrige comprobantes de su letra', () => {
  expect(tiposAsociables('B')).toEqual([6, 8, 7, 9]);
});
