import { buildArcaQrUrl, generateInvoicePdf } from '@arcli/pdf';
import { beforeEach, describe, expect, it } from 'vitest';

import { type ArcaSimulada, simularArca } from '../../../testing/index.js';
import { armarQr, leerQr } from '../../check/qr.js';
import type { VentaExportacion } from '../../exports/types.js';
import { DOCUMENTS } from '../../invoices/mapping.js';
import type { Venta } from '../../invoices/types.js';
import { todayInArgentina } from '../../validation/dates.js';
import { datosPdf, type ExtrasPdf } from '../pdf-data.js';

const extras: ExtrasPdf = {
  cliente: { domicilio: 'Calle 1', nombre: 'Cliente SA' },
  condicionVenta: 'Contado',
  emisor: {
    condicionIva: 'responsable inscripto',
    domicilio: 'Avenida 2',
    ingresosBrutos: '123',
    inicioActividades: '2020-01-31',
    razonSocial: 'Emisor SA',
  },
};
const receptor = {
  condicionIva: 'responsable inscripto',
  documento: { numero: '30500010912', tipo: 'CUIT' },
} as const;
const items = [
  { cantidad: 3, descripcion: 'Tornillo', iva: 21, precio: '1234.567', unidad: 'caja' },
  { descripcion: 'Tuerca', descuento: { porcentaje: 7 }, iva: 21, precio: 99.99 },
  { iva: 10.5, precio: 50.55 },
  { descripcion: 'Libro', iva: 'exento', precio: 33.33 },
  { iva: 'no gravado', precio: 12.01 },
] as const;
let simulada: ArcaSimulada;

const issue = async (venta: Venta) => {
  const result = await simulada.arca.facturas.emitir(venta);

  return { ...datosPdf(result, venta, extras), result };
};
const sum = (values: readonly number[]) => values.reduce((total, value) => total + Math.round(value * 100), 0) / 100;

beforeEach(() => {
  simulada = simularArca();
});

