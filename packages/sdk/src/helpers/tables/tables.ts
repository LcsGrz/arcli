import type { ReadOnlyArcaServices } from '../../arca/services/create-services.js';
import type { QueryOptions } from '../../arca/services/operation.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { assertNoErrors, toMotivos } from '../invoices/issue.js';
import { addDays, fromArcaDate, toArcaDate, todayInArgentina } from '../validation/dates.js';
import { isDate } from '../validation/shape.js';

/** Una fila de una tabla de ARCA, con la misma forma venga del servicio que venga. */
export interface Valor {
  /** En las condiciones de IVA, las clases de comprobante en las que vale: `A/M/C`. */
  readonly clases?: string;
  /** Siempre texto: hay códigos con ceros adelante, como la moneda `060`. */
  readonly codigo: string;
  readonly descripcion: string;
  /** `AAAA-MM-DD`. */
  readonly desde?: string;
  /** El último día en que vale, `AAAA-MM-DD`. */
  readonly hasta?: string;
  /** ARCA también manda los que ya dio de baja. */
  readonly vigente: boolean;
}

export interface PuntoDeVenta {
  /** Desde cuándo está de baja, `AAAA-MM-DD`. */
  readonly baja?: string;
  readonly bloqueado: boolean;
  /** Cómo emite, con las palabras de ARCA. Falta en los de exportación. */
  readonly emision?: string;
  readonly numero: number;
}

export interface Tabla<Fila> {
  /** Si está, no se pudo actualizar: las filas son las que había en `leida`. */
  readonly error?: ArcaError;
  readonly filas: readonly Fila[];
  /** Cuándo las mandó ARCA. */
  readonly leida: Date;
}

export interface OpcionesTabla extends QueryOptions {
  /** Pedirla de nuevo aunque esté guardada: por ejemplo, después de dar de alta un punto de venta. */
  readonly actualizar?: boolean;
}

export interface Cotizacion {
  /** De qué día es, `AAAA-MM-DD`. */
  readonly fecha?: string;
  readonly moneda: string;
  /** Cuántos pesos vale una unidad. */
  readonly valor: number;
}

export interface OpcionesCotizacion extends QueryOptions {
  /** La del comprobante, `AAAA-MM-DD`. Si falta, hoy. */
  readonly fecha?: string;
}

type LeerTabla<Fila = Valor> = (opciones?: OpcionesTabla) => Promise<Tabla<Fila>>;

/**
 * Las tablas de ARCA. Se guardan una hora en memoria. Si ARCA falla y hay una guardada, vuelve esa con el `error`.
 */
export interface Tablas {
  readonly actividades: LeerTabla;
  readonly alicuotasIva: LeerTabla;
  readonly comprobantes: LeerTabla;
  readonly conceptos: LeerTabla;
  readonly condicionesIva: LeerTabla;
  /** Las de WSCDC, para constatar. */
  readonly constatacion: Readonly<Record<'comprobantes' | 'documentos' | 'modalidades', LeerTabla>>;
  /**
   * La oficial que ARCA pide si se cobra en esa moneda (error 10038): para un comprobante con fecha pasada, la del día
   * hábil anterior a esa fecha; si no, la vigente. `moneda` es el código de ARCA, como `DOL`. No se guarda.
   */
  readonly cotizacion: (moneda: string, opciones?: OpcionesCotizacion) => Promise<Cotizacion>;
  readonly documentos: LeerTabla;
  /** Las de WSFEX, que tiene las suyas: no todas coinciden con las de las facturas A, B y C. */
  readonly exportacion: Readonly<
    Record<
      | 'actividades'
      | 'comprobantes'
      | 'cuitsPaises'
      | 'idiomas'
      | 'incoterms'
      | 'monedas'
      | 'opcionales'
      | 'paises'
      | 'tipos'
      | 'unidades',
      LeerTabla
    >
  > & { readonly puntosDeVenta: LeerTabla<PuntoDeVenta> };
  readonly monedas: LeerTabla;
  readonly opcionales: LeerTabla;
  readonly paises: LeerTabla;
  readonly puntosDeVenta: LeerTabla<PuntoDeVenta>;
  readonly tributos: LeerTabla;
}

const KEEP_MS = 3_600_000;
/** "Sin Resultados": no hay filas, o ese día no se publicó la cotización. */
const NO_RESULTS = 602;
/** Alcanza para un fin de semana largo. */
const LOOKBACK_DAYS = 7;

type Rows<Row> = readonly Row[] | undefined;

interface WsfeAnswer<Result> {
  readonly Errors?: { readonly Err: Parameters<typeof toMotivos>[0] } | undefined;
  readonly ResultGet?: Result | undefined;
}

