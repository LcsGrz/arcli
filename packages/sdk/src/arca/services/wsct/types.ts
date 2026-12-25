// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayCodigosDescripcionesStringType {
  readonly codigoDescripcionString: readonly CodigoDescripcionStringType[];
}

export interface ArrayCodigosDescripcionesType {
  readonly codigoDescripcion: readonly CodigoDescripcionType[];
}

export interface ArrayComprobantesAsociadosType {
  readonly comprobanteAsociado: readonly ComprobanteAsociadoType[];
}

export interface ArrayFormasPagoType {
  readonly formaPago: readonly FormaPagoType[];
}

export interface ArrayItemsType {
  readonly item: readonly ItemType[];
}

export interface ArrayOtrosTributosType {
  readonly otroTributo: readonly OtroTributoType[];
}

export interface ArrayPuntosVentaType {
  readonly puntoVenta: readonly PuntosVentaType[];
}

export interface ArraySubtotalesIVAType {
  readonly subtotalIVA: readonly SubtotalIVAType[];
}

export interface ArrayTiposDatosAdicionalesType {
  readonly tipoDatoAdicional: readonly TipoDatoAdicionalType[];
}

export interface AuthRequestType {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface AutorizarComprobanteRequestType {
  readonly authRequest: AuthRequestType;
  readonly comprobanteRequest: ComprobanteType;
}

export interface AutorizarComprobanteResponseType {
  readonly autorizarComprobanteReturn: AutorizarComprobanteReturnType;
}

export interface AutorizarComprobanteReturnType {
  readonly comprobanteResponse?: ComprobanteResponseType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
  readonly resultado: 'A' | 'O' | 'R';
}

export interface CodigoDescripcionStringType {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface CodigoDescripcionType {
  readonly codigo: number;
  readonly descripcion: string;
}

export interface ComprobanteAsociadoType {
  readonly codigoTipoComprobante: number;
  readonly numeroPuntoVenta: number;
  readonly numeroComprobante: number;
}

export interface ComprobanteResponseType {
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
  readonly codigoTipoDocumento: number;
  readonly numeroDocumento: string;
  readonly idImpositivo: string;
  readonly codigoPais?: number;
  readonly domicilioReceptor?: string;
  readonly codigoRelacionEmisorReceptor: number;
  readonly importeGravado?: number;
  readonly importeNoGravado?: number;
  readonly importeExento?: number;
  readonly importeOtrosTributos?: number;
  readonly importeReintegro?: number;
  readonly importeTotal: number;
  readonly codigoMoneda: string;
  readonly cotizacionMoneda?: number;
  readonly cancelaEnMismaMonedaExtranjera?: 'S' | 'N';
  readonly observaciones?: string;
  readonly arrayItems: ArrayItemsType;
  readonly arrayComprobantesAsociados?: ArrayComprobantesAsociadosType;
  readonly arrayOtrosTributos?: ArrayOtrosTributosType;
  readonly arraySubtotalesIVA?: ArraySubtotalesIVAType;
  readonly arrayDatosAdicionales?: ArrayTiposDatosAdicionalesType;
  readonly arrayFormasPago?: ArrayFormasPagoType;
}

export interface ConsultarCUITsPaisesRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarCUITsPaisesResponseType {
  readonly consultarCUITsPaisesReturn: ConsultarCuitPaisesReturnType;
}

export interface ConsultarCodigosItemTurismoRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarCodigosItemTurismoResponseType {
  readonly consultarCodigosItemTurismoReturn: ConsultarCodigosItemTurismoReturnType;
}

export interface ConsultarCodigosItemTurismoReturnType {
  readonly arrayCodigosItem?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarComprobanteResponseType {
  readonly consultarComprobanteReturn: ConsultarComprobanteReturnType;
}

export interface ConsultarComprobanteReturnType {
  readonly comprobante?: ComprobanteType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarComprobanteTipoPVentaNroRequestType {
  readonly authRequest: AuthRequestType;
  readonly codigoTipoComprobante: number;
  readonly numeroPuntoVenta: number;
  readonly numeroComprobante: number;
}

export interface ConsultarCondicionesIVARequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarCondicionesIVAResponseType {
  readonly consultarCondicionesIVAReturn: ConsultarCondicionesIVAReturnType;
}

export interface ConsultarCondicionesIVAReturnType {
  readonly arrayCondicionesIVA?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarCotizacionRequestType {
  readonly authRequest: AuthRequestType;
  readonly codigoMoneda: string;
  readonly fechaCotizacion: string;
}

export interface ConsultarCotizacionResponseType {
  readonly consultarCotizacionReturn: ConsultarCotizacionReturnType;
}

export interface ConsultarCotizacionReturnType {
  readonly cotizacionMoneda?: number;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarCuitPaisesReturnType {
  readonly arrayCuitPaises?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarFormasPagoRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarFormasPagoResponseType {
  readonly consultarFormasPagoReturn: ConsultarFormasPagoReturnType;
}

export interface ConsultarFormasPagoReturnType {
  readonly arrayFormasPago?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarMonedasRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarMonedasResponseType {
  readonly consultarMonedasReturn: ConsultarMonedasReturnType;
}

export interface ConsultarMonedasReturnType {
  readonly arrayTiposMoneda?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarNovedadesRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarNovedadesResponseType {
  readonly ConsultarNovedadesReturn: ConsultarNovedadesReturnType;
}

export interface ConsultarNovedadesReturnType {
  readonly arrayNovedades?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarPaisesRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarPaisesResponseType {
  readonly consultarPaisesReturn: ConsultarPaisesReturnType;
}

export interface ConsultarPaisesReturnType {
  readonly arrayPaises?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarPuntosVentaRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarPuntosVentaResponseType {
  readonly consultarPuntosVentaReturn: ConsultarPuntosVentaReturnType;
}

export interface ConsultarPuntosVentaReturnType {
  readonly arrayPuntosVenta?: ArrayPuntosVentaType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarRelacionEmisorReceptorRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarRelacionEmisorReceptorResponseType {
  readonly consultarRelacionEmisorReceptorReturn: ConsultarRelacionEmisorReceptorReturnType;
}

export interface ConsultarRelacionEmisorReceptorReturnType {
  readonly arrayRelacionesEmisorReceptor?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposComprobantesRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposComprobantesResponseType {
  readonly consultarTiposComprobantesReturn: ConsultarTiposComprobantesReturnType;
}

export interface ConsultarTiposComprobantesReturnType {
  readonly arrayTiposComprobantes?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposCuentaRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposCuentaResponseType {
  readonly consultarTiposCuentaReturn: ConsultarTiposCuentaReturnType;
}

export interface ConsultarTiposCuentaReturnType {
  readonly arrayTiposCuenta?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposDatosAdicionalesRequest {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposDatosAdicionalesResponse {
  readonly consultarTiposDatosAdicionalesReturn: ConsultarTiposDatosAdicionalesReturnType;
}

export interface ConsultarTiposDatosAdicionalesReturnType {
  readonly arrayTiposDatosAdicionales?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposDocumentoRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposDocumentoResponseType {
  readonly consultarTiposDocumentoReturn: ConsultarTiposDocumentoReturnType;
}

export interface ConsultarTiposDocumentoReturnType {
  readonly arrayTiposDocumento?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposIVARequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposIVAResponseType {
  readonly consultarTiposIVAReturn: ConsultarTiposIVAReturnType;
}

export interface ConsultarTiposIVAReturnType {
  readonly arrayTiposIVA?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposItemRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposItemResponseType {
  readonly consultarTiposItemReturn: ConsultarTiposItemReturnType;
}

export interface ConsultarTiposItemReturnType {
  readonly arrayTiposItem?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposTarjetaRequestType {
  readonly authRequest: AuthRequestType;
  readonly formaPago: number;
}

export interface ConsultarTiposTarjetaResponseType {
  readonly consultarTiposTarjetaReturn: ConsultarTiposTarjetaReturnType;
}

export interface ConsultarTiposTarjetaReturnType {
  readonly arrayTiposTarjeta?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposTributoResponseType {
  readonly consultarTiposTributoReturn: ConsultarTiposTributoReturnType;
}

export interface ConsultarTiposTributoReturnType {
  readonly arrayTiposTributo?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposTributosRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarUltimoComprobanteAutorizadoRequestType {
  readonly authRequest: AuthRequestType;
  readonly codigoTipoComprobante: number;
  readonly numeroPuntoVenta: number;
}

export interface ConsultarUltimoComprobanteAutorizadoResponseType {
  readonly consultarUltimoComprobanteAutorizadoReturn: ConsultarUltimoComprobanteAutorizadoReturnType;
}

export interface ConsultarUltimoComprobanteAutorizadoReturnType {
  readonly numeroComprobante?: number;
  readonly fechaEmision?: string;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface DummyResponseType {
  readonly dummyReturn: DummyReturnType;
}

export interface DummyReturnType {
  readonly appserver: string;
  readonly authserver: string;
  readonly dbserver: string;
}

export interface FormaPagoType {
  readonly codigo: number;
  readonly tipoTarjeta?: number;
  readonly numeroTarjeta?: number;
  readonly swiftCode?: string;
  readonly tipoCuenta?: number;
  readonly numeroCuenta?: number;
}

export interface ItemType {
  readonly tipo: number;
  readonly codigoTurismo?: number;
  readonly codigo?: string;
  readonly descripcion: string;
  readonly codigoAlicuotaIVA: number;
  readonly importeIVA: number;
  readonly importeItem: number;
}

export interface OtroTributoType {
  readonly codigo: number;
  readonly descripcion?: string;
  readonly baseImponible?: number;
  readonly importe: number;
}

export interface PuntosVentaType {
  readonly numeroPuntoVenta: number;
  readonly bloqueado: 'S' | 'N';
  readonly fechaBaja?: string;
}

export interface SubtotalIVAType {
  readonly codigo: number;
  readonly importe: number;
}

export interface TipoDatoAdicionalType {
  readonly t: number;
  readonly c1?: string;
  readonly c2?: string;
  readonly c3?: string;
  readonly c4?: string;
  readonly c5?: string;
  readonly c6?: string;
}

/** Comprobantes de turismo. */
export interface Service_wsct {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponseType>;
  readonly autorizarComprobante: Write<
    Omit<AutorizarComprobanteRequestType, 'authRequest'>,
    AutorizarComprobanteResponseType
  >;
  readonly consultarUltimoComprobanteAutorizado: Query<
    Omit<ConsultarUltimoComprobanteAutorizadoRequestType, 'authRequest'>,
    ConsultarUltimoComprobanteAutorizadoResponseType
  >;
  readonly consultarComprobanteTipoPVentaNro: Query<
    Omit<ConsultarComprobanteTipoPVentaNroRequestType, 'authRequest'>,
    ConsultarComprobanteResponseType
  >;
  readonly consultarPuntosVenta: Query<Readonly<Record<string, never>>, ConsultarPuntosVentaResponseType>;
  readonly consultarTiposComprobantes: Query<Readonly<Record<string, never>>, ConsultarTiposComprobantesResponseType>;
  readonly consultarMonedas: Query<Readonly<Record<string, never>>, ConsultarMonedasResponseType>;
  readonly consultarCotizacion: Query<
    Omit<ConsultarCotizacionRequestType, 'authRequest'>,
    ConsultarCotizacionResponseType
  >;
  readonly consultarTiposDocumento: Query<Readonly<Record<string, never>>, ConsultarTiposDocumentoResponseType>;
  readonly consultarPaises: Query<Readonly<Record<string, never>>, ConsultarPaisesResponseType>;
  readonly consultarCUITsPaises: Query<Readonly<Record<string, never>>, ConsultarCUITsPaisesResponseType>;
  readonly consultarTiposIVA: Query<Readonly<Record<string, never>>, ConsultarTiposIVAResponseType>;
  readonly consultarTiposDatosAdicionales: Query<
    Readonly<Record<string, never>>,
    ConsultarTiposDatosAdicionalesResponse
  >;
  readonly consultarTiposTributo: Query<Readonly<Record<string, never>>, ConsultarTiposTributoResponseType>;
  readonly consultarCondicionesIVA: Query<Readonly<Record<string, never>>, ConsultarCondicionesIVAResponseType>;
  readonly consultarNovedades: Query<Readonly<Record<string, never>>, ConsultarNovedadesResponseType>;
  readonly consultarFormasPago: Query<Readonly<Record<string, never>>, ConsultarFormasPagoResponseType>;
  readonly consultarTiposItem: Query<Readonly<Record<string, never>>, ConsultarTiposItemResponseType>;
  readonly consultarCodigosItemTurismo: Query<Readonly<Record<string, never>>, ConsultarCodigosItemTurismoResponseType>;
  readonly consultarRelacionEmisorReceptor: Query<
    Readonly<Record<string, never>>,
    ConsultarRelacionEmisorReceptorResponseType
  >;
  readonly consultarTiposCuenta: Query<Readonly<Record<string, never>>, ConsultarTiposCuentaResponseType>;
  readonly consultarTiposTarjeta: Query<
    Omit<ConsultarTiposTarjetaRequestType, 'authRequest'>,
    ConsultarTiposTarjetaResponseType
  >;
}
