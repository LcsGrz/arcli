import type { ArcaServices } from '../../arca/services/index.js';
import type { Answer, QueryOptions, WriteOptions } from '../../arca/services/operation.js';
import type { ClsFEXGetCMPR } from '../../arca/services/wsfex/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import {
  assertNoErrors,
  type Attempt,
  beforeIssuing,
  inQueue,
  INTERNAL_ERRORS,
  markDoubt,
  toArcaError,
} from '../invoices/issue.js';
import type { IdentidadComprobante, Motivo } from '../invoices/types.js';
import { type OpcionesRecorrido, walk } from '../invoices/walk.js';
import { type DatosPdfExportacion, type TablasPdf, toExportPdfData } from '../pdf/export-pdf.js';
import type { EmisorPdf } from '../pdf/pdf-data.js';
import { fromArcaDate } from '../validation/dates.js';
import { isDate } from '../validation/shape.js';

import { type OpcionesAnulacionExportacion, prepareExportCancellation } from './cancel.js';
import { type PreparedExport, prepareExport } from './mapping.js';
import type { ExportacionEmitida, ResultadoExportacion, SolicitudExportacion, VentaExportacion } from './types.js';

type Serie = Omit<IdentidadComprobante, 'numero'>;

export interface OpcionesEmisionExportacion extends WriteOptions {
  /**
   * La de un resultado dudoso, para repetirlo con la misma venta: si aquel salió, devuelve ese comprobante; si no, lo
   * emite. Nunca salen dos. Si vuelve a fallar la conexión, queda otra vez en duda.
   */
  readonly solicitud?: SolicitudExportacion;
}

export interface ConsultasExportacion {
  /** Uno ya emitido, o `undefined` si ARCA no lo tiene. */
  readonly consultar: (
    comprobante: IdentidadComprobante,
    opciones?: QueryOptions,
  ) => Promise<ExportacionEmitida | undefined>;
  /** Si ARCA tiene ese permiso de embarque para ese país. En testing contesta que sí a cualquiera. */
  readonly existePermiso: (permiso: string, pais: number, opciones?: QueryOptions) => Promise<boolean>;
  /**
   * Consulta el original y arma la nota que lo anula, entero o por una parte. No emite nada: revisala y pasala a
   * `emitir`. ARCA guarda algunas letras con acento como `¿`: mirá los textos antes.
   */
  readonly prepararAnulacion: (
    comprobante: IdentidadComprobante,
    opciones?: OpcionesAnulacionExportacion,
  ) => Promise<VentaExportacion>;
  /**
   * Los datos para el PDF de una recién emitida, con la venta. Le pide a ARCA los nombres del país, la moneda y las
   * unidades.
   */
  readonly prepararPdf: (
    resultado: ResultadoExportacion,
    venta: VentaExportacion,
    extras: { readonly emisor: EmisorPdf },
  ) => Promise<DatosPdfExportacion>;
  /** Como `arca.facturas.recorrer`. */
  readonly recorrer: (serie: Serie, opciones?: OpcionesRecorrido) => AsyncIterableIterator<ExportacionEmitida>;
  /** El último autorizado; 0 si no hay ninguno. */
  readonly ultimoNumero: (serie: Serie) => Promise<number>;
}

export interface Exportacion extends ConsultasExportacion {
  /**
   * Pide el número y el ID que siguen, y emite. Las de un mismo CUIT esperan su turno, porque comparten el ID. Un
   * rechazo o una duda no son una excepción: se mira `estado`. Si lanza un error, no se emitió nada.
   */
  readonly emitir: (venta: VentaExportacion, opciones?: OpcionesEmisionExportacion) => Promise<ResultadoExportacion>;
}

export type Wsfex = Pick<
  ArcaServices['wsfex'],
  'FEXAuthorize' | 'FEXCheck_Permiso' | 'FEXGetCMP' | 'FEXGetLast_CMP' | 'FEXGetLast_ID'