interface WsfexAnswer<Result> {
  readonly FEXErr?: { readonly ErrCode?: number | undefined; readonly ErrMsg?: string | undefined } | undefined;
  readonly FEXResultGet?: Result | undefined;
}

/** `undefined` si ARCA dice que no hay resultados. */
function readAnswer<Result>(answer: WsfeAnswer<Result> | undefined): Result | undefined {
  const errors = toMotivos(answer?.Errors?.Err);

  if (errors.length > 0 && errors.every(({ codigo }) => codigo === NO_RESULTS)) return undefined;

  assertNoErrors(errors);

  if (!answer?.ResultGet) {
    throw new ArcaError('RESPUESTA_ILEGIBLE', 'ARCA contestó sin la tabla ni un error.', { enviado: true });
  }

  return answer.ResultGet;
}

/** WSFEX manda siempre un error, con el código 0 si salió bien. */
const readExportAnswer = <Result>(answer: WsfexAnswer<Result> | undefined): Result | undefined =>
  readAnswer({
    ...(answer?.FEXErr?.ErrCode
      ? { Errors: { Err: [{ Code: answer.FEXErr.ErrCode, Msg: answer.FEXErr.ErrMsg }] } }
      : {}),
    ResultGet: answer?.FEXResultGet,
  });

interface RawValue {
  readonly classes?: string | undefined;
  readonly code: number | string | undefined;
  readonly from?: string | undefined;
  readonly name: string | undefined;
  readonly to?: string | undefined;
}

function toValues(rows: readonly RawValue[]): readonly Valor[] {
  const today = todayInArgentina(Date.now());

  return rows.flatMap(({ classes, code, from, name = '', to }) => {
    const codigo = String(code ?? '').trim();
    const desde = fromArcaDate(from);
    const hasta = fromArcaDate(to);

    return codigo === ''
      ? []
      : [
          {
            ...(classes ? { clases: classes } : {}),
            codigo,
            descripcion: name.trim(),
            ...(desde === undefined ? {} : { desde }),
            ...(hasta === undefined ? {} : { hasta }),
            vigente: hasta === undefined || hasta >= today,
          },
        ];
  });
}

/** WSFE y WSCDC nombran igual sus campos. */
const fromIdDesc = (
  rows: Rows<{
    readonly Desc?: string | undefined;
    readonly FchDesde?: string | undefined;
    readonly FchHasta?: string | undefined;
    readonly Id?: number | string | undefined;
  }> = [],
): readonly Valor[] =>
  toValues(rows.map(({ Desc, FchDesde, FchHasta, Id }) => ({ code: Id, from: FchDesde, name: Desc, to: FchHasta })));

function toPointOfSale(
  numero: number | undefined,
  blocked: string | undefined,
  closedOn: string | undefined,
  emision?: string,
): readonly PuntoDeVenta[] {
  const baja = fromArcaDate(closedOn);

  return numero === undefined
    ? []
    : [
        {
          ...(baja === undefined ? {} : { baja }),
          bloqueado: blocked?.trim().toUpperCase() === 'S',
          ...(emision ? { emision } : {}),
          numero,
        },
      ];
}

/** Guarda la última respuesta buena de una tabla. */
function remember<Fila>(query: (opciones: QueryOptions) => Promise<readonly Fila[]>): LeerTabla<Fila> {
  let saved: Tabla<Fila> | undefined;
  let pending: Promise<Tabla<Fila>> | undefined;

  const fetchTable = async (opciones: QueryOptions): Promise<Tabla<Fila>> => {
    try {
      saved = { filas: await query(opciones), leida: new Date() };

      return saved;
    } catch (error) {
      if (saved && error instanceof ArcaError && error.codigo !== 'CONSULTA_CANCELADA') {
        return { ...saved, error };
      }

      throw error;
    }
  };

  return async ({ actualizar = false, ...opciones } = {}) => {
    if (saved && !actualizar && Date.now() - saved.leida.getTime() < KEEP_MS) return saved;

    // Con un plazo o una señal propios no se comparte: cancelar uno cortaría al otro.
    if (opciones.plazoMs !== undefined || opciones.senal) return fetchTable(opciones);

    pending ??= fetchTable({}).finally(() => {
      pending = undefined;
    });

    return pending;
  };
}