describe('datosPdf', () => {
  it('una C, entera', async () => {
    const venta = {
      items: [{ cantidad: 2, descripcion: 'Hora', precio: 100, unidad: 'hora' }],
      letra: 'C',
      puntoVenta: 4,
    } as const;
    const { datos, faltan, result } = await issue(venta);

    expect(faltan).toEqual([]);
    expect(datos).toEqual({
      cae: '75000000000001',
      caeFechaVencimiento: expect.stringMatching(/^\d{8}$/),
      cbteDesde: 1,
      cbteFecha: result.comprobante.fecha.replaceAll('-', ''),
      cbteLetra: 'C',
      cbteTipo: 11,
      concepto: 1,
      condicionVenta: 'Contado',
      cotizacion: 1,
      emisor: {
        condicionIva: 'IVA Responsable Inscripto',
        cuit: '20333333334',
        domicilioComercial: 'Avenida 2',
        fechaInicioActividades: '20200131',
        iibb: '123',
        razonSocial: 'Emisor SA',
      },
      importeNetoGravado: 200,
      importeTotal: 200,
      importeTributos: 0,
      items: [{ cantidad: 2, descripcion: 'Hora', precioUnitario: 100, subtotal: 200, unidadMedida: 'hora' }],
      moneda: 'PES',
      puntoVenta: 4,
      receptor: {
        condicionIva: 'Consumidor Final',
        documentoNro: '-',
        documentoTipo: 'Documento',
        domicilio: 'Calle 1',
        razonSocial: 'Cliente SA',
      },
    });
  });

  it.each([
    ['A', false],
    ['A', true],
    ['B', false],
    ['B', true],
  ] as const)(
    '%s con preciosConIva %s: los renglones suman lo declarado, también con descuento',
    async (letra, preciosConIva) => {
      const { datos, result } = await issue({
        descuento: { importe: 100 },
        items,
        letra,
        preciosConIva,
        puntoVenta: 4,
        receptor,
      } as Venta);
      const { exento, neto, noGravado, total } = result.importes;

      expect(sum(datos.items.map(({ subtotal }) => subtotal))).toBe(
        letra === 'A' ? sum([neto, exento, noGravado]) : total,
      );
      expect(datos.items.at(-1)).toMatchObject({ descripcion: 'Descuento' });
      expect(datos.items.at(-1)?.subtotal).toBeLessThan(0);
      expect(datos.items.map(({ descripcion }) => descripcion).slice(0, 5)).toEqual([
        'Tornillo',
        'Tuerca',
        'Según detalle',
        'Libro (exento)',
        'Según detalle (no gravado)',
      ]);
    },
  );

  it('en la A el precio va sin IVA, y en la B con el IVA adentro', async () => {
    const venta = { items: [{ iva: 21, precio: 121 }], puntoVenta: 4, receptor } as const;
    const priceOf = async (letra: 'A' | 'B', preciosConIva: boolean) =>
      (await issue({ ...venta, letra, preciosConIva } as Venta)).datos.items[0];

    expect(await priceOf('A', true)).toMatchObject({ alicuotaIva: 21, precioUnitario: 100, subtotal: 100 });
    expect(await priceOf('A', false)).toMatchObject({ precioUnitario: 121, subtotal: 121 });
    expect(await priceOf('B', true)).toMatchObject({ precioUnitario: 121, subtotal: 121 });
    expect(await priceOf('B', false)).toMatchObject({ precioUnitario: 146.41, subtotal: 146.41 });
  });

  it('las leyendas obligatorias, y después las propias', async () => {
    const base = { items: [{ iva: 21, precio: 1210 }], preciosConIva: true, puntoVenta: 4 } as const;
    const b = {
      ...base,
      letra: 'B',
      tributos: [{ alicuota: 1, base: 100, descripcion: 'Internos', id: 4, importe: 1 }],
    } as const;
    const result = await simulada.arca.facturas.emitir(b);

    expect(datosPdf(result, b, { ...extras, observaciones: 'Gracias' }).datos.observaciones).toBe(
      'Régimen de Transparencia Fiscal al Consumidor (Ley 27.743) · IVA Contenido: $ 210,00 · Otros Impuestos Nacionales Indirectos: $ 1,00 · Gracias',
    );
    expect((await issue({ ...base, letra: 'A', receptor })).datos).not.toHaveProperty('observaciones');
    expect(
      (await issue({ ...base, letra: 'A', receptor: { ...receptor, condicionIva: 'monotributo' } })).datos
        .observaciones,
    ).toContain('Ley Nº 27.618');
  });

  it('una nota dice qué corrige, y un servicio su período', async () => {
    const servicio = { desde: '2026-12-01', hasta: '2026-12-31', vencimientoPago: '2099-01-10' };
    const { datos } = await issue({
      asociado: { numero: 9, puntoVenta: 4, tipo: 11 },
      clase: 'nota de credito',
      concepto: 'servicios',
      items: [{ precio: 10 }],
      letra: 'C',
      puntoVenta: 4,
      servicio,
    });

    expect(datos).toMatchObject({
      cbtesAsociados: [{ numero: 9, puntoVenta: 4, tipo: 11 }],
      fechaServicioDesde: '20261201',
      fechaServicioHasta: '20261231',
      fechaVtoPago: '20990110',
    });
  });

  it('frena uno sin CAE y una venta que no es la del resultado', async () => {
    const venta = { items: [{ precio: 10 }], letra: 'C', puntoVenta: 4 } as const;
    const good = await simulada.arca.facturas.emitir(venta);

    expect(() => datosPdf(good, { ...venta, items: [{ precio: 11 }] }, extras)).toThrow('no es la de ese resultado');

    const identified = { ...venta, letra: 'C', receptor } as const;
    const toOther = { ...receptor, documento: { numero: '30546689979', tipo: 'CUIT' } } as const;
    const toCompany = await simulada.arca.facturas.emitir(identified);

    expect(() => datosPdf(toCompany, { ...identified, receptor: toOther }, extras)).toThrow('el receptor');
    expect(() => datosPdf(toCompany, { ...identified, moneda: { codigo: 'DOL', cotizacion: 1400 } }, extras)).toThrow(
      'la moneda',
    );

    simulada.provocar({ tipo: 'respuesta perdida' });
    const doubtful = await simulada.arca.facturas.emitir(venta);

    expect(() => datosPdf(doubtful, venta, extras)).toThrow('no tiene CAE');
  });
});