>;
type RawError = { readonly ErrCode?: number | undefined; readonly ErrMsg?: string | undefined } | undefined;

const NOT_FOUND = 1020;
/** Los de wsfe y, además, el 1000: "Error interno de la aplicación". */
const EXPORT_INTERNAL_ERRORS: ReadonlySet<number> = new Set([...INTERNAL_ERRORS, 1000]);
/** ARCA admite un ID de hasta 15 números. */
const MAX_ID = 999_999_999_999_999;

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });
const unreadable = (mensaje: string, causa?: unknown): ArcaError =>
  new ArcaError('RESPUESTA_ILEGIBLE', mensaje, { causa, enviado: true });
/** `ErrCode: 0` con `OK` es que no hubo error. */
const toErrors = (error: RawError): readonly Motivo[] =>
  error?.ErrCode ? [{ codigo: error.ErrCode, mensaje: error.ErrMsg ?? '' }] : [];

async function lastNumber(wsfex: Wsfex, { puntoVenta, tipo }: Serie, options: QueryOptions = {}): Promise<number> {
  const { FEXGetLast_CMPResult: result } = await wsfex.FEXGetLast_CMP(
    { Auth: { Cbte_Tipo: tipo, Pto_venta: puntoVenta } },
    options,
  );

  assertNoErrors(toErrors(result?.FEXErr));

  if (result?.FEXResult_LastCMP?.Cbte_nro === undefined) throw unreadable('ARCA no dijo cuál es el último número.');

  return result.FEXResult_LastCMP.Cbte_nro;
}

async function lastId(wsfex: Wsfex): Promise<number> {
  const { FEXGetLast_IDResult: result } = await wsfex.FEXGetLast_ID();

  assertNoErrors(toErrors(result?.FEXErr));

  if (result?.FEXResultGet?.Id === undefined) throw unreadable('ARCA no dijo cuál es el último ID de solicitud.');

  return result.FEXResultGet.Id;
}

export async function findExport(
  wsfex: Wsfex,
  { numero, puntoVenta, tipo }: IdentidadComprobante,
  options: QueryOptions,
): Promise<Answer<ClsFEXGetCMPR> | undefined> {
  const { FEXGetCMPResult: result } = await wsfex.FEXGetCMP(
    { Cmp: { Cbte_nro: numero, Cbte_tipo: tipo, Punto_vta: puntoVenta } },
    options,
  );
  const errors = toErrors(result?.FEXErr);

  if (errors.some(({ codigo }) => codigo === NOT_FOUND)) return undefined;

  assertNoErrors(errors);

  // Uno que no existe viene con todo en cero.
  if (!result?.FEXResultGet?.Cbte_nro) throw unreadable('ARCA contestó sin el comprobante ni un error.');

  return result.FEXResultGet;
}

/** ARCA guarda algunas letras cambiadas por `¿`: se compara el resto. */
const onlyAscii = (text = ''): string => text.replace(/[^!->@-~]/g, '');

/**
 * Si el comprobante que ARCA tiene con ese número es el de esta venta. ARCA contesta a un ID ya usado con el CAE de la
 * otra factura, sin decir que es otra.
 */
async function isSame(wsfex: Wsfex, { comprobante, detail }: PreparedExport, solicitud: SolicitudExportacion) {
  const found = await findExport(wsfex, { ...comprobante, numero: solicitud.numero }, {}).catch((reason: unknown) => {
    // Falló la consulta, pero la emisión ya había salido.
    throw unreadable('ARCA tiene un comprobante con ese ID, y no se pudo comprobar si es este.', reason);
  });

  return (
    found !== undefined &&
    found.Id === solicitud.id &&
    found.Imp_total === detail.Imp_total &&
    found.Moneda_Id?.trim() === detail.Moneda_Id &&
    found.Fecha_cbte === detail.Fecha_cbte &&
    found.Dst_cmp === detail.Dst_cmp &&
    found.Cuit_pais_cliente === detail.Cuit_pais_cliente &&
    onlyAscii(found.Cliente) === onlyAscii(detail.Cliente)
  );
}

