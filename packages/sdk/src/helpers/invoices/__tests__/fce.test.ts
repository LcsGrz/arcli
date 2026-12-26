import { describe, expect, it } from 'vitest';

import { simularArca } from '../../../testing/index.js';
import { addDays, todayInArgentina } from '../../validation/dates.js';
import { prepare } from '../mapping.js';
import type { Venta } from '../types.js';
import { validar } from '../validate.js';

const hoy = todayInArgentina(Date.now());
const CBU = '0110599520000012345678';
const receptor = {
  condicionIva: 'responsable inscripto',
  documento: { numero: '30500010912', tipo: 'CUIT' },
} as const;
const base = {
  items: [{ iva: 21, precio: 5_000_000 }],
  letra: 'A',
  preciosConIva: false,
  puntoVenta: 3,
  receptor,
} as const;
const factura = { ...base, fce: { cbu: CBU, transferencia: 'SCA', vencimientoPago: hoy } } as const;
const nota = {
  ...base,
  asociado: { fecha: hoy, numero: 1, puntoVenta: 3, tipo: 201 },
  clase: 'nota de credito',
  fce: { anula: false },
} as const;
const servicio = { desde: hoy, hasta: hoy, vencimientoPago: hoy };
const send = (venta: Venta) => prepare(venta, '20333333334', Date.now());

describe('lo que se manda', () => {
  it.each([
    ['A', 201],
    ['B', 206],
    ['C', 211],
  ] as const)('una factura %s es tipo %i', (letra, tipo) => {
    const items = letra === 'C' ? [{ precio: 6_000_000 }] : factura.items;

    expect(send({ ...factura, items, letra } as unknown as Venta).comprobante.tipo).toBe(tipo);
  });

  it('una factura de productos, con el vencimiento y los opcionales', () => {
    const { detail } = send({
      ...factura,
      fce: { ...factura.fce, alias: 'mi.alias' },
      opcionales: [{ id: '23', valor: 'OC 1' }],
    });

    expect(detail).toMatchObject({
      FchVtoPago: hoy.replaceAll('-', ''),
      Opcionales: {
        Opcional: [
          { Id: '2101', Valor: CBU },
          { Id: '2102', Valor: 'mi.alias' },
          { Id: '27', Valor: 'SCA' },
          { Id: '23', Valor: 'OC 1' },
        ],
      },
    });
    expect(detail).not.toHaveProperty('FchServDesde');
  });

  it('una nota de servicios, sin el vencimiento y con el CUIT del asociado', () => {
    const { comprobante, detail } = send({ ...nota, concepto: 'servicios', servicio });

    expect(comprobante.tipo).toBe(203);
    expect(detail).toMatchObject({
      CbtesAsoc: { CbteAsoc: [{ Cuit: '20333333334', Nro: 1, Tipo: 201 }] },
      FchServDesde: hoy.replaceAll('-', ''),
      Opcionales: { Opcional: [{ Id: '22', Valor: 'N' }] },
    });
    expect(detail).not.toHaveProperty('FchVtoPago');
  });
});

it.each<[string, object, string]>([
  ['CBU corta', { ...factura, fce: { ...factura.fce, cbu: '1' } }, 'CBU'],
  ['alias corto', { ...factura, fce: { ...factura.fce, alias: 'abcde' } }, 'alias'],
  ['transferencia', { ...factura, fce: { ...factura.fce, transferencia: 'X' } }, 'SCA o ADC'],
  ['productos sin vencimiento', { ...factura, fce: { cbu: CBU, transferencia: 'SCA' } }, 'fce.vencimientoPago'],
  ['servicios con dos vencimientos', { ...factura, concepto: 'servicios', servicio }, 'servicio.vencimientoPago'],
  ['una M', { ...factura, letra: 'M' }, 'A, B o C'],
  ['un recibo', { ...factura, clase: 'recibo' }, 'A, B o C'],
  ['sin receptor', { ...factura, letra: 'B', receptor: undefined }, 'CUIT'],
  ['factura con `anula`', { ...factura, fce: { anula: true } }, 'fce.anula'],
  ['nota con CBU', { ...nota, fce: factura.fce }, 'fce.anula'],
  ['nota sin la fecha del asociado', { ...nota, asociado: { ...nota.asociado, fecha: undefined } }, 'con su fecha'],
  ['nota con período', { ...nota, asociado: { periodo: { desde: hoy, hasta: hoy } } }, 'con su fecha'],
  ['la CBU dos veces', { ...factura, opcionales: [{ id: '2101', valor: CBU }] }, 'ya va en `fce`'],
])('no se manda: %s', (_name, venta, message) => {
  expect(() => send(venta as Venta)).toThrow(message);
});

