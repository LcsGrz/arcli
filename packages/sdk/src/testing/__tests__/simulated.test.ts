import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type ArcaSimulada, simularArca } from '../index.js';

import { describeArca } from './contract.js';
import { describeExports } from './contract-exports.js';

const serie = { puntoVenta: 4, tipo: 11 };
const sale = { items: [{ precio: 1500.5 }], letra: 'C', puntoVenta: 4 } as const;
let simulada: ArcaSimulada;

const issue = async () => simulada.arca.facturas.emitir(sale);
const find = async (numero: number) => simulada.arca.facturas.consultar({ ...serie, numero });
const last = async () => simulada.arca.facturas.ultimoNumero(serie);

beforeEach(() => {
  simulada = simularArca();
});
afterEach(() => {
  vi.useRealTimers();
});

describeArca('la simulada', () => simulada.arca, 4);
describeExports('la simulada, exportación', () => simulada.arca, 5);

describe('provocar', () => {
  it('un rechazo, y el número queda libre', async () => {
    simulada.provocar({ codigo: 10015, mensaje: 'Falta el documento.', tipo: 'rechazo' });

    expect(await issue()).toMatchObject({
      estado: 'rechazado',
      motivos: [{ codigo: 10015, mensaje: 'Falta el documento.' }],
    });
    expect(await issue()).toMatchObject({ estado: 'aprobado', numero: 1 });
  });

  it('una respuesta perdida: queda en duda, y ARCA lo tiene', async () => {
    simulada.provocar({ tipo: 'respuesta perdida' });

    expect(await issue()).toMatchObject({
      error: { codigo: 'SIN_CONEXION', enviado: true },
      estado: 'dudoso',
      numero: 1,
    });
    expect(await find(1)).toMatchObject({ total: 1500.5 });
  });

  it('un pedido que llega tarde: ARCA no lo tiene hasta que se entrega', async () => {
    simulada.provocar({ tipo: 'llega tarde' });

    expect(await issue()).toMatchObject({ error: { codigo: 'PLAZO_VENCIDO', enviado: true }, estado: 'dudoso' });
    expect(await find(1)).toBeUndefined();

    simulada.entregarDemorados();
    simulada.entregarDemorados();

    expect(await find(1)).toMatchObject({ total: 1500.5 });
    expect(await last()).toBe(1);
  });

  it('un pedido que llega tarde y encuentra su número usado no se emite', async () => {
    simulada.provocar({ tipo: 'llega tarde' });
    await issue();
    await simulada.arca.facturas.emitir({ ...sale, items: [{ precio: 20 }] });
    simulada.entregarDemorados();

    expect(await last()).toBe(1);
    expect(await find(1)).toMatchObject({ total: 20 });
  });

  it.each([
    [11, 'C'],
    [6, 'B'],
  ] as const)('un número tomado por otro sistema, tipo %i', async (tipo, letra) => {
    const { facturas } = simulada.arca;
    const venta =
      letra === 'C'
        ? sale
        : ({ items: [{ iva: 21, precio: 100 }], letra, preciosConIva: true, puntoVenta: 4 } as const);

    simulada.provocar({ tipo: 'numero tomado' });

    expect(await facturas.emitir(venta)).toMatchObject({
      estado: 'rechazado',
      motivos: [{ codigo: 10016 }],
      numero: 1,
    });
    expect(await facturas.consultar({ numero: 1, puntoVenta: 4, tipo })).toMatchObject({ total: 1 });
    expect(await facturas.prepararAnulacion({ numero: 1, puntoVenta: 4, tipo })).toMatchObject({
      items: [{ precio: 1 }],
    });
    expect(await facturas.emitir(venta)).toMatchObject({ estado: 'aprobado', numero: 2 });
  });

  it('sin conexión: es un error, y no salió nada', async () => {
    simulada.provocar({ tipo: 'sin conexion' });

    await expect(issue()).rejects.toMatchObject({ codigo: 'SIN_CONEXION', enviado: false });
    expect(await last()).toBe(0);
  });

  it('varias, una por emisión y en orden', async () => {
    simulada.provocar({ codigo: 1, tipo: 'rechazo' }, { tipo: 'respuesta perdida' });

    expect([(await issue()).estado, (await issue()).estado, (await issue()).estado]).toEqual([
      'rechazado',
      'dudoso',
      'aprobado',
    ]);
  });
});

