import { beforeEach, describe, expect, it } from 'vitest';

import type { ClsFEXRequest } from '../../../arca/services/wsfex/types.js';
import { ArcaError } from '../../../arca/transport/errors.js';
import { type ArcaSimulada, simularArca } from '../../../testing/index.js';
import type { VentaExportacion } from '../types.js';

const serie = { puntoVenta: 5, tipo: 19 };
const base = {
  cliente: { cuitPais: '50-00000001-6', domicilio: 'Rua 1', nombre: 'Cliente' },
  formaPago: 'Transferencia',
  items: [{ cantidad: 3, codigo: 'A1', descripcion: 'Caja', precio: '10.50' }],
  moneda: { codigo: 'DOL', cotizacion: 1400.5, seCobraEnElla: true },
  pais: 203,
  puntoVenta: 5,
} as const;
const goods = { ...base, exporta: 'bienes', incoterm: { codigo: 'FOB' } } as const;
const services = { ...base, exporta: 'servicios', fechaPago: '2026-12-31' } as const;
const note = { ...base, clase: 'nota de credito', moneda: { codigo: 'DOL', cotizacion: 1400.5 } } as const;
const asociado = { ...serie, numero: 1 };
let simulada: ArcaSimulada;

beforeEach(() => {
  simulada = simularArca();
});

/** Lo que le llegó a ARCA. */
async function sent(venta: VentaExportacion): Promise<ClsFEXRequest | undefined> {
  let request: ClsFEXRequest | undefined;
  const { arca } = simularArca({
    respuestas: {
      wsfex: {
        FEXAuthorize: ({ Cmp }) => {
          request = Cmp;

          return { FEXAuthorizeResult: { FEXErr: { ErrCode: 1, ErrMsg: '' } } };
        },
      },
    },
  });

  await arca.exportacion.emitir(venta);

  return request;
}

describe('lo que se manda', () => {
  it('una factura de bienes, sin permisos', async () => {
    const request = await sent(goods);

    expect(request).toMatchObject({
      CanMisMonExt: 'S',
      Cbte_nro: 1,
      Cbte_Tipo: 19,
      Cuit_pais_cliente: 50_000_000_016,
      Id: 1,
      Idioma_cbte: 1,
      Imp_total: 31.5,
      Incoterms: 'FOB',
      Items: { Item: [{ Pro_bonificacion: 0, Pro_codigo: 'A1', Pro_qty: 3, Pro_total_item: 31.5, Pro_umed: 7 }] },
      Moneda_ctz: 1400.5,
      Permiso_existente: 'N',
      Tipo_expo: 1,
    });
    expect(Object.keys(request ?? {})).not.toEqual(expect.arrayContaining(['Fecha_pago']));
    expect(request).not.toHaveProperty('Permisos');
    expect(request).not.toHaveProperty('Cmps_asoc');
    expect(request).not.toHaveProperty('Actividades');
  });

  it('los permisos de embarque, sin repetir', async () => {
    expect(await sent({ ...goods, permisos: ['26001EC01000001A', '26001EC01000001A'] })).toMatchObject({
      Permiso_existente: 'S',
      Permisos: { Permiso: [{ Dst_merc: 203, Id_permiso: '26001EC01000001A' }] },
    });
  });

  it('una de servicios en pesos lleva la fecha de pago, y no `CanMisMonExt`', async () => {
    const request = await sent({ ...services, idioma: 'inglés', moneda: { codigo: 'PES', cotizacion: 1 } });

    expect(request).toMatchObject({ Fecha_pago: '20261231', Idioma_cbte: 2, Tipo_expo: 2 });
    expect(request?.Permiso_existente ?? '').toBe('');
    expect(request).not.toHaveProperty('CanMisMonExt');
  });

  it('una nota lleva el asociado con el CUIT propio, y nada del cobro', async () => {
    const request = await sent({ ...note, asociado, exporta: 'servicios' });

    expect(request).toMatchObject({
      Cbte_Tipo: 21,
      Cmps_asoc: { Cmp_asoc: [{ Cbte_cuit: 20_333_333_334, Cbte_nro: 1, Cbte_punto_vta: 5, Cbte_tipo: 19 }] },
    });
    expect(request).not.toHaveProperty('Fecha_pago');
    expect(request).not.toHaveProperty('CanMisMonExt');
  });
});

