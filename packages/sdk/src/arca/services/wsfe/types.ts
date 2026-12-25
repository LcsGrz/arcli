// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface Actividad {
  readonly Id: number;
}

export interface ActividadesTipo {
  readonly Id: number;
  readonly Orden: number;
  readonly Desc?: string;
}

export interface AlicIva {
  readonly Id: number;
  readonly BaseImp: number;
  readonly Importe: number;
}

export interface ArrayOfActividad {
  readonly Actividad?: readonly Actividad[];
}

export interface ArrayOfActividadesTipo {
  readonly ActividadesTipo?: readonly ActividadesTipo[];
}

export interface ArrayOfAlicIva {
  readonly AlicIva?: readonly AlicIva[];
}

export interface ArrayOfCbteAsoc {
  readonly CbteAsoc?: readonly CbteAsoc[];
}

export interface ArrayOfCbteTipo {
  readonly CbteTipo?: readonly CbteTipo[];
}

export interface ArrayOfComprador {
  readonly Comprador?: readonly Comprador[];
}

export interface ArrayOfConceptoTipo {
  readonly ConceptoTipo?: readonly ConceptoTipo[];
}

export interface ArrayOfCondicionIvaReceptor {
  readonly CondicionIvaReceptor?: readonly CondicionIvaReceptor[];
}

export interface ArrayOfDocTipo {
  readonly DocTipo?: readonly DocTipo[];
}

export interface ArrayOfErr {
  readonly Err?: readonly Err[];
}

export interface ArrayOfEvt {
  readonly Evt?: readonly Evt[];
}

export interface ArrayOfFECAEADetRequest {
  readonly FECAEADetRequest?: readonly FECAEADetRequest[];
}

export interface ArrayOfFECAEADetResponse {
  readonly FECAEADetResponse?: readonly FECAEADetResponse[];
}

export interface ArrayOfFECAEASinMov {
  readonly FECAEASinMov?: readonly FECAEASinMov[];
}

export interface ArrayOfFECAEDetRequest {
  readonly FECAEDetRequest?: readonly FECAEDetRequest[];
}

export interface ArrayOfFECAEDetResponse {
  readonly FECAEDetResponse?: readonly FECAEDetResponse[];
}

export interface ArrayOfIvaTipo {
  readonly IvaTipo?: readonly IvaTipo[];
}

export interface ArrayOfMoneda {
  readonly Moneda?: readonly Moneda[];
}

export interface ArrayOfObs {
  readonly Obs?: readonly Obs[];
}

export interface ArrayOfOpcional {
  readonly Opcional?: readonly Opcional[];
}

export interface ArrayOfOpcionalTipo {
  readonly OpcionalTipo?: readonly OpcionalTipo[];
}

export interface ArrayOfPaisTipo {
  readonly PaisTipo?: readonly PaisTipo[];
}

export interface ArrayOfPtoVenta {
  readonly PtoVenta?: readonly PtoVenta[];
}

export interface ArrayOfTributo {
  readonly Tributo?: readonly Tributo[];
}

export interface ArrayOfTributoTipo {
  readonly TributoTipo?: readonly TributoTipo[];
}

export interface CbteAsoc {
  readonly Tipo: number;
  readonly PtoVta: number;
  readonly Nro: number;
  readonly Cuit?: string;
  readonly CbteFch?: string;
}

export interface CbteTipo {
  readonly Id: number;
  readonly Desc?: string;
  readonly FchDesde?: string;
  readonly FchHasta?: string;
}

