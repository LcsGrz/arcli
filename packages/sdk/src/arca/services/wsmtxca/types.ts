// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ActividadType {
  readonly codigo: number;
}

export interface ActividadVigenteType {
  readonly codigo: number;
  readonly orden: number;
  readonly descripcion: string;
}

export interface ArrayActividadesType {
  readonly actividad: readonly ActividadType[];
}

export interface ArrayActividadesVigentesType {
  readonly actividad: readonly ActividadVigenteType[];
}

export interface ArrayCAEAResponseType {
  readonly CAEAResponse?: readonly CAEAResponseType[];
}

export interface ArrayCodigosDescripcionesStringType {
  readonly codigoDescripcion: readonly CodigoDescripcionStringType[];
}

export interface ArrayCodigosDescripcionesType {
  readonly codigoDescripcion: readonly CodigoDescripcionType[];
}

export interface ArrayCompradoresType {
  readonly comprador: readonly CompradorType[];
}

export interface ArrayComprobantesAsociadosType {
  readonly comprobanteAsociado: readonly ComprobanteAsociadoType[];
}

export interface ArrayDatosAdicionalesType {
  readonly datoAdicional: readonly DatoAdicionalType[];
}

export interface ArrayItemsType {
  readonly item: readonly ItemType[];
}

export interface ArrayOtrosTributosType {
  readonly otroTributo: readonly OtroTributoType[];
}

export interface ArrayPuntosVentaType {
  readonly puntoVenta?: readonly PuntoVentaType[];
}

export interface ArraySubtotalesIVAType {
  readonly subtotalIVA: readonly SubtotalIVAType[];
}

