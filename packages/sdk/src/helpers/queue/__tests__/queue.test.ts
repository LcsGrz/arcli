import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type ArcaSimulada, simularArca } from '../../../testing/index.js';
import type { Resultado, Venta } from '../../invoices/types.js';
import { addDays, todayInArgentina } from '../../validation/dates.js';
import type { Cola } from '../queue.js';
import { type GuardadoVentas, ventasEnArchivo, ventasEnMemoria } from '../store.js';

const sale = { items: [{ precio: 1500.5 }], letra: 'C', puntoVenta: 4 } as const;
const identified = {
  items: [{ iva: 21, precio: 5_000_000 }],
  letra: 'A',
  preciosConIva: false,
  puntoVenta: 4,
  receptor: { condicionIva: 'responsable inscripto', documento: { numero: '30500010912', tipo: 'CUIT' } },
} as const;
const abroad = {
  cliente: { domicilio: 'Rua 1', idImpositivo: 'X', nombre: 'João ¿' },
  exporta: 'bienes',
  formaPago: 'Transferencia',
  incoterm: { codigo: 'FOB' },
  items: [{ descripcion: 'Caja', precio: 10 }],
  moneda: { codigo: 'PES', cotizacion: 1 },
  pais: 203,
  puntoVenta: 5,
} as const;
let simulada: ArcaSimulada;
let store: GuardadoVentas;
let cola: Cola;

const last = async () => simulada.arca.facturas.ultimoNumero({ puntoVenta: 4, tipo: 11 });
const lastAbroad = async () => simulada.arca.exportacion.ultimoNumero({ puntoVenta: 5, tipo: 19 });
const states = async () => (await cola.listar()).map(({ clave, estado }) => [clave, estado]);

