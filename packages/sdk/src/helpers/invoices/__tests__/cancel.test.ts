import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ArcaServices } from '../../../arca/services/index.js';
import { calcularImportes } from '../../amounts/amounts.js';
import type { OpcionesAnulacion } from '../cancel.js';
import { createInvoices } from '../invoices.js';
import { prepare } from '../mapping.js';
import type { Venta } from '../types.js';
import { validar } from '../validate.js';

const cuit = '20333333334';
const c: Venta = { fecha: '2026-12-01', items: [{ precio: 1500 }], letra: 'C', puntoVenta: 4 };
const a: Venta = {
  fecha: '2026-12-01',
  items: [
    { iva: 21, precio: 100.33 },
    { iva: 10.5, precio: 50.01 },
    { iva: 'exento', precio: 10 },
    { iva: 'no gravado', precio: 5 },
  ],
  letra: 'A',
  preciosConIva: false,
  puntoVenta: 4,
  receptor: { condicionIva: 'responsable inscripto', documento: { numero: '30500010912', tipo: 'CUIT' } },
  tributos: [{ alicuota: 3, base: 150.34, descripcion: 'IIBB', id: 2, importe: 4.51 }],
};
const issuing = vi.fn();

/** Anula un comprobante que ARCA tiene como lo emitiría el SDK, con `changes` encima. */
const cancel = async (venta: Venta, opciones?: OpcionesAnulacion, changes: object = {}) => {
  const { comprobante, detail } = prepare(venta, cuit, Date.now());
  const wsfe = {
    FECAESolicitar: issuing,
    FECompConsultar: async () =>
      Promise.resolve({
        FECompConsultarResult: { ResultGet: { ...detail, CbteDesde: 7, CbteHasta: 7, ...changes } },
      }),
  } as unknown as ArcaServices['wsfe'];

  return createInvoices({ wsfe }, { cuit, entorno: 'testing' }).prepararAnulacion(
    { numero: 7, puntoVenta: 4, tipo: comprobante.tipo },
    opciones,
  );
};
const totalOf = (venta: Venta) => prepare(venta, cuit, Date.now()).comprobante.total;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-10T15:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('la nota que anula', () => {
  it('una C', async () => {
    expect(await cancel(c)).toEqual({
      asociado: { fecha: '2026-12-01', numero: 7, puntoVenta: 4, tipo: 11 },
      clase: 'nota de credito',
      items: [{ precio: 1500 }],
      letra: 'C',
      puntoVenta: 4,
    });
    expect(issuing).not.toHaveBeenCalled();
  });

  it('una A con todo: mismos importes, receptor y tributos', async () => {
    const note = await cancel(a);
    const original = prepare(a, cuit, Date.now());
    const prepared = prepare(note, cuit, Date.now());

    expect(prepared.detail).toMatchObject({ ...original.detail, CbteFch: '20261210' });
    expect(prepared.comprobante.tipo).toBe(3);
    expect(note.receptor).toEqual(a.receptor);
    expect(validar(note, { cuit })).toEqual([]);
  });

  it.each([
    ['nota de debito', 'nota de credito'],
    ['nota de credito', 'nota de debito'],
    ['recibo', 'nota de credito'],
  ])('a una %s la anula una %s', async (clase, expected) => {
    const asociado = clase === 'recibo' ? {} : { asociado: { numero: 1, puntoVenta: 4, tipo: 11 } };

    expect(await cancel({ ...c, clase, ...asociado } as Venta)).toMatchObject({ clase: expected });
  });

  it('un servicio conserva el período, y el pago vence como mucho antes hoy', async () => {
    const servicio = { desde: '2026-11-01', hasta: '2026-11-30', vencimientoPago: '2026-12-01' };
    const service: Venta = { ...c, concepto: 'servicios', servicio };

    expect(await cancel(service)).toMatchObject({
      concepto: 'servicios',
      servicio: { ...servicio, vencimientoPago: '2026-12-10' },
    });
    expect(await cancel({ ...service, servicio: { ...servicio, vencimientoPago: '2026-12-20' } })).toMatchObject({
      servicio: { vencimientoPago: '2026-12-20' },
    });
  });

  it('en dólares, con la cotización del original', async () => {
    const moneda = { codigo: 'DOL', cotizacion: 1450.5, seCobraEnElla: true };

    expect((await cancel({ ...c, moneda })).moneda).toEqual({ codigo: 'DOL', cotizacion: 1450.5 });
  });
});

