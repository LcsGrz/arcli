import type { ArcaEnvironment } from '../../arca/access/access.js';
import type { ArcaServices } from '../../arca/services/index.js';
import type { QueryOptions, WriteOptions } from '../../arca/services/operation.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { type ExtrasPdf, type ResultadoPdf, toPdfData } from '../pdf/pdf-data.js';
import { fromArcaDate } from '../validation/dates.js';

import { type OpcionesAnulacion, prepareCancellation } from './cancel.js';
import { type Comparacion, compare, type ComprobantePropio, type OpcionesComparacion } from './compare.js';
import { assertNoErrors, issue, issueBatch, lastNumber, toMotivos } from './issue.js';
import { prepare } from './mapping.js';
import type { IdentidadComprobante, Resultado, ResultadoLote, Venta } from './types.js';
import { type OpcionesRecorrido, walk } from './walk.js';

/** Lo que tiene ARCA de un comprobante. Un dato que no mandó, falta. */
export interface ComprobanteEmitido extends IdentidadComprobante {
  /** El CAE o el CAEA. */
  readonly autorizacion?: string;
  readonly documentoReceptor?: { readonly numero: string; readonly tipo: number };
  /** `AAAA-MM-DD`. */
  readonly fecha?: string;
  readonly moneda?: string;
  readonly total?: number;
  /** El del CAE o el CAEA, `AAAA-MM-DD`. */
  readonly vencimiento?: string;
}

export interface ConsultasFacturas {
  /**
   * Compara tu lista de un punto de venta y tipo con lo que tiene ARCA, hasta el último. Un pedido por comprobante. Si
   * se corta en el medio, devuelve lo que alcanzó a revisar y dice qué números faltaron.
   */
  readonly comparar: (
    serie: Omit<IdentidadComprobante, 'numero'>,
    propios: readonly ComprobantePropio[],
    opciones?: OpcionesComparacion,
  ) => Promise<Comparacion>;
  /** `undefined` si ARCA no lo tiene. Solo conoce lo emitido por web service. */
  readonly consultar: (
    comprobante: IdentidadComprobante,
    opciones?: QueryOptions,
  ) => Promise<ComprobanteEmitido | undefined>;
  /**
   * Arma la nota que anula un comprobante, entero o en parte: de crédito, o de débito si el original es una nota de
   * crédito. No la emite: se revisa y se le pasa a `emitir`. ARCA no dice si el original ya tenía una nota.
   */
  readonly prepararAnulacion: (comprobante: IdentidadComprobante, opciones?: OpcionesAnulacion) => Promise<Venta>;
  /**
   * Los datos para `@arcli/pdf` de uno ya emitido, con lo que tiene ARCA. `faltan` dice lo que ARCA no guarda, como los
   * ítems: sale un renglón por alícuota. Para uno recién emitido, `datosPdf`.
   */
  readonly prepararPdf: (
    comprobante: IdentidadComprobante,
    extras: ExtrasPdf,
    opciones?: QueryOptions,
  ) => Promise<ResultadoPdf>;
  /**
   * Los emitidos de un punto de venta y tipo, del último para atrás. ARCA no los lista: es un pedido por cada uno, y se
   * piden a medida que se recorren. Si falla uno, el error dice cuál y se puede retomar con `desdeNumero`.
   */
  readonly recorrer: (
    serie: Omit<IdentidadComprobante, 'numero'>,
    opciones?: OpcionesRecorrido,
  ) => AsyncIterableIterator<ComprobanteEmitido>;
  /** El último autorizado; 0 si no hay ninguno. */
  readonly ultimoNumero: (serie: Omit<IdentidadComprobante, 'numero'>) => Promise<number>;
}

export interface Facturas extends ConsultasFacturas {
  /**
   * Pide el número que sigue y emite. Dos a la vez del mismo punto de venta y tipo esperan su turno, dentro de este
   * programa. Un rechazo o una duda no son una excepción: se mira `estado`. Si lanza un error, no se emitió nada.
   */
  readonly emitir: (venta: Venta, opciones?: WriteOptions) => Promise<Resultado>;
  /**
   * Emite varias, con un resultado por cada una y en el mismo orden. Las revisa todas antes de mandar la primera y las
   * parte según el máximo de ARCA.
   */
  readonly emitirLote: (ventas: readonly Venta[], opciones?: WriteOptions) => Promise<readonly ResultadoLote[]>;
}

