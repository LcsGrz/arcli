import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

import { fileTickets } from '../../arca/access/ticket-store.js';
import { type ArcaServices, DEFINITIONS } from '../../arca/services/index.js';
import type { QueryOptions, ServiceDefinition } from '../../arca/services/operation.js';
import { crearArca } from '../client.js';
import { addDays, toArcaDate, todayInArgentina } from '../validation/dates.js';

/**
 * Todas las consultas de cada servicio, contra ARCA testing: que se pueda entrar, que el pedido cumpla y que la respuesta
 * se lea. No emite nada. Las variables, en `login.arca.ts`.
 */
const { ARCA_CRT, ARCA_CUIT, ARCA_KEY, ARCA_PV, ARCA_TICKETS } = process.env;

type Service = 'veconsumerws' | 'wsapoc' | 'wsbfe' | 'wscdc' | 'wsct' | 'wsfe' | 'wsfecred' | 'wsfex' | 'wsmtxca';

const cuit = Number(ARCA_CUIT);
const today = todayInArgentina(Date.now());
const yesterday = addDays(today, -1);
const RECEIVER = 30_500_010_912;
/** Lo que ARCA contesta en testing cuando no hay datos: también sirve, porque la respuesta se entendió. */
const NO_DATA: ReadonlySet<number> = new Set([
  503, // wscdc: sin resultados
  602, // wsfe: no existen datos
  1002, // wsct: ese punto de venta no tiene comprobantes
  1020, // wsfex: comprobante inexistente
  1102, // wsfecred: no existe la cuenta corriente
  1105, // wsfecred: no existe el comprobante
  1106, // wsct: testing no informa puntos de venta
  1300, // wsmtxca: ese CAEA no es nuestro
  1503, // wsmtxca: no existe el comprobante
  2002, // wsct: ese punto de venta no tiene comprobantes
  10102, // wsfe: ese CAEA no está informado como sin movimientos
]);
/** Errores que son de ARCA testing y no del pedido, vistos el 25/12/2026. */
const BROKEN: Readonly<Record<string, readonly number[]>> = {
  'wsapoc.GetAllByPublicacion': [300], // ocupado, si recién se pidió la otra lista
  'wsct.consultarMonedas': [5000], // error interno
};
const fce = { codTipoCmp: 201, CUITEmisor: cuit, nroCmp: 99_999_999, ptoVta: Number(ARCA_PV) };

const last = { codigoTipoComprobante: 1, numeroPuntoVenta: Number(ARCA_PV) };
const dayFirst = (iso: string) => iso.split('-').toReversed().join('/');