it.each<[number, string, object]>([
  [10_016, 'pasado mañana', { ...factura, fecha: addDays('2026-12-10', 2) }],
  [10_152, 'el mes que viene', { ...factura, fecha: '2027-01-01' }],
  [10_164, 'vencida', { ...factura, fce: { ...factura.fce, vencimientoPago: '2026-12-09' }, fecha: '2026-12-09' }],
  [10_157, 'que no anula, sobre otra nota', { ...nota, asociado: { ...nota.asociado, tipo: 203 } }],
  [10_159, 'anterior a la factura', { ...nota, asociado: { ...nota.asociado, fecha: '2026-12-11' } }],
  [10_156, 'sobre una factura común', { ...nota, asociado: { ...nota.asociado, tipo: 1 } }],
])('validar avisa el %i: %s', (codigo, name, venta) => {
  const day = name === 'el mes que viene' ? '2026-12-31' : '2026-12-10';

  expect(validar({ fecha: day, ...venta } as Venta, { hoy: day }).map((problem) => problem.codigo)).toContain(codigo);
});

it('una bien armada no tiene problemas', () => {
  expect(validar(factura)).toEqual([]);
  expect(validar(nota)).toEqual([]);
});

it('se emite y se anula, diciendo si el comprador la rechazó', async () => {
  const { facturas } = simularArca().arca;

  expect(await facturas.emitir(factura)).toMatchObject({ comprobante: { tipo: 201 }, estado: 'aprobado', numero: 1 });

  const id = { numero: 1, puntoVenta: 3, tipo: 201 };
  const cancellation = await facturas.prepararAnulacion(id, { anulaFce: true });

  expect(cancellation).toMatchObject({ asociado: { ...id, fecha: hoy }, fce: { anula: true } });
  expect(await facturas.emitir(cancellation)).toMatchObject({ comprobante: { tipo: 203 }, estado: 'aprobado' });
  await expect(facturas.prepararAnulacion(id)).rejects.toThrow('anulaFce');
});

describe('anular una nota', () => {
  const id = { numero: 1, puntoVenta: 3, tipo: 203 };
  const issueBoth = async () => {
    const { facturas } = simularArca().arca;

    await facturas.emitir(factura);
    await facturas.emitir(nota);

    return facturas;
  };

  it('que nadie rechazó: la nota nueva corrige la factura', async () => {
    const facturas = await issueBoth();
    const cancellation = await facturas.prepararAnulacion(id, { anulaFce: false });

    expect(cancellation).toMatchObject({
      asociado: { fecha: hoy, numero: 1, puntoVenta: 3, tipo: 201 },
      clase: 'nota de debito',
      fce: { anula: false },
    });
    expect(validar(cancellation)).toEqual([]);
    expect(await facturas.emitir(cancellation)).toMatchObject({ comprobante: { tipo: 202 }, estado: 'aprobado' });
  });

  it('que el comprador rechazó: corrige esa nota', async () => {
    const cancellation = await (await issueBoth()).prepararAnulacion(id, { anulaFce: true });

    expect(cancellation).toMatchObject({ asociado: { ...id, fecha: hoy }, fce: { anula: true } });
    expect(validar(cancellation)).toEqual([]);
  });

  it('que anulaba otra nota no tiene factura: solo si la rechazaron', async () => {
    const facturas = await issueBoth();

    await facturas.emitir(await facturas.prepararAnulacion(id, { anulaFce: true }));
    await expect(facturas.prepararAnulacion({ ...id, tipo: 202 }, { anulaFce: false })).rejects.toThrow(
      'no corrige una factura',
    );
  });
});