export interface CbteTipoResponse {
  readonly ResultGet?: ArrayOfCbteTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface Comprador {
  readonly DocTipo: number;
  readonly DocNro: number;
  readonly Porcentaje: number;
}

export interface ConceptoTipo {
  readonly Id: number;
  readonly Desc?: string;
  readonly FchDesde?: string;
  readonly FchHasta?: string;
}

export interface ConceptoTipoResponse {
  readonly ResultGet?: ArrayOfConceptoTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface CondicionIvaReceptor {
  readonly Id: number;
  readonly Desc?: string;
  readonly Cmp_Clase?: string;
}

export interface CondicionIvaReceptorResponse {
  readonly ResultGet?: ArrayOfCondicionIvaReceptor;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface Cotizacion {
  readonly MonId?: string;
  readonly MonCotiz: number;
  readonly FchCotiz?: string;
}

export interface DocTipo {
  readonly Id: number;
  readonly Desc?: string;
  readonly FchDesde?: string;
  readonly FchHasta?: string;
}

export interface DocTipoResponse {
  readonly ResultGet?: ArrayOfDocTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface DummyResponse {
  readonly AppServer?: string;
  readonly DbServer?: string;
  readonly AuthServer?: string;
}

export interface Err {
  readonly Code: number;
  readonly Msg?: string;
}

export interface Evt {
  readonly Code: number;
  readonly Msg?: string;
}

export interface FEActividadesResponse {
  readonly ResultGet?: ArrayOfActividadesTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface FEAuthRequest {
  readonly Token?: string;
  readonly Sign?: string;
  readonly Cuit: number;
}

export interface FECAEACabRequest {
  readonly CantReg: number;
  readonly PtoVta: number;
  readonly CbteTipo: number;
}

export interface FECAEACabResponse {
  readonly Cuit: number;
  readonly PtoVta: number;
  readonly CbteTipo: number;
  readonly FchProceso?: string;
  readonly CantReg: number;
  readonly Resultado?: string;
  readonly Reproceso?: string;
}

export interface FECAEAConsultar {
  readonly Auth?: FEAuthRequest;
  readonly Periodo: number;
  readonly Orden: number;
}

export interface FECAEAConsultarResponse {
  readonly FECAEAConsultarResult?: FECAEAGetResponse;
}

export interface FECAEADetRequest {
  readonly Concepto: number;
  readonly DocTipo: number;
  readonly DocNro: number;
  readonly CbteDesde: number;
  readonly CbteHasta: number;
  readonly CbteFch?: string;
  readonly ImpTotal: number;
  readonly ImpTotConc: number;
  readonly ImpNeto: number;
  readonly ImpOpEx: number;
  readonly ImpTrib: number;
  readonly ImpIVA: number;
  readonly FchServDesde?: string;
  readonly FchServHasta?: string;
  readonly FchVtoPago?: string;
  readonly MonId?: string;
  readonly MonCotiz?: number;
  readonly CanMisMonExt?: string;
  readonly CondicionIVAReceptorId?: number;
  readonly CbtesAsoc?: ArrayOfCbteAsoc;
  readonly Tributos?: ArrayOfTributo;
  readonly Iva?: ArrayOfAlicIva;
  readonly Opcionales?: ArrayOfOpcional;
  readonly Compradores?: ArrayOfComprador;
  readonly PeriodoAsoc?: Periodo;
  readonly Actividades?: ArrayOfActividad;
  readonly CAEA?: string;
  readonly CbteFchHsGen?: string;
}

export interface FECAEADetResponse {
  readonly Concepto: number;
  readonly DocTipo: number;
  readonly DocNro: number;
  readonly CbteDesde: number;
  readonly CbteHasta: number;
  readonly CbteFch?: string;
  readonly Resultado?: string;
  readonly Observaciones?: ArrayOfObs;
  readonly CAEA?: string;
}

export interface FECAEAGet {
  readonly CAEA?: string;
  readonly Periodo: number;
  readonly Orden: number;
  readonly FchVigDesde?: string;
  readonly FchVigHasta?: string;
  readonly FchTopeInf?: string;
  readonly FchProceso?: string;
  readonly Observaciones?: ArrayOfObs;
}

export interface FECAEAGetResponse {
  readonly ResultGet?: FECAEAGet;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface FECAEARegInformativo {
  readonly Auth?: FEAuthRequest;
  readonly FeCAEARegInfReq?: FECAEARequest;
}

export interface FECAEARegInformativoResponse {
  readonly FECAEARegInformativoResult?: FECAEAResponse;
}

export interface FECAEARequest {
  readonly FeCabReq?: FECAEACabRequest;
  readonly FeDetReq?: ArrayOfFECAEADetRequest;
}

export interface FECAEAResponse {
  readonly FeCabResp?: FECAEACabResponse;
  readonly FeDetResp?: ArrayOfFECAEADetResponse;
  readonly Events?: ArrayOfEvt;
  readonly Errors?: ArrayOfErr;
}

export interface FECAEASinMov {
  readonly CAEA?: string;
  readonly FchProceso?: string;
  readonly PtoVta: number;
}

export interface FECAEASinMovConsResponse {
  readonly ResultGet?: ArrayOfFECAEASinMov;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface FECAEASinMovResponse {
  readonly CAEA?: string;
  readonly FchProceso?: string;
  readonly PtoVta: number;
  readonly Resultado?: string;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface FECAEASinMovimientoConsultar {
  readonly Auth?: FEAuthRequest;
  readonly CAEA?: string;
  readonly PtoVta: number;
}

export interface FECAEASinMovimientoConsultarResponse {
  readonly FECAEASinMovimientoConsultarResult?: FECAEASinMovConsResponse;
}

export interface FECAEASinMovimientoInformar {
  readonly Auth?: FEAuthRequest;
  readonly PtoVta: number;
  readonly CAEA?: string;
}

export interface FECAEASinMovimientoInformarResponse {
  readonly FECAEASinMovimientoInformarResult?: FECAEASinMovResponse;
}

export interface FECAEASolicitar {
  readonly Auth?: FEAuthRequest;
  readonly Periodo: number;
  readonly Orden: number;
}

export interface FECAEASolicitarResponse {
  readonly FECAEASolicitarResult?: FECAEAGetResponse;
}

export interface FECAECabRequest {
  readonly CantReg: number;
  readonly PtoVta: number;
  readonly CbteTipo: number;
}

export interface FECAECabResponse {
  readonly Cuit: number;
  readonly PtoVta: number;
  readonly CbteTipo: number;
  readonly FchProceso?: string;
  readonly CantReg: number;
  readonly Resultado?: string;
  readonly Reproceso?: string;
}

export interface FECAEDetRequest {
  readonly Concepto: number;
  readonly DocTipo: number;
  readonly DocNro: number;
  readonly CbteDesde: number;
  readonly CbteHasta: number;
  readonly CbteFch?: string;
  readonly ImpTotal: number;
  readonly ImpTotConc: number;
  readonly ImpNeto: number;
  readonly ImpOpEx: number;
  readonly ImpTrib: number;
  readonly ImpIVA: number;
  readonly FchServDesde?: string;
  readonly FchServHasta?: string;
  readonly FchVtoPago?: string;
  readonly MonId?: string;
  readonly MonCotiz?: number;
  readonly CanMisMonExt?: string;
  readonly CondicionIVAReceptorId?: number;
  readonly CbtesAsoc?: ArrayOfCbteAsoc;
  readonly Tributos?: ArrayOfTributo;
  readonly Iva?: ArrayOfAlicIva;
  readonly Opcionales?: ArrayOfOpcional;
  readonly Compradores?: ArrayOfComprador;
  readonly PeriodoAsoc?: Periodo;
  readonly Actividades?: ArrayOfActividad;
}

export interface FECAEDetResponse {
  readonly Concepto: number;
  readonly DocTipo: number;
  readonly DocNro: number;
  readonly CbteDesde: number;
  readonly CbteHasta: number;
  readonly CbteFch?: string;
  readonly Resultado?: string;
  readonly Observaciones?: ArrayOfObs;
  readonly CAE?: string;
  readonly CAEFchVto?: string;
}

export interface FECAERequest {
  readonly FeCabReq?: FECAECabRequest;
  readonly FeDetReq?: ArrayOfFECAEDetRequest;
}

export interface FECAEResponse {
  readonly FeCabResp?: FECAECabResponse;
  readonly FeDetResp?: ArrayOfFECAEDetResponse;
  readonly Events?: ArrayOfEvt;
  readonly Errors?: ArrayOfErr;
}

export interface FECAESolicitar {
  readonly Auth?: FEAuthRequest;
  readonly FeCAEReq?: FECAERequest;
}

export interface FECAESolicitarResponse {
  readonly FECAESolicitarResult?: FECAEResponse;
}

export interface FECompConsResponse {
  readonly Concepto: number;
  readonly DocTipo: number;
  readonly DocNro: number;
  readonly CbteDesde: number;
  readonly CbteHasta: number;
  readonly CbteFch?: string;
  readonly ImpTotal: number;
  readonly ImpTotConc: number;
  readonly ImpNeto: number;
  readonly ImpOpEx: number;
  readonly ImpTrib: number;
  readonly ImpIVA: number;
  readonly FchServDesde?: string;
  readonly FchServHasta?: string;
  readonly FchVtoPago?: string;
  readonly MonId?: string;
  readonly MonCotiz?: number;
  readonly CanMisMonExt?: string;
  readonly CondicionIVAReceptorId?: number;
  readonly CbtesAsoc?: ArrayOfCbteAsoc;
  readonly Tributos?: ArrayOfTributo;
  readonly Iva?: ArrayOfAlicIva;
  readonly Opcionales?: ArrayOfOpcional;
  readonly Compradores?: ArrayOfComprador;
  readonly PeriodoAsoc?: Periodo;
  readonly Actividades?: ArrayOfActividad;
  readonly Resultado?: string;
  readonly CodAutorizacion?: string;
  readonly EmisionTipo?: string;
  readonly FchVto?: string;
  readonly FchProceso?: string;
  readonly Observaciones?: ArrayOfObs;
  readonly PtoVta: number;
  readonly CbteTipo: number;
}

export interface FECompConsultaReq {
  readonly CbteTipo: number;
  readonly CbteNro: number;
  readonly PtoVta: number;
}

export interface FECompConsultaResponse {
  readonly ResultGet?: FECompConsResponse;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface FECompConsultar {
  readonly Auth?: FEAuthRequest;
  readonly FeCompConsReq?: FECompConsultaReq;
}

export interface FECompConsultarResponse {
  readonly FECompConsultarResult?: FECompConsultaResponse;
}

export interface FECompTotXRequest {
  readonly Auth?: FEAuthRequest;
}

export interface FECompTotXRequestResponse {
  readonly FECompTotXRequestResult?: FERegXReqResponse;
}

export interface FECompUltimoAutorizado {
  readonly Auth?: FEAuthRequest;
  readonly PtoVta: number;
  readonly CbteTipo: number;
}

export interface FECompUltimoAutorizadoResponse {
  readonly FECompUltimoAutorizadoResult?: FERecuperaLastCbteResponse;
}

export interface FECotizacionResponse {
  readonly ResultGet?: Cotizacion;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export type FEDummy = Readonly<Record<string, never>>;

export interface FEDummyResponse {
  readonly FEDummyResult?: DummyResponse;
}

export interface FEPaisResponse {
  readonly ResultGet?: ArrayOfPaisTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface FEParamGetActividades {
  readonly Auth?: FEAuthRequest;
}

export interface FEParamGetActividadesResponse {
  readonly FEParamGetActividadesResult?: FEActividadesResponse;
}

export interface FEParamGetCondicionIvaReceptor {
  readonly Auth?: FEAuthRequest;
  readonly ClaseCmp?: string;
}

export interface FEParamGetCondicionIvaReceptorResponse {
  readonly FEParamGetCondicionIvaReceptorResult?: CondicionIvaReceptorResponse;
}

export interface FEParamGetCotizacion {
  readonly Auth?: FEAuthRequest;
  readonly MonId?: string;
  readonly FchCotiz?: string;
}

export interface FEParamGetCotizacionResponse {
  readonly FEParamGetCotizacionResult?: FECotizacionResponse;
}

export interface FEParamGetPtosVenta {
  readonly Auth?: FEAuthRequest;
}

export interface FEParamGetPtosVentaResponse {
  readonly FEParamGetPtosVentaResult?: FEPtoVentaResponse;
}

export interface FEParamGetTiposCbte {
  readonly Auth?: FEAuthRequest;
}

export interface FEParamGetTiposCbteResponse {
  readonly FEParamGetTiposCbteResult?: CbteTipoResponse;
}

export interface FEParamGetTiposConcepto {
  readonly Auth?: FEAuthRequest;
}

export interface FEParamGetTiposConceptoResponse {
  readonly FEParamGetTiposConceptoResult?: ConceptoTipoResponse;
}

export interface FEParamGetTiposDoc {
  readonly Auth?: FEAuthRequest;
}

export interface FEParamGetTiposDocResponse {
  readonly FEParamGetTiposDocResult?: DocTipoResponse;
}

export interface FEParamGetTiposIva {
  readonly Auth?: FEAuthRequest;
}

export interface FEParamGetTiposIvaResponse {
  readonly FEParamGetTiposIvaResult?: IvaTipoResponse;
}

export interface FEParamGetTiposMonedas {
  readonly Auth?: FEAuthRequest;
}

export interface FEParamGetTiposMonedasResponse {
  readonly FEParamGetTiposMonedasResult?: MonedaResponse;
}

export interface FEParamGetTiposOpcional {
  readonly Auth?: FEAuthRequest;
}

export interface FEParamGetTiposOpcionalResponse {
  readonly FEParamGetTiposOpcionalResult?: OpcionalTipoResponse;
}

export interface FEParamGetTiposPaises {
  readonly Auth?: FEAuthRequest;
}

export interface FEParamGetTiposPaisesResponse {
  readonly FEParamGetTiposPaisesResult?: FEPaisResponse;
}

export interface FEParamGetTiposTributos {
  readonly Auth?: FEAuthRequest;
}

export interface FEParamGetTiposTributosResponse {
  readonly FEParamGetTiposTributosResult?: FETributoResponse;
}

export interface FEPtoVentaResponse {
  readonly ResultGet?: ArrayOfPtoVenta;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface FERecuperaLastCbteResponse {
  readonly PtoVta: number;
  readonly CbteTipo: number;
  readonly CbteNro: number;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface FERegXReqResponse {
  readonly RegXReq: number;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface FETributoResponse {
  readonly ResultGet?: ArrayOfTributoTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface IvaTipo {
  readonly Id?: string;
  readonly Desc?: string;
  readonly FchDesde?: string;
  readonly FchHasta?: string;
}

export interface IvaTipoResponse {
  readonly ResultGet?: ArrayOfIvaTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface Moneda {
  readonly Id?: string;
  readonly Desc?: string;
  readonly FchDesde?: string;
  readonly FchHasta?: string;
}

export interface MonedaResponse {
  readonly ResultGet?: ArrayOfMoneda;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface Obs {
  readonly Code: number;
  readonly Msg?: string;
}

export interface Opcional {
  readonly Id?: string;
  readonly Valor?: string;
}

export interface OpcionalTipo {
  readonly Id?: string;
  readonly Desc?: string;
  readonly FchDesde?: string;
  readonly FchHasta?: string;
}

export interface OpcionalTipoResponse {
  readonly ResultGet?: ArrayOfOpcionalTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface PaisTipo {
  readonly Id: number;
  readonly Desc?: string;
}

export interface Periodo {
  readonly FchDesde?: string;
  readonly FchHasta?: string;
}

export interface PtoVenta {
  readonly Nro: number;
  readonly EmisionTipo?: string;
  readonly Bloqueado?: string;
  readonly FchBaja?: string;
}

export interface Tributo {
  readonly Id: number;
  readonly Desc?: string;
  readonly BaseImp: number;
  readonly Alic: number;
  readonly Importe: number;
}

export interface TributoTipo {
  readonly Id: number;
  readonly Desc?: string;
  readonly FchDesde?: string;
  readonly FchHasta?: string;
}

/** Factura electrónica A, B, C, M y FCE. */
export interface Service_wsfe {
  /** Solicitud de Código de Autorización Electrónico (CAE) */
  readonly FECAESolicitar: Write<Omit<FECAESolicitar, 'Auth'>, FECAESolicitarResponse>;
  /** Retorna la cantidad maxima de registros que puede tener una invocacion al metodo FECAESolicitar / FECAEARegInformativo */
  readonly FECompTotXRequest: Query<Readonly<Record<string, never>>, FECompTotXRequestResponse>;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly FEDummy: Query<FEDummy, FEDummyResponse>;
  /** Retorna el ultimo comprobante autorizado para el tipo de comprobante / cuit / punto de venta ingresado / Tipo de Emisión */
  readonly FECompUltimoAutorizado: Query<Omit<FECompUltimoAutorizado, 'Auth'>, FECompUltimoAutorizadoResponse>;
  /** Consulta Comprobante emitido y su código. */
  readonly FECompConsultar: Query<Omit<FECompConsultar, 'Auth'>, FECompConsultarResponse>;
  /** Rendición de comprobantes asociados a un CAEA. */
  readonly FECAEARegInformativo: Write<Omit<FECAEARegInformativo, 'Auth'>, FECAEARegInformativoResponse>;
  /** Solicitud de Código de Autorización Electrónico Anticipado (CAEA) */
  readonly FECAEASolicitar: Write<Omit<FECAEASolicitar, 'Auth'>, FECAEASolicitarResponse>;
  /** Consulta CAEA informado como sin movimientos. */
  readonly FECAEASinMovimientoConsultar: Query<
    Omit<FECAEASinMovimientoConsultar, 'Auth'>,
    FECAEASinMovimientoConsultarResponse
  >;
  /** Informa CAEA sin movimientos. */
  readonly FECAEASinMovimientoInformar: Write<
    Omit<FECAEASinMovimientoInformar, 'Auth'>,
    FECAEASinMovimientoInformarResponse
  >;
  /** Consultar CAEA emitidos. */
  readonly FECAEAConsultar: Query<Omit<FECAEAConsultar, 'Auth'>, FECAEAConsultarResponse>;
  /** Recupera la cotizacion de la moneda consultada y su fecha */
  readonly FEParamGetCotizacion: Query<Omit<FEParamGetCotizacion, 'Auth'>, FEParamGetCotizacionResponse>;
  /** Recupera el listado de los diferente tributos que pueden ser utilizados en el servicio de autorizacion */
  readonly FEParamGetTiposTributos: Query<Readonly<Record<string, never>>, FEParamGetTiposTributosResponse>;
  /** Recupera el listado de monedas utilizables en servicio de autorización */
  readonly FEParamGetTiposMonedas: Query<Readonly<Record<string, never>>, FEParamGetTiposMonedasResponse>;
  /** Recupera el listado de Tipos de Iva utilizables en servicio de autorización. */
  readonly FEParamGetTiposIva: Query<Readonly<Record<string, never>>, FEParamGetTiposIvaResponse>;
  /** Recupera el listado de identificadores para los campos Opcionales */
  readonly FEParamGetTiposOpcional: Query<Readonly<Record<string, never>>, FEParamGetTiposOpcionalResponse>;
  /** Recupera el listado de identificadores para el campo Concepto. */
  readonly FEParamGetTiposConcepto: Query<Readonly<Record<string, never>>, FEParamGetTiposConceptoResponse>;
  /** Recupera el listado de puntos de venta registrados y su estado */
  readonly FEParamGetPtosVenta: Query<Readonly<Record<string, never>>, FEParamGetPtosVentaResponse>;
  /** Recupera el listado de Tipos de Comprobantes utilizables en servicio de autorización. */
  readonly FEParamGetTiposCbte: Query<Readonly<Record<string, never>>, FEParamGetTiposCbteResponse>;
  /** Recupera la condicion frente al IVA del receptor (para una clase de comprobante determinada o para todos si no se especifica). */
  readonly FEParamGetCondicionIvaReceptor: Query<
    Omit<FEParamGetCondicionIvaReceptor, 'Auth'>,
    FEParamGetCondicionIvaReceptorResponse
  >;
  /** Recupera el listado de Tipos de Documentos utilizables en servicio de autorización. */
  readonly FEParamGetTiposDoc: Query<Readonly<Record<string, never>>, FEParamGetTiposDocResponse>;
  /** Recupera el listado de los diferente paises que pueden ser utilizados en el servicio de autorizacion */
  readonly FEParamGetTiposPaises: Query<Readonly<Record<string, never>>, FEParamGetTiposPaisesResponse>;
  /** Recupera el listado de las diferentes actividades habilitadas para el emisor */
  readonly FEParamGetActividades: Query<Readonly<Record<string, never>>, FEParamGetActividadesResponse>;
}