type Outcome =
  | { readonly error: ArcaError; readonly estado: 'dudoso' }
  | { readonly estado: 'rechazado'; readonly motivos: readonly Motivo[] }
  | {
      readonly cae: string;
      readonly estado: 'aprobado';
      readonly observaciones: readonly Motivo[];
      readonly vencimientoCae?: string;
    };

async function authorize(
  wsfex: Wsfex,
  prepared: PreparedExport,
  solicitud: SolicitudExportacion,
  options: WriteOptions,
  isFirst: boolean,
): Promise<Outcome> {
  const { comprobante, detail } = prepared;
  const { FEXAuthorizeResult: answer } = await wsfex.FEXAuthorize(
    { Cmp: { ...detail, Cbte_nro: solicitud.numero, Id: solicitud.id } },
    options,
  );
  const errors = toErrors(answer?.FEXErr);
  const result = answer?.FEXResultAuth;
  const text = result?.Motivos_Obs?.trim();
  const observations = text ? [{ codigo: 0, mensaje: text }] : [];
  const cae = /[1-9]/.test(result?.Cae ?? '') ? result?.Cae?.trim() : undefined;
  const resultado = result?.Resultado?.trim();
  const isRejection = errors.length > 0 && !errors.some(({ codigo }) => EXPORT_INTERNAL_ERRORS.has(codigo));

  if (cae === undefined && (resultado === 'R' || (!resultado && isRejection))) {
    return { estado: 'rechazado', motivos: [...errors, ...observations] };
  }

  if (cae === undefined || resultado === 'R') {
    return { error: unreadable('ARCA contestó sin decir si emitió el comprobante.'), estado: 'dudoso' };
  }

  const isRepeated = result?.Reproceso?.trim() === 'S';

  // El ID recién se pidió: si ARCA ya lo tenía, lo usó otra venta, aunque sea igual. Esta no salió.
  if (isFirst && isRepeated) {
    throw new ArcaError(
      'SOLICITUD_USADA',
      'Otro programa usó ese ID de solicitud a la vez, y esta venta no se emitió. Volvé a emitirla.',
      { enviado: false },
    );
  }

  const isOther =
    (result?.Cbte_nro ?? solicitud.numero) !== solicitud.numero ||
    (result?.Punto_vta ?? comprobante.puntoVenta) !== comprobante.puntoVenta ||
    (result?.Cbte_tipo ?? comprobante.tipo) !== comprobante.tipo;

  if (isOther || (isRepeated && !(await isSame(wsfex, prepared, solicitud)))) {
    return {
      error: new ArcaError(
        'SOLICITUD_USADA',
        'ARCA contestó con el CAE de otra venta: ese ID de solicitud ya estaba usado. Consultá el comprobante antes de seguir.',
        { enviado: true },
      ),
      estado: 'dudoso',
    };
  }

  const expiration = fromArcaDate(result?.Fch_venc_Cae);

  return {
    cae,
    estado: 'aprobado',
    observaciones: [...errors, ...observations],
    ...(expiration === undefined ? {} : { vencimientoCae: expiration }),
  };
}

function assertRequest({ fecha, id, numero }: SolicitudExportacion): void {
  if (![id, numero].every((value) => Number.isInteger(value) && value > 0 && value <= MAX_ID) || !isDate(fecha)) {
    throw invalid('`solicitud` tiene que ser la de un resultado anterior, con `id`, `numero` y `fecha`.');
  }
}