it.each<[string, object, RegExp]>([
  ['sin moneda', { ...goods, moneda: undefined }, /moneda/],
  ['cotización en pesos distinta de 1', { ...goods, moneda: { codigo: 'PES', cotizacion: 2 } }, /cotización es 1/],
  ['punto de venta', { ...goods, puntoVenta: 99_999 }, /punto de venta/],
  ['país', { ...goods, pais: 0 }, /pais/],
  ['cliente sin identificar', { ...goods, cliente: { domicilio: 'x', nombre: 'y' } }, /quién es el cliente/],
  ['CUIT del país', { ...goods, cliente: { ...goods.cliente, cuitPais: 123 } }, /CUIT del país/],
  ['cliente sin domicilio', { ...goods, cliente: { ...goods.cliente, domicilio: ' ' } }, /domicilio/],
  ['bienes sin incoterm', { ...goods, incoterm: undefined }, /incoterm/],
  ['bienes con fecha de pago', { ...goods, fechaPago: '2026-12-31' }, /fechaPago/],
  ['servicios sin fecha de pago', { ...services, fechaPago: undefined }, /fechaPago/],
  ['servicios con permisos', { ...services, permisos: ['1'] }, /permisos/],
  ['factura con asociado', { ...goods, asociado }, /no lleva `asociado`/],
  ['nota de servicios sin asociado', { ...note, exporta: 'servicios' }, /asociado/],
  ['nota que dice cómo se cobra', { ...note, exporta: 'otros', moneda: goods.moneda }, /seCobraEnElla/],
  ['asociado incompleto', { ...note, asociado: { ...asociado, numero: 0 }, exporta: 'otros' }, /numero/],
  ['clase', { ...goods, clase: 'recibo' }, /clase/],
  ['qué exporta', { ...goods, exporta: 'nada' }, /exporta/],
  ['idioma', { ...goods, idioma: 'francés' }, /idioma/],
  ['fecha', { ...goods, fecha: '2026-02-30' }, /fecha/],
  ['unidad', { ...goods, items: [{ descripcion: 'x', precio: 1, unidad: 0 }] }, /unidad/],
  ['ítem sin descripción', { ...goods, items: [{ descripcion: '', precio: 1 }] }, /descripción/],
])('falla antes de mandar: %s', async (_name, venta, message) => {
  const error: unknown = await simulada.arca.exportacion.emitir(venta as VentaExportacion).catch((e: unknown) => e);

  expect(error).toMatchObject({ codigo: 'ENTRADA_INVALIDA', enviado: false, message: expect.stringMatching(message) });
});