export interface AuthRequestType {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface AutorizarAjusteIVARequestType {
  readonly authRequest: AuthRequestType;
  readonly comprobanteCAERequest: ComprobanteType;
}

export interface AutorizarAjusteIVAResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly comprobanteResponse?: ComprobanteCAEResponseType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface AutorizarComprobanteRequestType {
  readonly authRequest: AuthRequestType;
  readonly comprobanteCAERequest: ComprobanteType;
}

export interface AutorizarComprobanteResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly comprobanteResponse?: ComprobanteCAEResponseType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface CAEAResponseType {
  readonly fechaProceso: string;
  readonly CAEA: number;
  readonly periodo: number;
  readonly orden: number;
  readonly fechaDesde: string;
  readonly fechaHasta: string;
  readonly fechaTopeInforme: string;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
}

export interface CodigoDescripcionStringType {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface CodigoDescripcionType {
  readonly codigo: number;
  readonly descripcion: string;
}

export interface CompradorType {
  readonly codigoTipoDocumento: number;
  readonly numeroDocumento: number;
  readonly porcentaje: number;
}

export interface ComprobanteAsociadoType {
  readonly codigoTipoComprobante: number;
  readonly numeroPuntoVenta: number;
  readonly numeroComprobante: number;
  readonly cuit?: number;
  readonly fechaEmision?: string;
}

export interface ComprobanteCAEAResponseType {
  readonly CAEA: number;
  readonly codigoTipoComprobante: number;
  readonly numeroPuntoVenta: number;
  readonly numeroComprobante: number;
}

export interface ComprobanteCAEResponseType {
  readonly cuit: number;
  readonly codigoTipoComprobante: number;
  readonly numeroPuntoVenta: number;
  readonly numeroComprobante: number;
  readonly fechaEmision: string;
  readonly CAE: number;
  readonly fechaVencimientoCAE: string;
}

export interface ComprobanteType {
  readonly codigoTipoComprobante: number;
  readonly numeroPuntoVenta: number;
  readonly numeroComprobante: number;
  readonly fechaEmision?: string;
  readonly codigoTipoAutorizacion?: 'A' | 'E';
  readonly codigoAutorizacion?: number;
  readonly fechaVencimiento?: string;
  readonly codigoTipoDocumento?: number;
  readonly numeroDocumento?: number;
  readonly condicionIVAReceptor?: number;
  readonly importeGravado?: number;
  readonly importeNoGravado?: number;
  readonly importeExento?: number;
  readonly importeSubtotal: number;
  readonly importeOtrosTributos?: number;
  readonly importeTotal: number;
  readonly codigoMoneda: string;
  readonly cotizacionMoneda?: number;
  readonly cancelaEnMismaMonedaExtranjera?: 'S' | 'N';
  readonly observaciones?: string;
  readonly codigoConcepto: number;
  readonly fechaServicioDesde?: string;
  readonly fechaServicioHasta?: string;
  readonly fechaVencimientoPago?: string;
  readonly fechaHoraGen?: string;
  readonly arrayComprobantesAsociados?: ArrayComprobantesAsociadosType;
  readonly periodoComprobantesAsociados?: PeriodoComprobantesAsociadosType;
  readonly arrayOtrosTributos?: ArrayOtrosTributosType;
  readonly arrayItems: ArrayItemsType;
  readonly arraySubtotalesIVA?: ArraySubtotalesIVAType;
  readonly arrayDatosAdicionales?: ArrayDatosAdicionalesType;
  readonly arrayCompradores?: ArrayCompradoresType;
  readonly arrayActividades?: ArrayActividadesType;
}

export interface ConsultaComprobanteRequestType {
  readonly codigoTipoComprobante: number;
  readonly numeroPuntoVenta: number;
  readonly numeroComprobante: number;
}

export interface ConsultaCondicionesIVARequestType {
  readonly codigoTipoComprobante: number;
}

export interface ConsultaUltimoComprobanteAutorizadoRequestType {
  readonly codigoTipoComprobante: number;
  readonly numeroPuntoVenta: number;
}

export interface ConsultarActividadesVigentesRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarActividadesVigentesResponseType {
  readonly arrayActividades?: ArrayActividadesVigentesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarAlicuotasIVARequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarAlicuotasIVAResponseType {
  readonly arrayAlicuotasIVA: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarCAEAEntreFechasRequestType {
  readonly authRequest: AuthRequestType;
  readonly fechaDesde: string;
  readonly fechaHasta: string;
}

export interface ConsultarCAEAEntreFechasResponseType {
  readonly arrayCAEAResponse?: ArrayCAEAResponseType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarCAEARequestType {
  readonly authRequest: AuthRequestType;
  readonly CAEA: number;
}

export interface ConsultarCAEAResponseType {
  readonly CAEAResponse?: CAEAResponseType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarComprobanteRequestType {
  readonly authRequest: AuthRequestType;
  readonly consultaComprobanteRequest: ConsultaComprobanteRequestType;
}

export interface ConsultarComprobanteResponseType {
  readonly comprobante?: ComprobanteType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarCondicionesIVAReceptorRequestType {
  readonly authRequest: AuthRequestType;
  readonly consultaCondicionesIVAReceptorRequest: ConsultaCondicionesIVARequestType;
}

export interface ConsultarCondicionesIVAReceptorResponseType {
  readonly arrayCondicionesIVAReceptor?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarCondicionesIVARequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarCondicionesIVAResponseType {
  readonly arrayCondicionesIVA: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarCotizacionMonedaRequestType {
  readonly authRequest: AuthRequestType;
  readonly codigoMoneda: string;
  readonly fechaCotizacion: string;
}

export interface ConsultarCotizacionMonedaResponseType {
  readonly cotizacionMoneda?: number;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarMonedasRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarMonedasResponseType {
  readonly arrayMonedas: ArrayCodigosDescripcionesStringType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarPtosVtaCAEANoInformadosRequestType {
  readonly authRequest: AuthRequestType;
  readonly CAEA: number;
}

export interface ConsultarPtosVtaCAEANoInformadosResponseType {
  readonly arrayPuntosVenta?: ArrayPuntosVentaType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarPuntosVentaCAEARequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarPuntosVentaCAERequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarPuntosVentaRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarPuntosVentaResponseType {
  readonly arrayPuntosVenta: ArrayPuntosVentaType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarTiposComprobanteRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposComprobanteResponseType {
  readonly arrayTiposComprobante: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarTiposDatosAdicionalesRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposDatosAdicionalesResponseType {
  readonly arrayTiposDatosAdicionales: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarTiposDocumentoRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposDocumentoResponseType {
  readonly arrayTiposDocumento: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarTiposTributoRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposTributoResponseType {
  readonly arrayTiposTributo: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarUltimoComprobanteAutorizadoRequestType {
  readonly authRequest: AuthRequestType;
  readonly consultaUltimoComprobanteAutorizadoRequest: ConsultaUltimoComprobanteAutorizadoRequestType;
}

export interface ConsultarUltimoComprobanteAutorizadoResponseType {
  readonly numeroComprobante?: number;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ConsultarUnidadesMedidaRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarUnidadesMedidaResponseType {
  readonly arrayUnidadesMedida: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface DatoAdicionalType {
  readonly t: number;
  readonly c1?: string;
  readonly c2?: string;
  readonly c3?: string;
  readonly c4?: string;
  readonly c5?: string;
  readonly c6?: string;
}

export interface DummyResponseType {
  readonly appserver: string;
  readonly authserver: string;
  readonly dbserver: string;
}

export interface InformarAjusteIVACAEARequestType {
  readonly authRequest: AuthRequestType;
  readonly comprobanteCAEARequest: ComprobanteType;
}

export interface InformarAjusteIVACAEAResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly fechaProceso: string;
  readonly comprobanteCAEAResponse?: ComprobanteCAEAResponseType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface InformarCAEANoUtilizadoPtoVtaRequestType {
  readonly authRequest: AuthRequestType;
  readonly CAEA: number;
  readonly numeroPuntoVenta: number;
}

export interface InformarCAEANoUtilizadoPtoVtaResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly fechaProceso: string;
  readonly CAEA: number;
  readonly numeroPuntoVenta: number;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface InformarCAEANoUtilizadoRequestType {
  readonly authRequest: AuthRequestType;
  readonly CAEA: number;
}

export interface InformarCAEANoUtilizadoResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly fechaProceso: string;
  readonly CAEA: number;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface InformarComprobanteCAEARequestType {
  readonly authRequest: AuthRequestType;
  readonly comprobanteCAEARequest: ComprobanteType;
}

export interface InformarComprobanteCAEAResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly fechaProceso: string;
  readonly comprobanteCAEAResponse?: ComprobanteCAEAResponseType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface ItemType {
  readonly unidadesMtx?: number;
  readonly codigoMtx?: string;
  readonly codigo?: string;
  readonly descripcion: string;
  readonly cantidad?: number;
  readonly codigoUnidadMedida: number;
  readonly precioUnitario?: number;
  readonly importeBonificacion?: number;
  readonly codigoCondicionIVA: number;
  readonly importeIVA?: number;
  readonly importeItem: number;
}

export interface OtroTributoType {
  readonly codigo: number;
  readonly descripcion?: string;
  readonly baseImponible: number;
  readonly importe: number;
}

export interface PeriodoComprobantesAsociadosType {
  readonly fechaDesde: string;
  readonly fechaHasta: string;
}

export interface PuntoVentaType {
  readonly numeroPuntoVenta: number;
  readonly bloqueado: 'S' | 'N';
  readonly fechaBaja?: string;
}

export interface SolicitarCAEARequestType {
  readonly authRequest: AuthRequestType;
  readonly solicitudCAEA: SolicitudCAEAType;
}

export interface SolicitarCAEAResponseType {
  readonly CAEAResponse?: CAEAResponseType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly evento?: CodigoDescripcionType;
}

export interface SolicitudCAEAType {
  readonly periodo: number;
  readonly orden: number;
}

export interface SubtotalIVAType {
  readonly codigo: number;
  readonly importe: number;
}

/** Factura electrónica con detalle de ítems. */
export interface Service_wsmtxca {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponseType>;
  readonly autorizarComprobante: Write<
    Omit<AutorizarComprobanteRequestType, 'authRequest'>,
    AutorizarComprobanteResponseType
  >;
  readonly solicitarCAEA: Write<Omit<SolicitarCAEARequestType, 'authRequest'>, SolicitarCAEAResponseType>;
  readonly informarComprobanteCAEA: Write<
    Omit<InformarComprobanteCAEARequestType, 'authRequest'>,
    InformarComprobanteCAEAResponseType
  >;
  readonly consultarUltimoComprobanteAutorizado: Query<
    Omit<ConsultarUltimoComprobanteAutorizadoRequestType, 'authRequest'>,
    ConsultarUltimoComprobanteAutorizadoResponseType
  >;
  readonly consultarComprobante: Query<
    Omit<ConsultarComprobanteRequestType, 'authRequest'>,
    ConsultarComprobanteResponseType
  >;
  readonly consultarTiposComprobante: Query<Readonly<Record<string, never>>, ConsultarTiposComprobanteResponseType>;
  readonly consultarTiposDocumento: Query<Readonly<Record<string, never>>, ConsultarTiposDocumentoResponseType>;
  readonly consultarAlicuotasIVA: Query<Readonly<Record<string, never>>, ConsultarAlicuotasIVAResponseType>;
  readonly consultarCondicionesIVA: Query<Readonly<Record<string, never>>, ConsultarCondicionesIVAResponseType>;
  readonly consultarMonedas: Query<Readonly<Record<string, never>>, ConsultarMonedasResponseType>;
  readonly consultarCotizacionMoneda: Query<
    Omit<ConsultarCotizacionMonedaRequestType, 'authRequest'>,
    ConsultarCotizacionMonedaResponseType
  >;
  readonly consultarUnidadesMedida: Query<Readonly<Record<string, never>>, ConsultarUnidadesMedidaResponseType>;
  readonly consultarTiposTributo: Query<Readonly<Record<string, never>>, ConsultarTiposTributoResponseType>;
  readonly consultarPuntosVenta: Query<Readonly<Record<string, never>>, ConsultarPuntosVentaResponseType>;
  readonly consultarPuntosVentaCAE: Query<Readonly<Record<string, never>>, ConsultarPuntosVentaResponseType>;
  readonly consultarPuntosVentaCAEA: Query<Readonly<Record<string, never>>, ConsultarPuntosVentaResponseType>;
  readonly informarCAEANoUtilizado: Write<
    Omit<InformarCAEANoUtilizadoRequestType, 'authRequest'>,
    InformarCAEANoUtilizadoResponseType
  >;
  readonly informarCAEANoUtilizadoPtoVta: Write<
    Omit<InformarCAEANoUtilizadoPtoVtaRequestType, 'authRequest'>,
    InformarCAEANoUtilizadoPtoVtaResponseType
  >;
  readonly consultarPtosVtaCAEANoInformados: Query<
    Omit<ConsultarPtosVtaCAEANoInformadosRequestType, 'authRequest'>,
    ConsultarPtosVtaCAEANoInformadosResponseType
  >;
  readonly consultarCAEA: Query<Omit<ConsultarCAEARequestType, 'authRequest'>, ConsultarCAEAResponseType>;
  readonly consultarCAEAEntreFechas: Query<
    Omit<ConsultarCAEAEntreFechasRequestType, 'authRequest'>,
    ConsultarCAEAEntreFechasResponseType
  >;
  readonly autorizarAjusteIVA: Write<
    Omit<AutorizarAjusteIVARequestType, 'authRequest'>,
    AutorizarAjusteIVAResponseType
  >;
  readonly informarAjusteIVACAEA: Write<
    Omit<InformarAjusteIVACAEARequestType, 'authRequest'>,
    InformarAjusteIVACAEAResponseType
  >;
  readonly consultarTiposDatosAdicionales: Query<
    Readonly<Record<string, never>>,
    ConsultarTiposDatosAdicionalesResponseType
  >;
  readonly consultarActividadesVigentes: Query<
    Readonly<Record<string, never>>,
    ConsultarActividadesVigentesResponseType
  >;
  readonly consultarCondicionesIVAReceptor: Query<
    Omit<ConsultarCondicionesIVAReceptorRequestType, 'authRequest'>,
    ConsultarCondicionesIVAReceptorResponseType
  >;
}