describe('las reglas de ARCA que controla', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-10T15:00:00Z'), toFake: ['Date'] });
  });

  it.each([
    ['2026-12-05', 'aprobado'],
    ['2026-12-04', 'rechazado'],
    ['2026-12-15', 'aprobado'],
    ['2026-12-16', 'rechazado'],
  ])('productos con fecha %s: %s', async (fecha, estado) => {
    expect(await simulada.arca.facturas.emitir({ ...sale, fecha })).toMatchObject({ estado });
  });

  it.each([
    ['2026-12-05', 'aprobado'],
    ['2026-12-11', 'aprobado'],
    ['2026-12-12', 'rechazado'],
  ])('una FCE con fecha %s: %s', async (fecha, estado) => {
    const venta = {
      fce: { cbu: '0110599520000012345678', transferencia: 'SCA', vencimientoPago: '2026-12-31' },
      fecha,
      items: [{ precio: 6_000_000 }],
      letra: 'C',
      puntoVenta: 4,
      receptor: { condicionIva: 'responsable inscripto', documento: { numero: '30500010912', tipo: 'CUIT' } },
    } as const;

    expect(await simulada.arca.facturas.emitir(venta)).toMatchObject({ estado });
  });

  it('una fecha anterior a la del último', async () => {
    await issue();

    expect(await simulada.arca.facturas.emitir({ ...sale, fecha: '2026-12-09' })).toMatchObject({
      estado: 'rechazado',
      motivos: [{ codigo: 10016 }],
    });
  });
});

it('un lote sale con números seguidos', async () => {
  const results = await simulada.arca.facturas.emitirLote([sale, sale, sale]);

  expect(results.map((result) => result.estado === 'aprobado' && result.numero)).toEqual([1, 2, 3]);
});

it('cada simulada empieza vacía', async () => {
  await issue();

  expect(await simularArca().arca.facturas.ultimoNumero(serie)).toBe(0);
});

it('no se conecta a ningún lado, y avisa cada pedido como la de verdad', async () => {
  const alPedir = vi.fn();

  await simularArca({ alPedir }).arca.facturas.emitir(sale);

  expect(
    alPedir.mock.calls.map(
      ([evento]: { operacion?: string; tipo?: string }[]) => `${evento?.operacion} ${evento?.tipo}`,
    ),
  ).toEqual([
    'FECompUltimoAutorizado inicio',
    'FECompUltimoAutorizado fin',
    'FECAESolicitar inicio',
    'FECAESolicitar fin',
  ]);
});

describe('respuestas', () => {
  it('lo que no trae lo dice, y no parece un problema de ARCA', async () => {
    await expect(simulada.arca.servicios.wsfex.FEXGetPARAM_MON()).rejects.toMatchObject({
      codigo: 'ENTRADA_INVALIDA',
      enviado: false,
      message: expect.stringContaining('FEXGetPARAM_MON de wsfex'),
    });
  });

  it('contesta lo que se le pasa, con el pedido a mano', async () => {
    const { arca } = simularArca({
      respuestas: {
        wsfe: {
          FEParamGetCotizacion: ({ MonId }) => ({
            FEParamGetCotizacionResult: { ResultGet: { FchCotiz: '20261209', MonCotiz: 1450.5, MonId } },
          }),
        },
      },
    });

    expect(await arca.servicios.wsfe.FEParamGetCotizacion({ MonId: 'DOL' })).toMatchObject({
      FEParamGetCotizacionResult: { ResultGet: { MonCotiz: 1450.5, MonId: 'DOL' } },
    });
  });
});

it('cada CUIT tiene su numeración', async () => {
  const { arca } = simularArca();
  const otro = arca.paraCuit('30500010912');
  const venta = { items: [{ precio: 100 }], letra: 'C', puntoVenta: 4 } as const;

  await arca.facturas.emitir(venta);
  await arca.facturas.emitir(venta);

  expect(await otro.facturas.emitir(venta)).toMatchObject({ estado: 'aprobado', numero: 1 });
  expect(await arca.facturas.ultimoNumero({ puntoVenta: 4, tipo: 11 })).toBe(2);
  // Pedirlo otra vez no empieza de cero.
  expect(await arca.paraCuit(30_500_010_912).facturas.ultimoNumero({ puntoVenta: 4, tipo: 11 })).toBe(1);
});

it('un CUIT que no autorizó al certificado lo dice, y no se emite nada', async () => {
  const { arca } = simularArca({
    respuestas: {
      wsfe: {
        FECompUltimoAutorizado: () => ({
          FECompUltimoAutorizadoResult: {
            CbteNro: 0,
            CbteTipo: 0,
            Errors: {
              Err: [{ Code: 600, Msg: 'ValidacionDeToken: No aparecio CUIT en lista de relaciones: 30500010912' }],
            },
            PtoVta: 0,
          },
        }),
      },
    },
  });

  await expect(
    arca.paraCuit('30500010912').facturas.emitir({ items: [{ precio: 100 }], letra: 'C', puntoVenta: 4 }),
  ).rejects.toMatchObject({ codigo: 'CUIT_NO_AUTORIZADO', enviado: false });
});
