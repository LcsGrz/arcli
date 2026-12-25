import type { ReadOnlyArcaServices } from '../../arca/services/create-services.js';
import type { QueryOptions } from '../../arca/services/operation.js';

import { type ComprobanteQr, leerQr } from './qr.js';

interface Motivo {
  /** El de ARCA. */
  readonly codigo: number;
  readonly mensaje: string;
}

export interface Constatacion {
  readonly comprobante: ComprobanteQr;
  /**
   * - `autorizado`: ARCA lo autorizó con estos datos.
   * - `no coincide`: no existe, o algún dato es otro. Los motivos dicen cuál.
   * - `sin revisar`: ARCA no aceptó la consulta. No dice nada del comprobante.
   */
  readonly estado: 'autorizado' | 'no coincide' | 'sin revisar';
  /** Con las palabras de ARCA. Un autorizado puede traer un aviso. */
  readonly motivos: readonly Motivo[];
}

/** Las observaciones sobre un dato de la consulta, sobre todo el receptor (WSCDC v0.4 §2.2.4), y no del comprobante. */
const ABOUT_THE_QUERY: ReadonlySet<number> = new Set([101, 113, 114, 115, 116, 117, 118]);

/** Le pregunta a ARCA (WSCDC) si autorizó un comprobante. Recibe sus datos o el enlace de su QR. */
export async function constatar(
  arca: Pick<ReadOnlyArcaServices, 'wscdc'>,
  comprobante: ComprobanteQr | string,
  opciones: QueryOptions = {},
): Promise<Constatacion> {
  const data = typeof comprobante === 'string' ? leerQr(comprobante) : comprobante;
  const { ComprobanteConstatarResult: answer } = await arca.wscdc.ComprobanteConstatar(
    {
      CmpReq: {
        CbteFch: data.fecha.replaceAll('-', ''),
        CbteModo: data.autorizacion.tipo,
        CbteNro: data.numero,
        CbteTipo: data.tipo,
        CodAutorizacion: data.autorizacion.codigo,
        CuitEmisor: Number(data.cuit),
        ...(data.receptor ? { DocNroReceptor: data.receptor.numero, DocTipoReceptor: String(data.receptor.tipo) } : {}),
        ImpTotal: data.total,
        PtoVta: data.puntoVenta,
      },
    },
    opciones,
  );
  const observations = answer?.Observaciones?.Obs ?? [];
  const errors = answer?.Errors?.Err ?? [];
  const aboutTheQuery = observations.some(({ Code }) => Code !== undefined && ABOUT_THE_QUERY.has(Code));
  const rejected = answer?.Resultado === 'R' && errors.length === 0 && observations.length > 0 && !aboutTheQuery;

  return {
    comprobante: data,
    estado: answer?.Resultado === 'A' ? 'autorizado' : rejected ? 'no coincide' : 'sin revisar',
    motivos: [...errors, ...observations].map(({ Code = 0, Msg = '' }) => ({ codigo: Code, mensaje: Msg })),
  };
}