describe('cada comprobante', () => {
  const hoy = todayInArgentina(Date.now());
  const c = { items: [{ precio: 6_000_000 }], letra: 'C', puntoVenta: 4, receptor } as const;
  const cbu = '0110599520000012345678';

  it('una FCE dice cómo se cobra, y su nota si anula', async () => {
    const factura = { ...c, fce: { alias: 'mi.alias', cbu, transferencia: 'SCA', vencimientoPago: hoy } } as const;

    expect((await issue(factura)).datos).toMatchObject({
      cbteLetra: 'C',
      cbteTipo: 211,
      fce: { cbu, cbuAlias: 'mi.alias', transferencia: 'SCA - Sistema de Circulación Abierta' },
      fechaVtoPago: hoy.replaceAll('-', ''),
    });

    const asociado = { fecha: hoy, numero: 1, puntoVenta: 4, tipo: 211 };
    const nota = { ...c, asociado, clase: 'nota de credito', fce: { anula: true } } as const;

    expect((await issue(nota)).datos).toMatchObject({
      cbtesAsociados: [{ numero: 1, tipo: 211 }],
      fce: { anulacion: true },
    });
  });

  it('la de los códigos de la M es una A con la leyenda de retención', async () => {
    const { datos } = await issue({
      items: [{ iva: 21, precio: 121 }],
      letra: 'M',
      preciosConIva: true,
      puntoVenta: 4,
      receptor,
    });

    expect(datos).toMatchObject({
      cbteDescripcion: 'OPERACIÓN SUJETA A RETENCIÓN\nFACTURA',
      cbteLetra: 'A',
      cbteTipo: 51,
      importeNetoGravado: 100,
      importeTotal: 121,
      items: [{ alicuotaIva: 21, precioUnitario: 100, subtotal: 100 }],
    });
  });

  it('en dólares y con tributos, el total es el que se paga', async () => {
    const { datos, result } = await issue({
      ...c,
      items: [{ precio: 100 }],
      moneda: { codigo: 'DOL', cotizacion: 1400.5 },
      tributos: [{ alicuota: 3, base: 100, descripcion: 'IIBB', id: 2, importe: 3 }],
    });

    expect(datos).toMatchObject({ cotizacion: 1400.5, importeTotal: 103, importeTributos: 3, moneda: 'DOL' });
    expect(result.importes.total).toBe(103);
  });

  it.each(Object.keys(DOCUMENTS) as (keyof typeof DOCUMENTS)[])(
    'el QR de @arcli/pdf es el del SDK, con %s',
    async (tipo) => {
      const documento = { numero: { CUIL: '20333333334', CUIT: '30500010912', DNI: '33333333' }[tipo], tipo };
      const { datos, result } = await issue({ ...c, receptor: { condicionIva: 'consumidor final', documento } });

      expect(leerQr(buildArcaQrUrl(datos))).toEqual(
        leerQr(armarQr({ ...result.comprobante, autorizacion: { codigo: datos.cae, tipo: 'CAE' } })),
      );
    },
  );
});