export function createTables({ wscdc, wsfe, wsfex }: Pick<ReadOnlyArcaServices, 'wscdc' | 'wsfe' | 'wsfex'>): Tablas {
  /** `undefined` si ese día no se publicó. */
  const quote = async (moneda: string, date: string | undefined, options: QueryOptions) => {
    const { FEParamGetCotizacionResult: answer } = await wsfe.FEParamGetCotizacion(
      { ...(date === undefined ? {} : { FchCotiz: toArcaDate(date) }), MonId: moneda },
      options,
    );
    const result = readAnswer(answer);

    if (!result) return undefined;

    const { FchCotiz, MonCotiz } = result;

    if (MonCotiz === undefined || MonCotiz <= 0) {
      throw new ArcaError('RESPUESTA_ILEGIBLE', 'ARCA contestó sin la cotización ni un error.', { enviado: true });
    }

    const fecha = fromArcaDate(FchCotiz) ?? date;

    return { ...(fecha === undefined ? {} : { fecha }), moneda, valor: MonCotiz };
  };

  return {
    actividades: remember(async (options) => {
      const answer = await wsfe.FEParamGetActividades({}, options);

      return fromIdDesc(readAnswer(answer.FEParamGetActividadesResult)?.ActividadesTipo);
    }),
    alicuotasIva: remember(async (options) => {
      const answer = await wsfe.FEParamGetTiposIva({}, options);

      return fromIdDesc(readAnswer(answer.FEParamGetTiposIvaResult)?.IvaTipo);
    }),
    comprobantes: remember(async (options) => {
      const answer = await wsfe.FEParamGetTiposCbte({}, options);

      return fromIdDesc(readAnswer(answer.FEParamGetTiposCbteResult)?.CbteTipo);
    }),
    conceptos: remember(async (options) => {
      const answer = await wsfe.FEParamGetTiposConcepto({}, options);

      return fromIdDesc(readAnswer(answer.FEParamGetTiposConceptoResult)?.ConceptoTipo);
    }),
    condicionesIva: remember(async (options) => {
      const answer = await wsfe.FEParamGetCondicionIvaReceptor({}, options);
      const rows = readAnswer(answer.FEParamGetCondicionIvaReceptorResult)?.CondicionIvaReceptor ?? [];

      return toValues(rows.map(({ Cmp_Clase, Desc, Id }) => ({ classes: Cmp_Clase, code: Id, name: Desc })));
    }),
    constatacion: {
      comprobantes: remember(async (options) => {
        const answer = await wscdc.ComprobantesTipoConsultar({}, options);

        return fromIdDesc(readAnswer(answer.ComprobantesTipoConsultarResult)?.CbteTipo);
      }),
      documentos: remember(async (options) => {
        const answer = await wscdc.DocumentosTipoConsultar({}, options);

        return fromIdDesc(readAnswer(answer.DocumentosTipoConsultarResult)?.DocTipo);
      }),
      modalidades: remember(async (options) => {
        const answer = await wscdc.ComprobantesModalidadConsultar({}, options);
        const rows = readAnswer(answer.ComprobantesModalidadConsultarResult)?.FacModTipo ?? [];

        return fromIdDesc(rows.map(({ Cod, ...row }) => ({ ...row, Id: Cod })));
      }),
    },
    cotizacion: async (moneda, { fecha, ...options } = {}) => {
      if (fecha !== undefined && !isDate(fecha)) {
        throw new ArcaError('ENTRADA_INVALIDA', 'La fecha tiene que ser AAAA-MM-DD, de un día que exista.', {
          enviado: false,
        });
      }

      const isPast = fecha !== undefined && fecha < todayInArgentina(Date.now());

      for (let back = 1; back <= (isPast ? LOOKBACK_DAYS : 1); back += 1) {
        const quotation = await quote(moneda, isPast ? addDays(fecha, -back) : undefined, options);

        if (quotation) return quotation;
      }

      throw new ArcaError('ERROR_ARCA', `ARCA no tiene la cotización de ${moneda} para esa fecha.`, { enviado: true });
    },
    documentos: remember(async (options) => {
      const answer = await wsfe.FEParamGetTiposDoc({}, options);

      return fromIdDesc(readAnswer(answer.FEParamGetTiposDocResult)?.DocTipo);
    }),
    exportacion: {
      actividades: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_Actividades({}, options);

        return fromIdDesc(readExportAnswer(answer.FEXGetPARAM_ActividadesResult)?.ClsFEXResponse_ActividadTipo);
      }),
      comprobantes: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_Cbte_Tipo({}, options);
        const rows = readExportAnswer(answer.FEXGetPARAM_Cbte_TipoResult)?.ClsFEXResponse_Cbte_Tipo ?? [];

        return toValues(
          rows.map((row) => ({
            code: row.Cbte_Id,
            from: row.Cbte_vig_desde,
            name: row.Cbte_Ds,
            to: row.Cbte_vig_hasta,
          })),
        );
      }),
      cuitsPaises: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_DST_CUIT({}, options);
        const rows = readExportAnswer(answer.FEXGetPARAM_DST_CUITResult)?.ClsFEXResponse_DST_cuit ?? [];

        return toValues(rows.map((row) => ({ code: row.DST_CUIT, name: row.DST_Ds })));
      }),
      idiomas: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_Idiomas({}, options);
        const rows = readExportAnswer(answer.FEXGetPARAM_IdiomasResult)?.ClsFEXResponse_Idi ?? [];

        return toValues(
          rows.map((row) => ({ code: row.Idi_Id, from: row.Idi_vig_desde, name: row.Idi_Ds, to: row.Idi_vig_hasta })),
        );
      }),
      incoterms: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_Incoterms({}, options);
        const rows = readExportAnswer(answer.FEXGetPARAM_IncotermsResult)?.ClsFEXResponse_Inc ?? [];

        return toValues(
          rows.map((row) => ({ code: row.Inc_Id, from: row.Inc_vig_desde, name: row.Inc_Ds, to: row.Inc_vig_hasta })),
        );
      }),
      monedas: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_MON({}, options);
        const rows = readExportAnswer(answer.FEXGetPARAM_MONResult)?.ClsFEXResponse_Mon ?? [];

        return toValues(
          rows.map((row) => ({ code: row.Mon_Id, from: row.Mon_vig_desde, name: row.Mon_Ds, to: row.Mon_vig_hasta })),
        );
      }),
      opcionales: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_Opcionales({}, options);
        const rows = readExportAnswer(answer.FEXGetPARAM_OpcionalesResult)?.ClsFEXResponse_Opc ?? [];

        return toValues(
          rows.map((row) => ({ code: row.Opc_Id, from: row.Opc_vig_desde, name: row.Opc_Ds, to: row.Opc_vig_hasta })),
        );
      }),
      paises: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_DST_pais({}, options);
        const rows = readExportAnswer(answer.FEXGetPARAM_DST_paisResult)?.ClsFEXResponse_DST_pais ?? [];

        return toValues(rows.map((row) => ({ code: row.DST_Codigo, name: row.DST_Ds })));
      }),
      puntosDeVenta: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_PtoVenta({}, options);
        const rows = readExportAnswer(answer.FEXGetPARAM_PtoVentaResult)?.ClsFEXResponse_PtoVenta ?? [];

        return rows.flatMap((row) => toPointOfSale(row.Pve_Nro, row.Pve_Bloqueado, row.Pve_FchBaja));
      }),
      tipos: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_Tipo_Expo({}, options);
        const rows = readExportAnswer(answer.FEXGetPARAM_Tipo_ExpoResult)?.ClsFEXResponse_Tex ?? [];

        return toValues(
          rows.map((row) => ({ code: row.Tex_Id, from: row.Tex_vig_desde, name: row.Tex_Ds, to: row.Tex_vig_hasta })),
        );
      }),
      unidades: remember(async (options) => {
        const answer = await wsfex.FEXGetPARAM_UMed({}, options);
        const rows = readExportAnswer(answer.FEXGetPARAM_UMedResult)?.ClsFEXResponse_UMed ?? [];

        return toValues(
          rows.map((row) => ({
            code: row.Umed_Id,
            from: row.Umed_vig_desde,
            name: row.Umed_Ds,
            to: row.Umed_vig_hasta,
          })),
        );
      }),
    },
    monedas: remember(async (options) => {
      const answer = await wsfe.FEParamGetTiposMonedas({}, options);

      return fromIdDesc(readAnswer(answer.FEParamGetTiposMonedasResult)?.Moneda);
    }),
    opcionales: remember(async (options) => {
      const answer = await wsfe.FEParamGetTiposOpcional({}, options);

      return fromIdDesc(readAnswer(answer.FEParamGetTiposOpcionalResult)?.OpcionalTipo);
    }),
    paises: remember(async (options) => {
      const answer = await wsfe.FEParamGetTiposPaises({}, options);

      return fromIdDesc(readAnswer(answer.FEParamGetTiposPaisesResult)?.PaisTipo);
    }),
    puntosDeVenta: remember(async (options) => {
      const answer = await wsfe.FEParamGetPtosVenta({}, options);
      const rows = readAnswer(answer.FEParamGetPtosVentaResult)?.PtoVenta ?? [];

      return rows.flatMap((row) => toPointOfSale(row.Nro, row.Bloqueado, row.FchBaja, row.EmisionTipo));
    }),
    tributos: remember(async (options) => {
      const answer = await wsfe.FEParamGetTiposTributos({}, options);

      return fromIdDesc(readAnswer(answer.FEParamGetTiposTributosResult)?.TributoTipo);
    }),
  };
}