beforeEach(() => {
  simulada = simularArca();
  store = ventasEnMemoria();
  cola = simulada.arca.cola(store);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('la clave', () => {
  it('con la misma venta, aunque venga en otro orden, devuelve el mismo comprobante', async () => {
    const first = await cola.emitir('p-1', sale);
    const again = await cola.emitir('p-1', { puntoVenta: 4, letra: 'C', items: [{ precio: 1500.5 }] });

    expect(first).toMatchObject({ estado: 'aprobado', numero: 1 });
    expect(again).toEqual(first);
    expect(await last()).toBe(1);
  });

  it('dos llamadas a la vez con la misma clave emiten una', async () => {
    const results = await Promise.all([cola.emitir('p-1', sale), cola.emitir('p-1', sale)]);

    expect(results.map((result) => 'numero' in result && result.numero)).toEqual([1, 1]);
    expect(await last()).toBe(1);
  });

  it('con otra venta falla, y no manda nada', async () => {
    await cola.emitir('p-1', sale);

    await expect(cola.emitir('p-1', { ...sale, items: [{ precio: 1 }] })).rejects.toMatchObject({
      codigo: 'VENTA_DISTINTA',
      enviado: false,
    });
    expect(await last()).toBe(1);
  });

  it('una rechazada no se reintenta sola, y se corrige con la misma clave', async () => {
    simulada.provocar({ codigo: 10015, mensaje: 'Falta el documento.', tipo: 'rechazo' });

    expect(await cola.emitir('p-1', sale)).toMatchObject({ estado: 'rechazado' });
    expect((await cola.reintentar()).size).toBe(0);
    expect(await cola.listar()).toMatchObject([{ estado: 'rechazado', mensaje: '10015 Falta el documento.' }]);
    expect(await cola.emitir('p-1', { ...sale, items: [{ precio: 2 }] })).toMatchObject({ estado: 'aprobado' });
  });

  it('una mal armada, o sin clave, no se guarda', async () => {
    await expect(cola.emitir('p-1', { ...sale, puntoVenta: 0 })).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
    await expect(cola.emitir('', sale)).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
    expect(await cola.listar()).toEqual([]);
  });

  it('no se mezcla con las de otro CUIT en el mismo guardado', async () => {
    await cola.emitir('p-1', sale);

    const other = simularArca({ cuit: '30-50001091-2' }).arca.cola(store);

    expect(await other.listar()).toEqual([]);
  });
});

describe('reintentar', () => {
  it('una en duda que sí salió queda aprobada con su CAE, sin emitir otra', async () => {
    simulada.provocar({ tipo: 'respuesta perdida' });

    expect(await cola.emitir('p-1', sale)).toMatchObject({ estado: 'dudoso', numero: 1 });
    expect((await cola.reintentar()).get('p-1')).toMatchObject({
      cae: expect.stringMatching(/^\d{14}$/),
      comprobante: { numero: 1, total: 1500.5 },
      estado: 'aprobado',
      // Sin receptor, una igual de otro sistema no se distingue: lo dice.
      observaciones: [{ codigo: 0, mensaje: expect.stringContaining('no está identificado') }],
    });
    expect(await last()).toBe(1);
  });

  it.each<[string, Venta]>([
    [
      'A con todo',
      {
        ...identified,
        descuento: { importe: 50 },
        items: [
          { cantidad: 3, iva: 21, precio: '1234.567' },
          { descuento: { porcentaje: 7 }, iva: 10.5, precio: 99.99 },
          { iva: 'exento', precio: 33.33 },
          { iva: 'no gravado', precio: 12.01 },
        ],
        tributos: [{ alicuota: 3, base: 150.34, descripcion: 'IIBB', id: 2, importe: 4.51 }],
      },
    ],
    [
      'servicio en dólares',
      {
        ...identified,
        concepto: 'servicios',
        moneda: { codigo: 'DOL', cotizacion: 1400.5 },
        servicio: { desde: '2026-12-01', hasta: '2026-12-31', vencimientoPago: '2099-12-31' },
      },
    ],
    ['nota', { ...identified, asociado: { numero: 1, puntoVenta: 4, tipo: 1 }, clase: 'nota de credito' }],
    [
      'FCE',
      { ...identified, fce: { cbu: '0110599520000012345678', transferencia: 'SCA', vencimientoPago: '2099-12-31' } },
    ],
  ])('reconoce como propia una %s', async (_name, venta) => {
    simulada.provocar({ tipo: 'respuesta perdida' });
    const { comprobante } = (await cola.emitir('p-1', venta)) as Resultado;

    expect((await cola.reintentar()).get('p-1')).toMatchObject({ comprobante, estado: 'aprobado', observaciones: [] });
    expect(await simulada.arca.facturas.ultimoNumero({ puntoVenta: 4, tipo: comprobante.tipo })).toBe(1);
  });

  it('una en duda que no salió se emite una vez, aunque la primera llegue tarde', async () => {
    simulada.provocar({ tipo: 'llega tarde' });
    await cola.emitir('p-1', sale);

    const [first, second] = await Promise.all([cola.reintentar(), simulada.arca.cola(store).reintentar()]);

    simulada.entregarDemorados();

    expect(first.size + second.size).toBe(1);
    expect(await states()).toEqual([['p-1', 'aprobado']]);
    expect(await last()).toBe(1);
  });

  it('la que no salió por falta de conexión queda pendiente, y corta las que siguen', async () => {
    simulada.provocar({ tipo: 'sin conexion' }, { tipo: 'sin conexion' }, { tipo: 'sin conexion' });
    expect(await cola.emitir('p-1', sale)).toMatchObject({ error: { codigo: 'SIN_CONEXION' }, estado: 'pendiente' });
    await cola.emitir('p-2', sale);

    expect([...(await cola.reintentar()).keys()]).toEqual(['p-1']);
    expect((await cola.reintentar()).size).toBe(2);
    expect(await last()).toBe(2);
  });

  it('dos ventas iguales no toman el mismo comprobante', async () => {
    simulada.provocar({ tipo: 'llega tarde' });
    await cola.emitir('p-1', sale);

    // Toma el número que quedó libre, y la demorada ya no puede salir.
    expect(await cola.emitir('p-2', sale)).toMatchObject({ estado: 'aprobado', numero: 1 });
    simulada.entregarDemorados();

    expect((await cola.reintentar()).get('p-1')).toMatchObject({ estado: 'aprobado', numero: 2 });
    expect(await last()).toBe(2);
  });

  it('si otro sistema tomó el número, va con el que sigue', async () => {
    simulada.provocar({ tipo: 'numero tomado' });

    expect(await cola.emitir('p-1', sale)).toMatchObject({ estado: 'aprobado', numero: 2 });
  });

  it('si otro sistema le gana siempre, queda pendiente', async () => {
    simulada.provocar(...Array.from({ length: 5 }, () => ({ tipo: 'numero tomado' }) as const));

    expect(await cola.emitir('p-1', sale)).toMatchObject({ error: { codigo: 'ERROR_ARCA' }, estado: 'pendiente' });
  });

  it('una sin fecha que venció va con la de hoy; con fecha, se rechaza', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T15:00:00Z'), toFake: ['Date'] });
    simulada.provocar({ tipo: 'llega tarde' }, { tipo: 'llega tarde' });
    await cola.emitir('p-1', sale);
    await simulada.arca.cola(store).emitir('p-2', { ...sale, fecha: '2026-12-01', puntoVenta: 6 });
    vi.setSystemTime(new Date('2026-12-20T15:00:00Z'));

    const results = await cola.reintentar();

    expect(results.get('p-1')).toMatchObject({ comprobante: { fecha: '2026-12-20' }, estado: 'aprobado' });
    expect(results.get('p-2')).toMatchObject({ estado: 'rechazado', motivos: [{ codigo: 10016 }] });
  });

  it('si ARCA tiene ahí uno parecido, no emite: que lo mire una persona', async () => {
    simulada.provocar({ tipo: 'llega tarde' });
    await cola.emitir('p-1', sale);
    await simulada.arca.facturas.emitir({
      ...sale,
      concepto: 'servicios',
      servicio: { desde: '2026-12-01', hasta: '2026-12-31', vencimientoPago: '2099-12-31' },
    });

    expect((await cola.reintentar()).get('p-1')).toMatchObject({
      error: { codigo: 'COMPROBANTE_PARECIDO' },
      estado: 'dudoso',
    });

    await cola.descartar('p-1');

    expect(await cola.listar()).toEqual([]);
  });
});

describe('exportación', () => {
  it.each(['respuesta perdida', 'llega tarde'] as const)('%s: sale una sola', async (tipo) => {
    simulada.provocar({ tipo });

    expect(await cola.emitir('e-1', abroad)).toMatchObject({ estado: 'dudoso' });
    expect((await cola.reintentar()).get('e-1')).toMatchObject({ estado: 'aprobado', numero: 1 });
    simulada.entregarDemorados();
    expect(await lastAbroad()).toBe(1);
  });

  it('dos iguales no toman el mismo ID', async () => {
    simulada.provocar({ tipo: 'llega tarde' });
    await cola.emitir('e-1', abroad);

    expect(await cola.emitir('e-2', abroad)).toMatchObject({ estado: 'aprobado', numero: 1 });
    expect((await cola.reintentar()).get('e-1')).toMatchObject({ estado: 'aprobado', numero: 2 });
  });

  it('el ID que usó otro sistema se cambia por el que sigue', async () => {
    simulada.provocar({ tipo: 'numero tomado' });

    expect(await cola.emitir('e-1', abroad)).toMatchObject({ estado: 'aprobado', numero: 2 });
  });

  it('un 1535 por la fecha es un rechazo: insistir no lo arregla', async () => {
    await simulada.arca.exportacion.emitir(abroad);

    const fecha = addDays(todayInArgentina(Date.now()), -1);

    expect(await cola.emitir('e-1', { ...abroad, fecha })).toMatchObject({
      estado: 'rechazado',
      motivos: [{ codigo: 1535 }],
    });
    expect(await lastAbroad()).toBe(1);
  });

  it('una sin fecha que venció va con la de hoy', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T15:00:00Z'), toFake: ['Date'] });
    simulada.provocar({ tipo: 'llega tarde' });
    await cola.emitir('e-1', abroad);
    vi.setSystemTime(new Date('2026-12-20T15:00:00Z'));

    expect((await cola.reintentar()).get('e-1')).toMatchObject({
      comprobante: { fecha: '2026-12-20' },
      estado: 'aprobado',
    });
  });
});

