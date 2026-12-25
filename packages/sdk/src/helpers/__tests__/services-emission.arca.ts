import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { ArcaAccess } from '../../arca/access/access.js';
import { fileTickets } from '../../arca/access/ticket-store.js';
import { createServices } from '../../arca/services/create-services.js';
import { toArcaDate, todayInArgentina } from '../validation/dates.js';

/**
 * Emite en ARCA testing con los servicios que las ayudas no usan, y consulta lo emitido. Las variables, en
 * `login.arca.ts`. En testing la numeración de un punto de venta es una sola para `wsfe`, `wsmtxca` y `wsbfe`: van de a uno.
 */
const { ARCA_CRT, ARCA_CUIT, ARCA_KEY, ARCA_PV, ARCA_TICKETS } = process.env;

const today = todayInArgentina(Date.now());
const pointOfSale = Number(ARCA_PV);
const RECEIVER = 30_500_010_912;
const subtotals = { arraySubtotalesIVA: { subtotalIVA: [{ codigo: 5, importe: 21 }] } };

describe.skipIf(!ARCA_CRT || !ARCA_KEY || !ARCA_CUIT || !ARCA_PV || !ARCA_TICKETS)('emitir contra ARCA', () => {
  const open = () =>
    createServices({
      acceso: new ArcaAccess({
        certificado: readFileSync(ARCA_CRT ?? '', 'utf8'),
        clave: readFileSync(ARCA_KEY ?? '', 'utf8'),
        entorno: 'testing',
        tickets: fileTickets({ carpeta: ARCA_TICKETS ?? '' }),
      }),
      cuit: ARCA_CUIT ?? '',
      entorno: 'testing',
    });

  /** El número que sigue en `wsmtxca`. */
  async function nextItemized(type: number): Promise<number> {
    const { numeroComprobante } = await open().wsmtxca.consultarUltimoComprobanteAutorizado({
      consultaUltimoComprobanteAutorizadoRequest: { codigoTipoComprobante: type, numeroPuntoVenta: pointOfSale },
    });

    return (numeroComprobante ?? 0) + 1;
  }

  const header = (type: number, number: number) => ({
    codigoConcepto: 1,
    codigoMoneda: 'PES',
    codigoTipoComprobante: type,
    codigoTipoDocumento: 80,
    cotizacionMoneda: 1,
    fechaEmision: today,
    numeroComprobante: number,
    numeroDocumento: RECEIVER,
    numeroPuntoVenta: pointOfSale,
  });
  const product = { codigo: 'P1', codigoCondicionIVA: 5, codigoMtx: '7790001001139', codigoUnidadMedida: 7 };

  /** Lo emitido, como lo tiene ARCA, tiene que traer todo lo que se mandó. */
  async function expectItemized(sent: { codigoTipoComprobante: number; numeroComprobante: number }, cae?: number) {
    const { comprobante } = await open().wsmtxca.consultarComprobante({
      consultaComprobanteRequest: {
        codigoTipoComprobante: sent.codigoTipoComprobante,
        numeroComprobante: sent.numeroComprobante,
        numeroPuntoVenta: pointOfSale,
      },
    });

    expect(cae).toBeGreaterThan(0);
    expect(comprobante).toMatchObject({ ...sent, codigoAutorizacion: cae });
  }

  // La A lleva el precio sin IVA y el IVA de cada ítem; la B, el precio final.
  it.each([
    ['A', 1, { condicionIVAReceptor: 1 }, { importeIVA: 21, precioUnitario: 100 }],
    ['B', 6, { condicionIVAReceptor: 4 }, { precioUnitario: 121 }],
  ])('wsmtxca: una %s con ítems', async (_letter, type, receiver, price) => {
    const sent = {
      ...header(type, await nextItemized(type)),
      ...receiver,
      ...subtotals,
      arrayItems: {
        item: [{ ...product, ...price, cantidad: 1, descripcion: 'Ñandú & <uno>', importeItem: 121, unidadesMtx: 1 }],
      },
      importeGravado: 100,
      importeSubtotal: 100,
      importeTotal: 121,
    };
    const answer = await open().wsmtxca.autorizarComprobante({ comprobanteCAERequest: sent });

    expect(answer.resultado, JSON.stringify(answer)).not.toBe('R');
    await expectItemized(sent, answer.comprobanteResponse?.CAE);
  });

  it('wsmtxca: un ajuste de IVA sobre una A', async () => {
    const invoice = (await nextItemized(1)) - 1;
    const sent = {
      ...header(2, await nextItemized(2)),
      ...subtotals,
      arrayComprobantesAsociados: {
        comprobanteAsociado: [{ codigoTipoComprobante: 1, numeroComprobante: invoice, numeroPuntoVenta: pointOfSale }],
      },
      arrayItems: {
        item: [{ ...product, descripcion: 'Ajuste de IVA', importeItem: 21, importeIVA: 21, unidadesMtx: 1 }],
      },
      condicionIVAReceptor: 1,
      importeSubtotal: 0,
      importeTotal: 21,
    };
    const answer = await open().wsmtxca.autorizarAjusteIVA({ comprobanteCAERequest: sent });

    expect(answer.resultado, JSON.stringify(answer)).not.toBe('R');
    await expectItemized(sent, answer.comprobanteResponse?.CAE);
  });

  it('wsct: una T, con el reintegro del IVA', async () => {
    const { wsct } = open();
    const id = { codigoTipoComprobante: 195, numeroPuntoVenta: pointOfSale };
    const { consultarUltimoComprobanteAutorizadoReturn: last } = await wsct.consultarUltimoComprobanteAutorizado(id);
    const sent = {
      ...id,
      ...subtotals,
      arrayFormasPago: { formaPago: [{ codigo: 68, numeroTarjeta: 123_456, tipoTarjeta: 1 }] },
      arrayItems: {
        item: [
          {
            codigo: 'H001',
            codigoAlicuotaIVA: 5,
            codigoTurismo: 1,
            descripcion: 'Alojamiento',
            importeItem: 121,
            importeIVA: 21,
            tipo: 0,
          },
        ],
      },
      codigoMoneda: 'PES',
      codigoPais: 225,
      codigoRelacionEmisorReceptor: 1,
      codigoTipoAutorizacion: 'E' as const,
      codigoTipoDocumento: 94,
      cotizacionMoneda: 1,
      domicilioReceptor: 'Calle 1',
      fechaEmision: today,
      idImpositivo: '9',
      importeGravado: 100,
      importeReintegro: -21,
      importeTotal: 100,
      numeroComprobante: (last?.numeroComprobante ?? 0) + 1,
      numeroDocumento: 'AB123456',
    };
    const { autorizarComprobanteReturn: answer } = await wsct.autorizarComprobante({ comprobanteRequest: sent });

    expect(answer?.resultado, JSON.stringify(answer)).not.toBe('R');

    const { consultarComprobanteReturn: found } = await wsct.consultarComprobanteTipoPVentaNro({
      ...id,
      numeroComprobante: sent.numeroComprobante,
    });

    expect(answer?.comprobanteResponse?.CAE).toBeGreaterThan(0);
    expect(found?.comprobante).toMatchObject({ ...sent, codigoAutorizacion: answer?.comprobanteResponse?.CAE });
  });

  it('wsbfe: una A para bono fiscal', async () => {
    const { wsbfe } = open();
    const { BFEGetLast_CMPResult: last } = await wsbfe.BFEGetLast_CMP({
      Auth: { Pto_venta: pointOfSale, Tipo_cbte: 1 },
    });
    const { BFEGetLast_IDResult: lastId } = await wsbfe.BFEGetLast_ID();
    const sent = {
      Cbte_nro: (last?.BFEResult_LastCMP?.Cbte_nro ?? 0) + 1,
      CondicionIVAReceptorId: 1,
      Id: (lastId?.BFEResultGet?.Id ?? 0) + 1,
      Imp_iibb: 0,
      Imp_internos: 0,
      Imp_moneda_ctz: 1,
      Imp_moneda_Id: 'PES',
      Imp_neto: 100,
      Imp_op_ex: 0,
      Imp_perc: 0,
      Imp_perc_mun: 0,
      Imp_tot_conc: 0,
      Imp_total: 121,
      Impto_liq: 21,
      Impto_liq_rni: 0,
      Items: {
        Item: [
          {
            Imp_bonif: 0,
            Imp_total: 121,
            Iva_id: 5,
            Pro_codigo_ncm: '84.24.81.19',
            Pro_ds: 'Pulverizador',
            Pro_precio_uni: 100,
            Pro_qty: 1,
            Pro_umed: 7,
          },
        ],
      },
      Nro_doc: RECEIVER,
      Punto_vta: pointOfSale,
      Tipo_cbte: 1,
      Tipo_doc: 80,
    };
    const { BFEAuthorizeResult: answer } = await wsbfe.BFEAuthorize({
      Cmp: { ...sent, Fecha_cbte: toArcaDate(today), Zona: 1 },
    });

    expect(answer?.BFEResultAuth?.Resultado, JSON.stringify(answer)).toBe('A');

    const { BFEGetCMPResult: found } = await wsbfe.BFEGetCMP({
      Cmp: { Cbte_nro: sent.Cbte_nro, Punto_vta: pointOfSale, Tipo_cbte: 1 },
    });

    expect(answer?.BFEResultAuth?.Cae).toMatch(/^\d{14}$/);
    expect(found?.BFEResultGet).toMatchObject({ ...sent, Cae: answer?.BFEResultAuth?.Cae });
  });

  it('veconsumerws: leer una comunicación que no existe dice cuál es el error', async () => {
    const { veconsumerws } = open();

    await expect(veconsumerws.consumirComunicacion({ idComunicacion: 999_999_999 })).rejects.toMatchObject({
      codigo: 'ERROR_SOAP',
      message: expect.stringContaining('104') as string,
    });
  });
});