const NOT_FOUND = 602;

export function createInvoices(
  { wsfe }: Pick<ArcaServices, 'wsfe'>,
  { cuit, entorno }: { readonly cuit: string; readonly entorno: ArcaEnvironment },
): Facturas {
  const owner = `${entorno}|${cuit}`;

  /** `undefined` si ARCA no lo tiene. */
  const find = async ({ numero, puntoVenta, tipo }: IdentidadComprobante, options: QueryOptions) => {
    const { FECompConsultarResult: answer } = await wsfe.FECompConsultar(
      { FeCompConsReq: { CbteNro: numero, CbteTipo: tipo, PtoVta: puntoVenta } },
      options,
    );
    const errors = toMotivos(answer?.Errors?.Err);

    if (errors.some(({ codigo }) => codigo === NOT_FOUND)) return undefined;

    assertNoErrors(errors);

    // Sin el 602, que falte no quiere decir que no exista.
    if (!answer?.ResultGet) {
      throw new ArcaError('RESPUESTA_ILEGIBLE', 'ARCA contestó sin el comprobante ni un error.', { enviado: true });
    }

    return answer.ResultGet;
  };

  const consultar: Facturas['consultar'] = async (comprobante, opciones = {}) => {
    const { numero, puntoVenta, tipo } = comprobante;
    const found = await find(comprobante, opciones);

    if (!found) return undefined;

    const fecha = fromArcaDate(found.CbteFch);
    const vencimiento = fromArcaDate(found.FchVto);

    return {
      ...(found.CodAutorizacion ? { autorizacion: found.CodAutorizacion } : {}),
      ...(found.DocNro === undefined || found.DocTipo === undefined
        ? {}
        : { documentoReceptor: { numero: String(found.DocNro), tipo: found.DocTipo } }),
      ...(fecha === undefined ? {} : { fecha }),
      ...(found.MonId === undefined ? {} : { moneda: found.MonId }),
      numero,
      puntoVenta,
      tipo,
      ...(found.ImpTotal === undefined ? {} : { total: found.ImpTotal }),
      ...(vencimiento === undefined ? {} : { vencimiento }),
    };
  };

  const last = async ({ puntoVenta, tipo }: Omit<IdentidadComprobante, 'numero'>, options: QueryOptions = {}) =>
    lastNumber(wsfe, puntoVenta, tipo, options);
  const recorrer: Facturas['recorrer'] = (serie, opciones = {}) => walk({ consult: consultar, last }, serie, opciones);

  return {
    comparar: async (serie, propios, opciones = {}) => compare({ last, walk: recorrer }, serie, propios, opciones),
    consultar,
    emitir: async (venta, opciones = {}) => issue(wsfe, owner, prepare(venta, cuit, Date.now()), opciones),
    emitirLote: async (ventas, opciones = {}) => {
      const now = Date.now();
      const prepared = ventas.map((venta, index) => {
        try {
          return prepare(venta, cuit, now);
        } catch (error) {
          if (!(error instanceof ArcaError)) throw error;

          throw new ArcaError(error.codigo, `Comprobante ${index + 1}: ${error.message}`, {
            causa: error,
            enviado: false,
          });
        }
      });

      return issueBatch(wsfe, owner, prepared, opciones);
    },
    prepararAnulacion: async (comprobante, opciones = {}) => prepareCancellation(find, comprobante, opciones),
    prepararPdf: async (comprobante, extras, opciones = {}) => {
      const found = await find(comprobante, opciones);

      if (!found) {
        throw new ArcaError('ENTRADA_INVALIDA', 'ARCA no tiene ese comprobante.', { enviado: false });
      }

      if (found.EmisionTipo !== undefined && found.EmisionTipo !== 'CAE') {
        throw new ArcaError('ENTRADA_INVALIDA', 'Por ahora hay PDF de comprobantes con CAE, no con CAEA.', {
          enviado: false,
        });
      }

      return toPdfData(
        found,
        { ...comprobante, autorizacion: found.CodAutorizacion, cuit, vencimiento: fromArcaDate(found.FchVto) },
        extras,
      );
    },
    recorrer,
    ultimoNumero: async (serie) => last(serie),
  };
}