describe('si falla el guardado', () => {
  it('antes de mandar, no se manda', async () => {
    let saves = 0;
    const failing = simulada.arca.cola({
      ...store,
      guardar: async (...row) => {
        saves += 1;
        if (saves === 2) throw new Error('disco lleno');

        return store.guardar(...row);
      },
    });

    expect(await failing.emitir('p-1', sale)).toMatchObject({
      error: { codigo: 'VENTAS_SIN_GUARDAR' },
      estado: 'pendiente',
    });
    expect(await last()).toBe(0);
  });

  it('después, devuelve lo que pasó y la próxima vez no emite otra', async () => {
    let saves = 0;
    const failing = simulada.arca.cola({
      ...store,
      guardar: async (...row) => {
        saves += 1;
        if (saves === 3) throw new Error('disco lleno');

        return store.guardar(...row);
      },
    });

    expect(await failing.emitir('p-1', sale)).toMatchObject({
      estado: 'aprobado',
      sinGuardar: { codigo: 'VENTAS_SIN_GUARDAR' },
    });
    expect(await failing.emitir('p-1', sale)).toMatchObject({ estado: 'aprobado', numero: 1 });
    expect(await last()).toBe(1);
  });

  it('un texto roto se dice, no se saltea', async () => {
    await store.guardar('testing|20333333334|p-1', '{');

    await expect(cola.listar()).rejects.toMatchObject({
      codigo: 'VENTAS_SIN_GUARDAR',
      message: expect.stringContaining('p-1'),
    });
  });

  it('si falla al soltar el turno, igual vuelve lo que se emitió', async () => {
    const failing = simulada.arca.cola({
      ...store,
      exclusivo: async (tarea) => {
        await tarea();
        throw new Error('se cayó la base');
      },
    });

    expect(await failing.emitir('p-1', sale)).toMatchObject({ estado: 'aprobado', numero: 1 });
  });
});

