import { expect, it } from 'vitest';

import type { ClsFEXGetCMPR, Item } from '../../../arca/services/wsfex/types.js';
import { simularArca } from '../../../testing/index.js';
import type { OpcionesAnulacionExportacion } from '../cancel.js';

const item: Item = {
  Pro_bonificacion: 0,
  Pro_codigo: 'A1',
  Pro_ds: 'Caja',
  Pro_precio_uni: 10.5,
  Pro_qty: 3,
  Pro_total_item: 31.5,
  Pro_umed: 1,
};
const issued: ClsFEXGetCMPR = {
  Actividades: { Actividad: [{ Id: 620_100 }] },
  Cbte_nro: 7,
  Cbte_tipo: 19,
  Cliente: 'Acme LLC',
  Cuit_pais_cliente: 55_000_002_126,
  Domicilio_cliente: '123 Main St',
  Dst_cmp: 212,
  Fecha_cbte: '20261201',
  Forma_pago: 'Transferencia',
  Id: 1,
  Id_impositivo: '',
  Idioma_cbte: 2,
  Imp_total: 31.5,
  Incoterms: 'FOB',
  Incoterms_Ds: 'FOB',
  Items: { Item: [item] },
  Moneda_ctz: 1193.5,
  Moneda_Id: 'DOL',
  Punto_vta: 4,
  Tipo_expo: 1,
};

/** La nota que anula a uno que ARCA devuelve así. */
async function cancel(change: Partial<ClsFEXGetCMPR> = {}, options?: OpcionesAnulacionExportacion, tipo = 19) {
  const { arca } = simularArca({
    respuestas: {
      wsfex: { FEXGetCMP: () => ({ FEXGetCMPResult: { FEXResultGet: { ...issued, ...change } } }) },
    },
  });

  return arca.exportacion.prepararAnulacion({ numero: 7, puntoVenta: 4, tipo }, options);
}

const items = (...rows: readonly Partial<Item>[]): Partial<ClsFEXGetCMPR> => {
  const Item = rows.map((row) => ({ ...item, ...row }));

  return { Imp_total: Item.reduce((sum, { Pro_total_item }) => sum + Pro_total_item, 0), Items: { Item } };
};

it('una de bienes, entera: la nota lleva todo lo del original y su cotización, menos permisos y observaciones', async () => {
  const extra = {
    Obs: 'Obs',
    Obs_comerciales: 'Comercial',
    Permiso_existente: 'S',
    Permisos: { Permiso: [{ Dst_merc: 212, Id_permiso: '99999AAXX999999A' }] },
  };

  expect(await cancel(extra)).toEqual({
    actividad: 620_100,
    asociado: { numero: 7, puntoVenta: 4, tipo: 19 },
    clase: 'nota de credito',
    cliente: { cuitPais: 55_000_002_126, domicilio: '123 Main St', nombre: 'Acme LLC' },
    exporta: 'bienes',
    formaPago: 'Transferencia',
    idioma: 'inglés',
    incoterm: { codigo: 'FOB', descripcion: 'FOB' },
    items: [{ cantidad: 3, codigo: 'A1', descripcion: 'Caja', precio: 10.5, unidad: 1 }],
    moneda: { codigo: 'DOL', cotizacion: 1193.5 },
    pais: 212,
    puntoVenta: 4,
  });
});

it('una parte se reparte entre los ítems, y da justo', async () => {
  const { items: rows } = await cancel(items({ Pro_total_item: 20 }, { Pro_total_item: 10 }), { importe: '10.01' });

  expect(rows).toEqual([
    { codigo: 'A1', descripcion: 'Caja', precio: 6.67 },
    { codigo: 'A1', descripcion: 'Caja', precio: 3.34 },
  ]);
});

it('respeta el descuento, y el medio centavo como lo redondeó el original', async () => {
  const { items: rows } = await cancel(
    items(
      { Pro_bonificacion: 1.5, Pro_total_item: 30 },
      { Pro_precio_uni: 0.125, Pro_qty: 1, Pro_total_item: 0.13 },
      { Pro_precio_uni: 0, Pro_total_item: 0 },
    ),
  );

  expect(rows).toEqual([
    { cantidad: 3, codigo: 'A1', descripcion: 'Caja', descuento: { importe: 1.5 }, precio: 10.5, unidad: 1 },
    { codigo: 'A1', descripcion: 'Caja', precio: 0.13 },
  ]);
});

it('sin incoterm, no pasa el 0 que manda ARCA como descripción', async () => {
  expect(await cancel({ Incoterms: '', Incoterms_Ds: '0', Tipo_expo: 4 })).not.toHaveProperty('incoterm');
});

it('una nota de crédito de bienes se anula con una de débito sobre ella; en servicios, sobre la factura', async () => {
  const Cmps_asoc = { Cmp_asoc: [{ Cbte_cuit: 1, Cbte_nro: 3, Cbte_punto_vta: 5, Cbte_tipo: 19 }] };

  expect(await cancel({ Cmps_asoc }, {}, 21)).toMatchObject({
    asociado: { numero: 7, tipo: 21 },
    clase: 'nota de debito',
  });
  expect(await cancel({ Cmps_asoc, Tipo_expo: 2 }, {}, 21)).toMatchObject({
    asociado: { numero: 3, puntoVenta: 5, tipo: 19 },
    clase: 'nota de debito',
  });
  await expect(cancel({ Tipo_expo: 2 }, {}, 21)).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
});

it.each<[string, Partial<ClsFEXGetCMPR>, OpcionesAnulacionExportacion, string]>([
  ['más que el total', {}, { importe: 31.51 }, 'hasta 31.5'],
  ['nada', {}, { importe: 0 }, 'mayor que 0'],
  ['un renglón que resta', items({ Pro_total_item: 40 }, { Pro_total_item: -10 }), {}, 'a mano'],
  ['ítems que no suman', { Imp_total: 32 }, {}, 'no suman'],
  ['sin moneda', { Moneda_Id: '' }, {}, 'no mandó completo'],
  ['sin cliente', { Cliente: '' }, {}, 'el nombre o el domicilio'],
])('no arma la nota: %s', async (_name, change, options, message) => {
  await expect(cancel(change, options)).rejects.toThrow(message);
});

it('solo anula las de exportación que existen', async () => {
  const { exportacion } = simularArca().arca;

  await expect(cancel({}, {}, 11)).rejects.toThrow('arca.facturas.prepararAnulacion');
  await expect(exportacion.prepararAnulacion({ numero: 7, puntoVenta: 4, tipo: 19 })).rejects.toThrow(
    'nada que anular',
  );
});