/** Lo que hay que mandar en las que piden algo. Con el servicio adelante, si dos la llaman igual y piden distinto. */
const REQUESTS: Readonly<Record<string, unknown>> = {
  BFEGetCMP: { Cmp: { Cbte_nro: 99_999_999, Punto_vta: Number(ARCA_PV), Tipo_cbte: 1 } },
  BFEGetCotizacion: { FchCotiz: toArcaDate(yesterday), MonId: 'DOL' },
  BFEGetLast_CMP: { Auth: { Pto_venta: Number(ARCA_PV), Tipo_cbte: 1 } },
  ComprobanteConstatar: {
    CmpReq: {
      CbteFch: toArcaDate(today),
      CbteModo: 'CAE',
      CbteNro: 1,
      CbteTipo: 11,
      CodAutorizacion: '75000000000000',
      CuitEmisor: cuit,
      DocNroReceptor: '0',
      DocTipoReceptor: '99',
      ImpTotal: 1,
      PtoVta: Number(ARCA_PV),
    },
  },
  consultarCAEA: { CAEA: 26_000_000_000_000 },
  consultarCAEAEntreFechas: { fechaDesde: addDays(today, -30), fechaHasta: today },
  consultarComprobante: { consultaComprobanteRequest: { ...last, numeroComprobante: 99_999_999 } },
  consultarComprobantes: { rolCUITRepresentada: 'Emisor' },
  consultarComprobanteTipoPVentaNro: { ...last, codigoTipoComprobante: 195, numeroComprobante: 1 },
  consultarComunicaciones: { filter: { fechaDesde: addDays(today, -30), fechaHasta: today } },
  consultarCondicionesIVAReceptor: { consultaCondicionesIVAReceptorRequest: { codigoTipoComprobante: 1 } },
  consultarCotizacion: { codigoMoneda: 'DOL', fechaCotizacion: yesterday },
  consultarCotizacionMoneda: { codigoMoneda: 'DOL', fechaCotizacion: yesterday },
  consultarCtaCte: { idCtaCte: { idFactura: fce } },
  consultarCtasCtes: { rolCUITRepresentada: 'Emisor' },
  consultarFacturasAgtDptoCltv: { filtroFecha: { desde: addDays(today, -30), hasta: today, tipo: 'InfoAgDptoCltv' } },
  consultarHistorialEstadosComprobante: { idComprobante: fce },
  consultarHistorialEstadosCtaCte: { idCtaCte: { idFactura: fce } },
  consultarMontoObligadoRecepcion: { cuitConsultada: RECEIVER, fechaEmision: today },
  consultarObligadoRecepcion: { cuitConsultada: RECEIVER },
  consultarPtosVtaCAEANoInformados: { CAEA: 26_000_000_000_000 },
  consultarTiposTarjeta: { formaPago: 68 },
  consultarUltimoComprobanteAutorizado: { consultaUltimoComprobanteAutorizadoRequest: last },
  FECAEAConsultar: { Orden: 1, Periodo: Number(toArcaDate(today).slice(0, 6)) },
  FECAEASinMovimientoConsultar: { CAEA: '26000000000000', PtoVta: Number(ARCA_PV) },
  FECompConsultar: { FeCompConsReq: { CbteNro: 1, CbteTipo: 11, PtoVta: Number(ARCA_PV) } },
  FECompUltimoAutorizado: { CbteTipo: 11, PtoVta: Number(ARCA_PV) },
  FEParamGetCotizacion: { MonId: 'DOL' },
  FEXCheck_Permiso: { Dst_merc: 203, ID_Permiso: '26001EC01000001A' },
  FEXGetCMP: { Cmp: { Cbte_nro: 99_999_999, Cbte_tipo: 19, Punto_vta: 4 } },
  FEXGetLast_CMP: { Auth: { Cbte_Tipo: 19, Pto_venta: 4 } },
  FEXGetPARAM_Ctz: { Mon_id: 'DOL' },
  FEXGetPARAM_MON_CON_COTIZACION: { Fecha_CTZ: toArcaDate(yesterday) },
  GetAllByPublicacion: { desde: dayFirst(yesterday), hasta: dayFirst(today) },
  GetPublicacionAPOC: { cuit: RECEIVER },
  obtenerRemitos: { idComprobante: fce },
  'wsct.consultarUltimoComprobanteAutorizado': { ...last, codigoTipoComprobante: 195 },
};

/** Dónde vienen los errores. En `wsapoc` es el resultado mismo. */
const ERRORS = /^(arrayErrores(Formato)?|(BFE|FEX)Err|Errors|Get(All\w*|PublicacionAPOC)Result)$/;

/** Los códigos de error de la respuesta, estén donde estén: cada servicio los nombra distinto. */
function errorCodes(value: unknown, isError = false): readonly number[] {
  if (typeof value !== 'object' || value === null) return [];

  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    if (isError && ['Code', 'codigo', 'ErrCode'].includes(key)) return [Number(child)].filter((code) => code !== 0);

    return errorCodes(child, isError || ERRORS.test(key));
  });
}

describe.skipIf(!ARCA_CRT || !ARCA_KEY || !ARCA_CUIT || !ARCA_PV || !ARCA_TICKETS)('las consultas de ARCA', () => {
  let servicios: ArcaServices;

  beforeAll(() => {
    ({ servicios } = crearArca({
      certificado: readFileSync(ARCA_CRT ?? '', 'utf8'),
      clave: readFileSync(ARCA_KEY ?? '', 'utf8'),
      cuit,
      entorno: 'testing',
      tickets: fileTickets({ carpeta: ARCA_TICKETS ?? '' }),
    }));
  });

  describe.each([
    'veconsumerws',
    'wsapoc',
    'wsbfe',
    'wscdc',
    'wsct',
    'wsfe',
    'wsfecred',
    'wsfex',
    'wsmtxca',
  ] satisfies Service[])('%s', (service) => {
    const { operations }: ServiceDefinition = DEFINITIONS[service];
    const queries = Object.keys(operations).filter((name) => operations[name]?.kind === 'query');

    it.each(queries)('%s', async (operation) => {
      const call = (
        servicios[service] as unknown as Record<string, (request?: unknown, options?: QueryOptions) => Promise<object>>
      )[operation];
      const answer = await call?.(REQUESTS[`${service}.${operation}`] ?? REQUESTS[operation] ?? {}, {
        plazoMs: 90_000,
      });

      if (process.env['ARCA_VER']) console.info(service, operation, JSON.stringify(answer).slice(0, 260));

      expect(Object.values(answer ?? {}).some((value) => value !== undefined)).toBe(true);
      expect(
        errorCodes(answer).filter((code) => !NO_DATA.has(code) && !BROKEN[`${service}.${operation}`]?.includes(code)),
      ).toEqual([]);
    });
  });
});