it('reintentarCada corre solo, avisa y se para', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  simulada.provocar({ tipo: 'respuesta perdida' });
  await cola.emitir('p-1', sale);

  const finished = Promise.withResolvers<number>();
  const stop = cola.reintentarCada({
    alTerminar: (results) => {
      finished.resolve(results.size);
    },
    minutos: 5,
  });

  vi.advanceTimersByTime(5 * 60_000);
  expect(await finished.promise).toBe(1);
  stop();
  expect(vi.getTimerCount()).toBe(0);
  expect(() => cola.reintentarCada({ minutos: 0 })).toThrow('minutos');
});

describe('ventasEnArchivo', () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'cola-'));
  });
  afterEach(() => {
    rmSync(folder, { force: true, recursive: true });
  });

  it('guarda, pisa, ordena y borra; y dos colas sobre el mismo archivo emiten una', async () => {
    const path = join(folder, 'ventas.db');
    const file = ventasEnArchivo(path);

    await file.guardar('b', '1');
    await file.guardar('a', '2');
    await file.guardar('b', '3');
    expect(await file.listar()).toEqual([
      { clave: 'b', texto: '3' },
      { clave: 'a', texto: '2' },
    ]);
    await file.borrar('b');
    expect([await file.leer('b'), await file.leer('a')]).toEqual([undefined, '2']);
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);

    const [first, second] = [file, ventasEnArchivo(path)].map((each) => simulada.arca.cola(each));

    await Promise.all([first?.emitir('p-1', sale), second?.emitir('p-1', sale)]);
    expect(await last()).toBe(1);
  });

  it('con otra venta esperando en este programa, otro programa no entra', async () => {
    const path = join(folder, 'ventas.db');
    const file = ventasEnArchivo(path);
    const tryFromOther = () =>
      spawnSync(process.execPath, [
        '-e',
        `const lock = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
         try { lock.exec('BEGIN EXCLUSIVE'); console.log('entró'); } catch { console.log('ocupado'); }`,
        `${path}.turno`,
      ])
        .stdout.toString()
        .trim();
    const order: number[] = [];
    let waiting: Promise<unknown> = Promise.resolve();

    await file.exclusivo(async () => {
      waiting = Promise.all([
        file.exclusivo(async () => order.push(1)),
        ventasEnArchivo(path).exclusivo(async () => order.push(2)),
        ventasEnArchivo(join(folder, '.', 'ventas.db')).guardar('a', '1'),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(tryFromOther()).toBe('ocupado');
      expect(order).toEqual([]);
    });
    await waiting;
    expect(order).toEqual([1, 2]);
    expect(tryFromOther()).toBe('entró');
  });

  it('espera al otro programa, y si se corta toma el turno', async () => {
    const path = join(folder, 'ventas.db');
    const file = ventasEnArchivo(path);
    // Toma el turno, avisa, y no lo suelta hasta que lo matan.
    const other = spawn(process.execPath, [
      '-e',
      `const lock = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
       lock.exec('BEGIN EXCLUSIVE');
       process.stdout.write('listo');
       setInterval(() => undefined, 1000);`,
      `${path}.turno`,
    ]);
    let entered = false;

    await once(other.stdout, 'data');

    const turn = file.exclusivo(async () => {
      entered = true;
    });

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(entered).toBe(false);
    other.kill('SIGKILL');
    await turn;
    expect(entered).toBe(true);
  });
});
