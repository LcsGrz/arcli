import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ArcaServices } from '../../../arca/services/index.js';
import { ArcaError } from '../../../arca/transport/errors.js';
import { createTables } from '../tables.js';

type Operations = Readonly<Record<string, (request: never, options: never) => Promise<unknown>>>;

const HOUR_MS = 3_600_000;
const tables = (operations: Operations) =>
  createTables({ wscdc: operations, wsfe: operations, wsfex: operations } as unknown as ArcaServices);
const wsfe = (operation: string, list: string, rows: readonly object[]): Operations => ({
  [operation]: async () => Promise.resolve({ [`${operation}Result`]: { ResultGet: { [list]: rows } } }),
});
const wsfex = (operation: string, list: string, rows: readonly object[]): Operations => ({
  [operation]: async () =>
    Promise.resolve({ [`${operation}Result`]: { FEXErr: { ErrCode: 0 }, FEXResultGet: { [list]: rows } } }),
});
const noResults = { Errors: { Err: [{ Code: 602, Msg: 'Sin Resultados' }] } };

beforeEach(() => {
  // 22 h del 24 en Argentina, que en UTC ya es 25.
  vi.useFakeTimers({ now: new Date('2026-12-25T01:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('las tablas', () => {
  const row = { Desc: 'Uno', FchDesde: '20200101', FchHasta: 'NULL', Id: 1 };
  const value = { codigo: '1', descripcion: 'Uno', desde: '2020-01-01', vigente: true };

  it.each([
    ['actividades', wsfe('FEParamGetActividades', 'ActividadesTipo', [row])],
    ['alicuotasIva', wsfe('FEParamGetTiposIva', 'IvaTipo', [row])],
    ['comprobantes', wsfe('FEParamGetTiposCbte', 'CbteTipo', [row])],
    ['conceptos', wsfe('FEParamGetTiposConcepto', 'ConceptoTipo', [row])],
    ['documentos', wsfe('FEParamGetTiposDoc', 'DocTipo', [row])],
    ['monedas', wsfe('FEParamGetTiposMonedas', 'Moneda', [row])],
    ['opcionales', wsfe('FEParamGetTiposOpcional', 'OpcionalTipo', [row])],
    ['paises', wsfe('FEParamGetTiposPaises', 'PaisTipo', [row])],
    ['tributos', wsfe('FEParamGetTiposTributos', 'TributoTipo', [row])],
  ] as const)('%s', async (name, operations) => {
    expect((await tables(operations)[name]()).filas).toEqual([value]);
  });

  it.each([
    ['actividades', 'FEXGetPARAM_Actividades', 'ClsFEXResponse_ActividadTipo', { Desc: 'Uno', Id: 1 }],
    ['comprobantes', 'FEXGetPARAM_Cbte_Tipo', 'ClsFEXResponse_Cbte_Tipo', { Cbte_Ds: 'Uno', Cbte_Id: 1 }],
    ['cuitsPaises', 'FEXGetPARAM_DST_CUIT', 'ClsFEXResponse_DST_cuit', { DST_CUIT: 1, DST_Ds: 'Uno' }],
    ['idiomas', 'FEXGetPARAM_Idiomas', 'ClsFEXResponse_Idi', { Idi_Ds: 'Uno', Idi_Id: 1 }],
    ['incoterms', 'FEXGetPARAM_Incoterms', 'ClsFEXResponse_Inc', { Inc_Ds: 'Uno', Inc_Id: '1' }],
    ['monedas', 'FEXGetPARAM_MON', 'ClsFEXResponse_Mon', { Mon_Ds: 'Uno', Mon_Id: '1' }],
    ['opcionales', 'FEXGetPARAM_Opcionales', 'ClsFEXResponse_Opc', { Opc_Ds: 'Uno', Opc_Id: 1 }],
    ['paises', 'FEXGetPARAM_DST_pais', 'ClsFEXResponse_DST_pais', { DST_Codigo: '1', DST_Ds: 'Uno' }],
    ['tipos', 'FEXGetPARAM_Tipo_Expo', 'ClsFEXResponse_Tex', { Tex_Ds: 'Uno', Tex_Id: 1 }],
    ['unidades', 'FEXGetPARAM_UMed', 'ClsFEXResponse_UMed', { Umed_Ds: 'Uno', Umed_Id: 1 }],
  ] as const)('exportación: %s', async (name, operation, list, raw) => {
    const { filas } = await tables(wsfex(operation, list, [raw])).exportacion[name]();

    expect(filas).toEqual([{ codigo: '1', descripcion: 'Uno', vigente: true }]);
  });

  it.each([
    ['comprobantes', wsfe('ComprobantesTipoConsultar', 'CbteTipo', [row])],
    ['documentos', wsfe('DocumentosTipoConsultar', 'DocTipo', [row])],
    ['modalidades', wsfe('ComprobantesModalidadConsultar', 'FacModTipo', [{ ...row, Cod: 'CAE', Id: undefined }])],
  ] as const)('constatación: %s', async (name, operations) => {
    expect((await tables(operations).constatacion[name]()).filas).toEqual([
      { ...value, codigo: name === 'modalidades' ? 'CAE' : '1' },
    ]);
  });

  it('las condiciones de IVA dicen en qué clases valen', async () => {
    const rows = [{ Cmp_Clase: 'A/M/C', Desc: 'IVA Responsable Inscripto', Id: 1 }];

    expect(
      (await tables(wsfe('FEParamGetCondicionIvaReceptor', 'CondicionIvaReceptor', rows)).condicionesIva()).filas,
    ).toEqual([{ clases: 'A/M/C', codigo: '1', descripcion: 'IVA Responsable Inscripto', vigente: true }]);
  });

  it('el último día todavía vale, con la hora de Argentina', async () => {
    const rows = ['20261224', '20261223'].map((FchHasta) => ({ Desc: 'X', FchHasta, Id: '060' }));
    const { filas } = await tables(wsfe('FEParamGetTiposMonedas', 'Moneda', rows)).monedas();

    expect(filas.map(({ codigo, vigente }) => [codigo, vigente])).toEqual([
      ['060', true],
      ['060', false],
    ]);
  });

  it('los puntos de venta', async () => {
    const own = wsfe('FEParamGetPtosVenta', 'PtoVenta', [
      { Bloqueado: 'N', EmisionTipo: 'CAE - RECE', FchBaja: 'NULL', Nro: 1 },
      { Bloqueado: 'S', FchBaja: '20250301', Nro: 2 },
    ]);
    const exportOnes = wsfex('FEXGetPARAM_PtoVenta', 'ClsFEXResponse_PtoVenta', [{ Pve_Bloqueado: 'N', Pve_Nro: 3 }]);

    expect((await tables(own).puntosDeVenta()).filas).toEqual([
      { bloqueado: false, emision: 'CAE - RECE', numero: 1 },
      { baja: '2025-03-01', bloqueado: true, numero: 2 },
    ]);
    expect((await tables(exportOnes).exportacion.puntosDeVenta()).filas).toEqual([{ bloqueado: false, numero: 3 }]);
  });

  it('"Sin Resultados" es una tabla vacía; otro error o una respuesta sin tabla, no', async () => {
    const points = async (answer: object) =>
      tables({
        FEParamGetPtosVenta: async () => Promise.resolve({ FEParamGetPtosVentaResult: answer }),
      }).puntosDeVenta();

    expect((await points(noResults)).filas).toEqual([]);
    await expect(points({ Errors: { Err: [{ Code: 600, Msg: 'Token' }] } })).rejects.toMatchObject({
      codigo: 'ERROR_ARCA',
    });
    await expect(points({})).rejects.toMatchObject({ codigo: 'RESPUESTA_ILEGIBLE' });
    await expect(
      tables({
        FEXGetPARAM_MON: async () =>
          Promise.resolve({
            FEXGetPARAM_MONResult: { FEXErr: { ErrCode: 1000, ErrMsg: 'Usuario' }, FEXResultGet: {} },
          }),
      }).exportacion.monedas(),
    ).rejects.toMatchObject({ codigo: 'ERROR_ARCA' });
  });
});

describe('lo guardado', () => {
  const answer = { FEParamGetTiposMonedasResult: { ResultGet: { Moneda: [{ Desc: 'Dólar', Id: 'DOL' }] } } };
  const counting = () => {
    const query = vi.fn(async (_request: unknown, _options: unknown) => Promise.resolve(answer));

    return { monedas: tables({ FEParamGetTiposMonedas: query }).monedas, query };
  };

  it('dos pedidos, juntos o seguidos, hacen uno solo a ARCA', async () => {
    const { monedas, query } = counting();

    await Promise.all([monedas(), monedas()]);
    await monedas();

    expect(query).toHaveBeenCalledTimes(1);
  });

  it('se vuelve a pedir a la hora, o si se fuerza', async () => {
    const { monedas, query } = counting();

    await monedas();
    await monedas({ actualizar: true });
    expect(query).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(HOUR_MS);
    await monedas();
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('con una señal propia no se comparte el pedido', async () => {
    const { monedas, query } = counting();
    const { signal: senal } = new AbortController();

    await Promise.all([monedas(), monedas({ senal })]);

    expect(query.mock.calls.map(([, options]) => options)).toEqual([{}, { senal }]);
  });

  it('si ARCA falla vuelve la guardada, con el error y de cuándo es', async () => {
    const { monedas, query } = counting();
    const { leida } = await monedas();
    const error = new ArcaError('SIN_CONEXION', 'No contesta', { enviado: false });

    vi.advanceTimersByTime(2 * HOUR_MS);
    query.mockRejectedValueOnce(error);

    expect(await monedas()).toEqual({ error, filas: [expect.objectContaining({ codigo: 'DOL' })], leida });
    // El error no queda guardado.
    expect(await monedas()).not.toHaveProperty('error');
  });

  it('sin una guardada, o si se canceló, el error sale', async () => {
    const { monedas, query } = counting();

    query.mockRejectedValueOnce(new ArcaError('SIN_CONEXION', 'No contesta', { enviado: false }));
    await expect(monedas()).rejects.toMatchObject({ codigo: 'SIN_CONEXION' });

    await monedas();
    query.mockRejectedValueOnce(new ArcaError('CONSULTA_CANCELADA', 'Cancelada', { enviado: true }));
    await expect(monedas({ actualizar: true })).rejects.toMatchObject({ codigo: 'CONSULTA_CANCELADA' });
  });
});

describe('la cotización', () => {
  const quoting = (published: Readonly<Record<string, number>>) => {
    const query = vi.fn(async ({ FchCotiz = 'vigente' }: { readonly FchCotiz?: string }) => {
      const MonCotiz = published[FchCotiz];

      return Promise.resolve({
        FEParamGetCotizacionResult:
          MonCotiz === undefined
            ? noResults
            : { ResultGet: { FchCotiz: FchCotiz.replace('vigente', '20261223'), MonCotiz } },
      });
    });

    return { cotizacion: tables({ FEParamGetCotizacion: query }).cotizacion, query };
  };

  it.each([undefined, '2026-12-24', '2026-12-29'])('para hoy o después, la vigente (%s)', async (fecha) => {
    const { cotizacion } = quoting({ vigente: 1450 });

    expect(await cotizacion('DOL', fecha === undefined ? {} : { fecha })).toEqual({
      fecha: '2026-12-23',
      moneda: 'DOL',
      valor: 1450,
    });
  });

  it('para una fecha pasada, la del día hábil anterior', async () => {
    // El 8 de diciembre es feriado y el 7 fue puente: antes hay un fin de semana.
    const { cotizacion, query } = quoting({ '20261204': 1430, '20261209': 1440, vigente: 1450 });

    expect(await cotizacion('DOL', { fecha: '2026-12-09' })).toEqual({
      fecha: '2026-12-04',
      moneda: 'DOL',
      valor: 1430,
    });
    expect(query).toHaveBeenCalledTimes(5);
  });

  it('una respuesta sin el valor no se toma como un día sin publicar', async () => {
    const { cotizacion, query } = quoting({ '20261207': 1435, '20261208': 0 });

    await expect(cotizacion('DOL', { fecha: '2026-12-09' })).rejects.toMatchObject({ codigo: 'RESPUESTA_ILEGIBLE' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('sin ninguna publicada da error, y una fecha mal escrita no llega a ARCA', async () => {
    const { cotizacion, query } = quoting({});

    await expect(cotizacion('XXX', { fecha: '2026-12-09' })).rejects.toMatchObject({ codigo: 'ERROR_ARCA' });
    expect(query).toHaveBeenCalledTimes(7);
    await expect(cotizacion('DOL', { fecha: '09/12/2026' })).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
    expect(query).toHaveBeenCalledTimes(7);
  });
});