describe('exportación', () => {
  const venta: VentaExportacion = {
    cliente: { cuitPais: '50-00000001-6', domicilio: 'Rua 1', nombre: 'Cliente' },
    exporta: 'bienes',
    formaPago: 'Transferencia',
    incoterm: { codigo: 'FOB' },
    items: [{ cantidad: 3, codigo: 'A1', descripcion: 'Caja', precio: '10.50' }],
    moneda: { codigo: 'DOL', cotizacion: 1400.5 },
    pais: 203,
    puntoVenta: 5,
  };
  const table = (list: string, rows: readonly object[]) => ({ FEXErr: { ErrCode: 0 }, FEXResultGet: { [list]: rows } });

  beforeEach(() => {
    simulada = simularArca({
      respuestas: {
        wsfex: {
          FEXGetPARAM_DST_CUIT: () => ({
            FEXGetPARAM_DST_CUITResult: table('ClsFEXResponse_DST_cuit', [
              { DST_CUIT: 50_000_000_016, DST_Ds: 'BRASIL - Persona Jurídica' },
            ]),
          }),
          FEXGetPARAM_DST_pais: () => ({
            FEXGetPARAM_DST_paisResult: table('ClsFEXResponse_DST_pais', [{ DST_Codigo: '203', DST_Ds: 'BRASIL' }]),
          }),
          FEXGetPARAM_MON: () => ({
            FEXGetPARAM_MONResult: table('ClsFEXResponse_Mon', [{ Mon_Ds: 'Dólar Estadounidense', Mon_Id: 'DOL' }]),
          }),
          FEXGetPARAM_UMed: () => ({
            FEXGetPARAM_UMedResult: table('ClsFEXResponse_UMed', [{ Umed_Ds: 'unidades', Umed_Id: 7 }]),
          }),
        },
      },
    });
  });

  it('con los nombres de ARCA, y @arcli/pdf lo recibe', async () => {
    const { exportacion } = simulada.arca;
    const result = await exportacion.emitir(venta);
    const datos = await exportacion.prepararPdf(result, venta, { emisor: extras.emisor });

    expect(datos).toMatchObject({
      cbteLetra: 'E',
      cbteTipo: 19,
      destinoComprobante: 'BRASIL',
      divisa: 'Dólar Estadounidense',
      formaPago: 'Transferencia',
      importeTotal: 31.5,
      incoterms: 'FOB',
      items: [
        {
          cantidad: 3,
          codigo: 'A1',
          descripcion: 'Caja',
          precioUnitario: 10.5,
          subtotal: 31.5,
          unidadMedida: 'unidades',
        },
      ],
      receptor: { cuitPais: '50000000016 (BRASIL - Persona Jurídica)', domicilio: 'Rua 1', razonSocial: 'Cliente' },
    });
    expect(
      Buffer.from(await generateInvoicePdf(datos))
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');

    if (result.estado !== 'aprobado') throw new Error('no se aprobó');

    expect(leerQr(buildArcaQrUrl(datos))).toEqual(
      leerQr(armarQr({ ...result.comprobante, autorizacion: { codigo: datos.cae, tipo: 'CAE' } })),
    );
    await expect(
      exportacion.prepararPdf(
        result,
        { ...venta, items: [{ descripcion: 'Caja', precio: 1 }] },
        { emisor: extras.emisor },
      ),
    ).rejects.toThrow('no es la de ese resultado');
  });
});

describe('prepararPdf', () => {
  it('sale de lo que tiene ARCA, y dice lo que ARCA no guarda', async () => {
    const { facturas } = simulada.arca;

    await facturas.emitir({ items, letra: 'A', preciosConIva: false, puntoVenta: 4, receptor });
    const { datos, faltan } = await facturas.prepararPdf(
      { numero: 1, puntoVenta: 4, tipo: 1 },
      { emisor: extras.emisor },
    );

    expect(faltan).toEqual(['items', 'cliente.nombre', 'cliente.domicilio']);
    expect(datos.items.map(({ alicuotaIva, descripcion }) => [descripcion, alicuotaIva])).toEqual([
      ['Según detalle', 10.5],
      ['Según detalle', 21],
      ['Según detalle (exento)', undefined],
      ['Según detalle (no gravado)', undefined],
    ]);
    expect(datos).toMatchObject({ cae: '75000000000001', cbteLetra: 'A', iva: [{ id: 4 }, { id: 5 }] });
  });

  it('un consumidor final sin identificar no es un faltante', async () => {
    const { facturas } = simulada.arca;

    await facturas.emitir({ items: [{ precio: 10 }], letra: 'C', puntoVenta: 4 });

    expect(
      (await facturas.prepararPdf({ numero: 1, puntoVenta: 4, tipo: 11 }, { emisor: extras.emisor })).faltan,
    ).toEqual(['items']);
  });

  it('sin la condición frente al IVA lo dice, y se puede pasar', async () => {
    const { facturas } = simulada.arca;
    const id = { numero: 1, puntoVenta: 4, tipo: 1 };

    await facturas.emitir({ items, letra: 'A', preciosConIva: false, puntoVenta: 4, receptor });
    const found = await simulada.arca.servicios.wsfe.FECompConsultar({
      FeCompConsReq: { CbteNro: 1, CbteTipo: 1, PtoVta: 4 },
    });
    const ResultGet = { ...found.FECompConsultarResult?.ResultGet, CondicionIVAReceptorId: undefined };
    const old = simularArca({
      respuestas: { wsfe: { FECompConsultar: () => ({ FECompConsultarResult: { ResultGet } }) as never } },
    }).arca.facturas;

    expect((await old.prepararPdf(id, { emisor: extras.emisor })).faltan).toContain('cliente.condicionIva');
    expect(
      await old.prepararPdf(id, { cliente: { condicionIva: 'monotributo' }, emisor: extras.emisor }),
    ).toMatchObject({
      datos: {
        observaciones: expect.stringContaining('27.618'),
        receptor: { condicionIva: 'Responsable Monotributo' },
      },
      faltan: ['items', 'cliente.nombre', 'cliente.domicilio'],
    });
  });

  it('un número de un resumen no tiene su propio PDF', async () => {
    const resumen = simularArca({
      respuestas: {
        wsfe: {
          FECompConsultar: () => ({ FECompConsultarResult: { ResultGet: { CbteDesde: 1, CbteHasta: 9 } } }) as never,
        },
      },
    }).arca.facturas;

    await expect(resumen.prepararPdf({ numero: 1, puntoVenta: 4, tipo: 6 }, extras)).rejects.toThrow('resumen');
  });

  it('uno que ARCA no tiene es un error', async () => {
    await expect(
      simulada.arca.facturas.prepararPdf({ numero: 1, puntoVenta: 4, tipo: 11 }, extras),
    ).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
  });
});

it('@arcli/pdf lo recibe sin otra conversión', async () => {
  const { datos } = await issue({
    descuento: { porcentaje: 5 },
    items,
    letra: 'A',
    preciosConIva: false,
    puntoVenta: 4,
    receptor,
  });

  expect(
    Buffer.from(await generateInvoicePdf(datos))
      .subarray(0, 5)
      .toString(),
  ).toBe('%PDF-');
});