/** Con `request` repite: si aquella salió, vuelve la misma. */
export async function issueExport(
  wsfex: Wsfex,
  owner: string,
  cuit: string,
  venta: VentaExportacion,
  options: WriteOptions,
  { beforeSending, request: repeated }: Attempt<SolicitudExportacion>,
): Promise<ResultadoExportacion> {
  // El ID es del CUIT, no del punto de venta: todas van por la misma cola.
  const key = `${owner}|wsfex`;

  if (repeated) assertRequest(repeated);

  // La fecha es la de la primera vez: al día siguiente sería otra venta.
  const prepared = prepareExport(repeated ? { ...venta, fecha: repeated.fecha } : venta, cuit, Date.now());
  const { comprobante, importes } = prepared;

  return inQueue(key, async () => {
    const solicitud = repeated ?? {
      fecha: comprobante.fecha,
      id: (await beforeIssuing(lastId(wsfex))) + 1,
      numero: (await beforeIssuing(lastNumber(wsfex, comprobante))) + 1,
    };
    const base = {
      comprobante: { ...comprobante, numero: solicitud.numero },
      importes,
      numero: solicitud.numero,
      solicitud,
    };
    let outcome: Outcome;

    if (beforeSending) await beforeIssuing(beforeSending(solicitud));

    try {
      outcome = await authorize(wsfex, prepared, solicitud, options, !repeated);
    } catch (error) {
      const known = toArcaError(error, true);

      // Al repetir, que este pedido no haya salido no dice nada del primero.
      if (!known.enviado && !repeated) throw known;

      outcome = { error: known, estado: 'dudoso' };
    }

    if (outcome.estado === 'dudoso') markDoubt(key);

    return { ...base, ...outcome };
  });
}

export function createExports(
  { wsfex }: { readonly wsfex: Wsfex },
  owner: string,
  cuit: string,
  tablas: TablasPdf,
): Exportacion {
  const consultar: Exportacion['consultar'] = async (comprobante, opciones = {}) => {
    const found = await findExport(wsfex, comprobante, opciones);

    if (!found) return undefined;

    const { numero, puntoVenta, tipo } = comprobante;
    const fecha = fromArcaDate(found.Fecha_cbte);
    const vencimiento = fromArcaDate(found.Fch_venc_Cae);

    return {
      ...(found.Cae ? { autorizacion: found.Cae } : {}),
      ...(found.Cliente ? { cliente: found.Cliente } : {}),
      ...(found.Cuit_pais_cliente ? { documentoReceptor: { numero: String(found.Cuit_pais_cliente), tipo: 80 } } : {}),
      ...(fecha === undefined ? {} : { fecha }),
      ...(found.Id ? { idSolicitud: found.Id } : {}),
      ...(found.Moneda_Id ? { moneda: found.Moneda_Id } : {}),
      numero,
      ...(found.Dst_cmp ? { pais: found.Dst_cmp } : {}),
      puntoVenta,
      tipo,
      ...(found.Imp_total === undefined ? {} : { total: found.Imp_total }),
      ...(vencimiento === undefined ? {} : { vencimiento }),
    };
  };

  return {
    consultar,
    emitir: async (venta, { solicitud, ...options } = {}) =>
      issueExport(wsfex, owner, cuit, venta, options, { request: solicitud }),
    existePermiso: async (permiso, pais, opciones = {}) => {
      const { FEXCheck_PermisoResult: result } = await wsfex.FEXCheck_Permiso(
        { Dst_merc: pais, ID_Permiso: permiso },
        opciones,
      );
      const status = result?.FEXResultGet?.Status?.trim().toUpperCase();

      assertNoErrors(toErrors(result?.FEXErr));

      if (status !== 'OK' && status !== 'NO') throw unreadable('ARCA no dijo si el permiso existe.');

      return status === 'OK';
    },
    prepararAnulacion: async (comprobante, opciones = {}) =>
      prepareExportCancellation(async (id, options) => findExport(wsfex, id, options), comprobante, opciones),
    prepararPdf: async (resultado, venta, { emisor }) => toExportPdfData(resultado, venta, emisor, tablas),
    recorrer: (serie, opciones = {}) =>
      walk(
        { consult: consultar, last: async (series, options) => lastNumber(wsfex, series, options) },
        serie,
        opciones,
      ),
    ultimoNumero: async (serie) => lastNumber(wsfex, serie),
  };
}