describe('repetir una en duda', () => {
  it.each([['respuesta perdida'], ['llega tarde']] as const)('%s: sale una sola', async (tipo) => {
    const { arca, entregarDemorados, provocar } = simulada;

    provocar({ tipo });

    const doubtful = await arca.exportacion.emitir(goods);

    expect(doubtful).toMatchObject({ estado: 'dudoso', solicitud: { id: 1, numero: 1 } });

    const again = await arca.exportacion.emitir(goods, { solicitud: doubtful.solicitud });

    entregarDemorados();

    expect(again).toMatchObject({ estado: 'aprobado', numero: 1 });
    expect(await arca.exportacion.ultimoNumero(serie)).toBe(1);
  });

  it('sin conexión, la primera lanza y la repetida sigue en duda', async () => {
    const { arca, provocar } = simulada;

    provocar({ tipo: 'sin conexion' }, { tipo: 'respuesta perdida' }, { tipo: 'sin conexion' });

    await expect(arca.exportacion.emitir(goods)).rejects.toMatchObject({ enviado: false });

    const { solicitud } = await arca.exportacion.emitir(goods);

    expect(await arca.exportacion.emitir(goods, { solicitud })).toMatchObject({ estado: 'dudoso' });
  });

  it('si no se puede comprobar de quién es el CAE, queda en duda', async () => {
    const { arca } = simularArca({
      respuestas: {
        wsfex: {
          FEXAuthorize: () => ({
            FEXAuthorizeResult: { FEXResultAuth: { Cae: '76000000000001', Reproceso: 'S', Resultado: 'A' } },
          }),
          FEXGetCMP: () => {
            throw new ArcaError('SIN_CONEXION', 'Se cortó.', { enviado: false });
          },
        },
      },
    });

    expect(
      await arca.exportacion.emitir(goods, { solicitud: { fecha: '2026-12-25', id: 5, numero: 1 } }),
    ).toMatchObject({
      error: { codigo: 'RESPUESTA_ILEGIBLE', enviado: true },
      estado: 'dudoso',
    });
  });

  it('una solicitud que no sirve no sale', async () => {
    await expect(
      simulada.arca.exportacion.emitir(goods, { solicitud: { fecha: '2026-12-25', id: 0, numero: 1 } }),
    ).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
  });
});

it('el ID que usó otro sistema no pasa por propio', async () => {
  simulada.provocar({ tipo: 'numero tomado' });

  await expect(simulada.arca.exportacion.emitir(goods)).rejects.toMatchObject({
    codigo: 'SOLICITUD_USADA',
    enviado: false,
  });
  // No deja en duda a las que siguen.
  expect(await simulada.arca.exportacion.emitir(goods)).toMatchObject({ estado: 'aprobado' });
});

it('en el primer envío, tampoco pasa por propio el de una venta idéntica', async () => {
  const same = await simulada.arca.exportacion.emitir(goods);
  const { arca } = simularArca({
    respuestas: {
      wsfex: {
        FEXAuthorize: () => ({
          FEXAuthorizeResult: {
            FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
            FEXResultAuth: { Cae: '76000000000001', Cbte_nro: 1, Reproceso: 'S', Resultado: 'A' },
          },
        }),
      },
    },
  });

  expect(same).toMatchObject({ estado: 'aprobado', numero: 1 });
  await expect(arca.exportacion.emitir(goods)).rejects.toMatchObject({ codigo: 'SOLICITUD_USADA', enviado: false });
});

it('un rechazo trae el motivo, y un error interno queda en duda', async () => {
  simulada.provocar({ codigo: 1580, mensaje: 'Falta.', tipo: 'rechazo' }, { codigo: 1000, tipo: 'rechazo' });

  expect(await simulada.arca.exportacion.emitir(goods)).toMatchObject({
    estado: 'rechazado',
    motivos: [{ codigo: 1580, mensaje: 'Falta.' }],
  });
  expect(await simulada.arca.exportacion.emitir(goods)).toMatchObject({ estado: 'dudoso' });
});

it('dos a la vez, aunque sean de otro tipo, no comparten el ID', async () => {
  const { exportacion } = simulada.arca;
  const results = await Promise.all([exportacion.emitir(goods), exportacion.emitir({ ...note, exporta: 'bienes' })]);

  expect(results.map(({ estado, solicitud }) => [estado, solicitud.id])).toEqual([
    ['aprobado', 1],
    ['aprobado', 2],
  ]);
});

it('recorre lo emitido y consulta un permiso', async () => {
  const { exportacion } = simulada.arca;

  await exportacion.emitir(goods);
  await exportacion.emitir(goods);

  const numbers: number[] = [];

  for await (const { numero } of exportacion.recorrer(serie)) numbers.push(numero);

  expect(numbers).toEqual([2, 1]);
  expect(await exportacion.existePermiso('26001EC01000001A', 203)).toBe(true);
});
