import type { Arca } from '@arcasdk/core';
import { describe, expect, it, vi } from 'vitest';

import type { FceStatusQuery } from '../../../modules/fce/fce-status';
import { ArcaFceStatusGateway } from '../arca-fce-status.gateway';

const QUERY: FceStatusQuery = { periodo: { desde: '2026-11-01', hasta: '2026-11-30' }, rol: 'emisor' };

/** Como lo manda testing: punto de venta, número, CUIT e importe en texto, y las fechas como `Date`. */
const RAW = {
  AliasEmisor: 'alias.de.prueba',
  CBUEmisor: '0110599520000012345678',
  codMoneda: 'PES',
  codTipoCmp: 201,
  cuitEmisor: '20111111112',
  cuitReceptor: '30709965812',
  estado: { estado: 'Recepcionado', fechaHoraEstado: new Date('2026-11-16T02:00:00.000Z') },
  fechaEmision: new Date('2026-11-15T00:00:00.000Z'),
  fechaVenAcep: new Date('2026-12-08T00:00:00.000Z'),
  importeTotal: '6050000.10',
  nroCmp: '8',
  ptovta: '3',
  razonSocialEmi: 'Vendedor de Ejemplo SA',
  razonSocialRecep: 'Comprador de Ejemplo SA',
};

const answer = (comprobante: unknown, extra: object = {}) => ({
  consultarCmpReturn: { ...(comprobante === undefined ? {} : { arrayComprobantes: { comprobante } }), ...extra },
});

function gatewayOf(...answers: unknown[]) {
  const consult = vi.fn<(request: unknown) => Promise<unknown>>();

  for (const item of answers) {
    consult.mockResolvedValueOnce(item);
  }

  return {
    consult,
    gateway: new ArcaFceStatusGateway({ wsfecredService: { consultarComprobantes: consult } } as unknown as Arca),
  };
}

describe('ArcaFceStatusGateway', () => {
  it('lee los números en texto y las fechas con hora, sin el CBU ni el alias', async () => {
    const { gateway } = gatewayOf(answer([RAW]));

    expect(await gateway.listVouchers(QUERY)).toEqual([
      {
        contraparte: { cuit: '30709965812', nombre: 'Comprador de Ejemplo SA' },
        estado: 'Recepcionado',
        estadoDesde: '2026-11-16T02:00:00.000Z',
        fecha: '2026-11-15',
        moneda: 'PES',
        numero: 8,
        puntoVenta: 3,
        tipo: 201,
        totalCentavos: 605000010,
        vencimiento: '2026-12-08',
      },
    ]);
  });

  it('una sola fila puede venir sin lista, y las fechas, como texto', async () => {
    const { gateway } = gatewayOf(
      answer({
        ...RAW,
        estado: { estado: 'Aceptado', fechaHoraEstado: '2026-12-09T04:00:15.000Z' },
        fechaEmision: '2026-11-15',
        fechaVenAcep: undefined,
        tipoAcep: 'Tacita',
      }),
    );

    expect(await gateway.listVouchers({ ...QUERY, rol: 'receptor' })).toMatchObject([
      {
        aceptacion: 'tacita',
        contraparte: { cuit: '20111111112', nombre: 'Vendedor de Ejemplo SA' },
        fecha: '2026-11-15',
        vencimiento: undefined,
      },
    ]);
  });

  it.each([
    ['sin la lista', answer(undefined)],
    ['con la lista vacía', { consultarCmpReturn: { arrayComprobantes: null } }],
  ])('ninguna, %s', async (_name, empty) => {
    expect(await gatewayOf(empty).gateway.listVouchers(QUERY)).toEqual([]);
  });

  it('manda a ARCA el rol, las fechas de emisión y solo los filtros pedidos, en el orden del WSDL', async () => {
    const { consult, gateway } = gatewayOf(answer(undefined), answer(undefined));

    await gateway.listVouchers(QUERY);
    await gateway.listVouchers({ ...QUERY, cuit: '30709965812', estado: 'Rechazado', rol: 'receptor' });

    const fecha = { desde: '2026-11-01', hasta: '2026-11-30', tipo: 'Emision' };

    expect(consult.mock.calls[0]?.[0]).toStrictEqual({ fecha, rolCUITRepresentada: 'Emisor' });
    expect(consult.mock.calls[1]?.[0]).toStrictEqual({
      CUITContraparte: 30709965812,
      estadoCmp: 'Rechazado',
      fecha,
      rolCUITRepresentada: 'Receptor',
    });
    expect(Object.keys(consult.mock.calls[1]?.[0] as object)).toEqual([
      'rolCUITRepresentada',
      'CUITContraparte',
      'estadoCmp',
      'fecha',
    ]);
  });

  it('trae todas las páginas, sin repetir', async () => {
    const { consult, gateway } = gatewayOf(
      answer([RAW], { hayMas: 'S', nroPagina: 1 }),
      answer([RAW, { ...RAW, nroCmp: '9' }], { hayMas: 'S', nroPagina: 2 }),
      answer({ ...RAW, nroCmp: '10' }, { hayMas: 'N', nroPagina: 3 }),
    );

    expect((await gateway.listVouchers(QUERY)).map(({ numero }) => numero)).toEqual([8, 9, 10]);
    expect(consult.mock.calls.map(([request]) => (request as { nroPagina?: number }).nroPagina)).toEqual([
      undefined,
      2,
      3,
    ]);
  });

  it('si ARCA repite la página, corta con error en vez de dar una lista incompleta', async () => {
    const page = answer([RAW], { hayMas: 'S', nroPagina: 1 });

    await expect(gatewayOf(page, page).gateway.listVouchers(QUERY)).rejects.toMatchObject({
      code: 'FCE_STATUS_ERROR',
      message: expect.stringContaining('hay más comprobantes') as string,
    });
  });

  it.each([
    ['un error', { arrayErrores: { codigoDescripcion: { codigo: 1001, descripcion: 'CUIT inválido' } } }],
    [
      'un error de formato',
      { arrayErroresFormato: { codigoDescripcionString: [{ codigo: 1001, descripcion: 'CUIT inválido' }] } },
    ],
  ])('%s de ARCA es FCE_STATUS_ERROR, con su código', async (_name, extra) => {
    await expect(gatewayOf(answer(undefined, extra)).gateway.listVouchers(QUERY)).rejects.toMatchObject({
      code: 'FCE_STATUS_ERROR',
      details: { errores: [{ codigo: 1001, mensaje: 'CUIT inválido' }] },
      message: 'ARCA no pudo informar el estado de las FCE: 1001 CUIT inválido',
    });
  });

  it.each([
    ['número', { nroCmp: 'x' }],
    ['estado', { estado: undefined }],
    ['fecha', { fechaEmision: new Date(Number.NaN) }],
  ])('uno sin %s que se pueda leer es un error, no se saltea', async (_name, broken) => {
    await expect(gatewayOf(answer([RAW, { ...RAW, ...broken }])).gateway.listVouchers(QUERY)).rejects.toMatchObject({
      code: 'FCE_STATUS_ERROR',
    });
  });

  it('un certificado sin wsfecred es FCE_SERVICE_NOT_AUTHORIZED', async () => {
    const { consult, gateway } = gatewayOf();

    consult.mockRejectedValueOnce(new Error('ns1:coe.notAuthorized'));

    await expect(gateway.listVouchers(QUERY)).rejects.toMatchObject({ code: 'FCE_SERVICE_NOT_AUTHORIZED' });
  });
});