describe('una parte', () => {
  it('reparte entre las alícuotas y los tributos', async () => {
    const note = await cancel(a, { importe: '100.00' });

    expect(totalOf(note)).toBe(100);
    expect(note.items).toHaveLength(4);
    expect(note.tributos).toHaveLength(1);
  });

  it.each([0, '1500.01', 'mil'])('%s no se puede', async (importe) => {
    await expect(cancel(c, { importe })).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
  });

  it('con cualquier venta, la nota da justo lo pedido', async () => {
    const cents = (min: number, max: number) => fc.integer({ max, min }).map((value) => value / 100);
    const item = fc.record({
      iva: fc.constantFrom(
        0 as const,
        2.5 as const,
        5 as const,
        10.5 as const,
        21 as const,
        27 as const,
        'exento' as const,
      ),
      precio: cents(100, 10_000_000),
    });

    await fc.assert(
      fc.asyncProperty(
        fc.array(item, { maxLength: 6, minLength: 1 }),
        fc.boolean(),
        // Menor que los ítems: de una parte de centavos, algo siempre les toca.
        cents(1, 100),
        fc.double({ max: 1, min: 0, noNaN: true }),
        async (items, preciosConIva, tax, share) => {
          const venta: Venta = {
            items,
            letra: 'B',
            preciosConIva,
            puntoVenta: 4,
            tributos: [{ alicuota: 1, base: tax, descripcion: 'x', id: 2, importe: tax }],
          };
          const total = totalOf(venta);
          const importe = Math.max(2, Math.floor(total * 100 * share)) / 100;

          expect(totalOf(await cancel(venta))).toBe(total);
          expect(totalOf(await cancel(venta, { importe }))).toBe(importe);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('lo que no se puede anular bien, no se adivina', () => {
  it('si ARCA no tiene la condición de IVA, hay que decirla', async () => {
    const changes = { CondicionIVAReceptorId: undefined };

    await expect(cancel(a, {}, changes)).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
    expect(await cancel(a, { condicionIva: 'monotributo' }, changes)).toMatchObject({
      receptor: { condicionIva: 'monotributo' },
    });
  });

  it.each<[string, object, string]>([
    ['un resumen de varios', { CbteHasta: 9 }, 'ENTRADA_INVALIDA'],
    ['un documento que el SDK no conoce', { DocTipo: 94 }, 'RESPUESTA_ILEGIBLE'],
    [
      'una alícuota que el SDK no conoce',
      { Iva: { AlicIva: [{ BaseImp: 1, Id: 77, Importe: 1 }] } },
      'RESPUESTA_ILEGIBLE',
    ],
    ['partes que no suman', { ImpTotal: 1 }, 'RESPUESTA_ILEGIBLE'],
    ['moneda sin cotización', { MonCotiz: undefined, MonId: 'DOL' }, 'RESPUESTA_ILEGIBLE'],
    ['sin moneda', { MonId: undefined }, 'RESPUESTA_ILEGIBLE'],
    [
      'un tributo sin código',
      { Tributos: { Tributo: [{ Alic: 3, BaseImp: 150.34, Importe: 4.51 }] } },
      'RESPUESTA_ILEGIBLE',
    ],
    [
      'un tributo sin alícuota',
      { Tributos: { Tributo: [{ BaseImp: 150.34, Id: 2, Importe: 4.51 }] } },
      'RESPUESTA_ILEGIBLE',
    ],
    ['un servicio sin período', { Concepto: 2 }, 'RESPUESTA_ILEGIBLE'],
  ])('%s', async (_case, changes, codigo) => {
    await expect(cancel(a, {}, changes)).rejects.toMatchObject({ codigo });
  });

  it('uno que no existe, o una FCE sin decir si anula', async () => {
    const wsfe = {
      FECompConsultar: async () =>
        Promise.resolve({ FECompConsultarResult: { Errors: { Err: [{ Code: 602, Msg: 'No existe' }] } } }),
    } as unknown as ArcaServices['wsfe'];
    const { prepararAnulacion } = createInvoices({ wsfe }, { cuit, entorno: 'testing' });

    await expect(prepararAnulacion({ numero: 7, puntoVenta: 4, tipo: 11 })).rejects.toThrow('no tiene ese comprobante');
    await expect(prepararAnulacion({ numero: 7, puntoVenta: 4, tipo: 201 })).rejects.toThrow('anulaFce');
  });
});

it('los importes de la nota son los del original aunque los precios fueran sin IVA', async () => {
  const note = await cancel(a);

  expect(calcularImportes(note).alicuotas).toEqual(calcularImportes(a).alicuotas);
});
