import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

import { fileTickets } from '../../arca/access/ticket-store.js';
import { type ArcaServices, DEFINITIONS } from '../../arca/services/index.js';
import type { ServiceDefinition } from '../../arca/services/operation.js';
import { crearArca } from '../client.js';
import { addDays, toArcaDate, todayInArgentina } from '../validation/dates.js';

/**
 * Todas las consultas de cada servicio, contra ARCA testing: que se pueda entrar, que el pedido cumpla y que la respuesta
 * se lea. No emite nada. Las variables, en `login.arca.ts`.
 */
const { ARCA_CRT, ARCA_CUIT, ARCA_KEY, ARCA_PV, ARCA_TICKETS } = process.env;

type Service = 'wscdc' | 'wsfe' | 'wsfecred' | 'wsfex';

const cuit = Number(ARCA_CUIT);
const today = todayInArgentina(Date.now());
const yesterday = addDays(today, -1);
const RECEIVER = 30_500_010_912;
/** Lo que ARCA contesta en testing cuando no hay datos: también sirve, porque la respuesta se entendió. */
const NO_DATA: ReadonlySet<number> = new Set([
  503, // wscdc: sin resultados
  602, // wsfe: no existen datos
  1020, // wsfex: comprobante inexistente
  1102, // wsfecred: no existe la cuenta corriente
  1105, // wsfecred: no existe el comprobante
  10102, // wsfe: ese CAEA no está informado como sin movimientos
]);
const fce = { codTipoCmp: 201, CUITEmisor: cuit, nroCmp: 99_999_999, ptoVta: Number(ARCA_PV) };

/** Lo que hay que mandar en las que piden algo. */
const REQUESTS: Readonly<Record<string, unknown>> = {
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
  consultarComprobantes: { rolCUITRepresentada: 'Emisor' },
  consultarCtaCte: { idCtaCte: { idFactura: fce } },
  consultarCtasCtes: { rolCUITRepresentada: 'Emisor' },
  consultarFacturasAgtDptoCltv: { filtroFecha: { desde: addDays(today, -30), hasta: today, tipo: 'InfoAgDptoCltv' } },
  consultarHistorialEstadosComprobante: { idComprobante: fce },
  consultarHistorialEstadosCtaCte: { idCtaCte: { idFactura: fce } },
  consultarMontoObligadoRecepcion: { cuitConsultada: RECEIVER, fechaEmision: today },
  consultarObligadoRecepcion: { cuitConsultada: RECEIVER },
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
  obtenerRemitos: { idComprobante: fce },
};

/** Los códigos de error de la respuesta, estén donde estén: cada servicio los nombra distinto. */
function errorCodes(value: unknown, isError = false): readonly number[] {
  if (typeof value !== 'object' || value === null) return [];

  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    if (isError && ['Code', 'codigo', 'ErrCode'].includes(key)) return [Number(child)].filter((code) => code !== 0);

    return errorCodes(child, isError || ['arrayErrores', 'arrayErroresFormato', 'Errors', 'FEXErr'].includes(key));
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

  describe.each(['wscdc', 'wsfe', 'wsfecred', 'wsfex'] satisfies Service[])('%s', (service) => {
    const { operations }: ServiceDefinition = DEFINITIONS[service];
    const queries = Object.keys(operations).filter((name) => operations[name]?.kind === 'query');

    it.each(queries)('%s', async (operation) => {
      const call = (servicios[service] as unknown as Record<string, (request?: unknown) => Promise<object>>)[operation];
      const answer = await call?.(REQUESTS[operation]);

      if (process.env['ARCA_VER']) console.info(service, operation, JSON.stringify(answer).slice(0, 260));

      expect(Object.values(answer ?? {}).filter((value) => value !== undefined)).toHaveLength(1);
      expect(errorCodes(answer).filter((code) => !NO_DATA.has(code))).toEqual([]);
    });
  });
});
