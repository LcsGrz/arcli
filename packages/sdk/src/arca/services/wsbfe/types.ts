// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayOfCbteAsoc {
  readonly CbteAsoc?: readonly CbteAsoc[];
}

export interface ArrayOfClsBFEResponse_CondicionIvaReceptor {
  readonly ClsBFEResponse_CondicionIvaReceptor?: readonly ClsBFEResponse_CondicionIvaReceptor[];
}

export interface ArrayOfClsBFEResponse_Mon {
  readonly ClsBFEResponse_Mon?: readonly ClsBFEResponse_Mon[];
}

export interface ArrayOfClsBFEResponse_NCM {
  readonly ClsBFEResponse_NCM?: readonly ClsBFEResponse_NCM[];
}

export interface ArrayOfClsBFEResponse_Opc {
  readonly ClsBFEResponse_Opc?: readonly ClsBFEResponse_Opc[];
}

export interface ArrayOfClsBFEResponse_Tipo_Cbte {
  readonly ClsBFEResponse_Tipo_Cbte?: readonly ClsBFEResponse_Tipo_Cbte[];
}

export interface ArrayOfClsBFEResponse_Tipo_IVA {
  readonly ClsBFEResponse_Tipo_IVA?: readonly ClsBFEResponse_Tipo_IVA[];
}

export interface ArrayOfClsBFEResponse_Tipo_doc {
  readonly ClsBFEResponse_Tipo_doc?: readonly ClsBFEResponse_Tipo_doc[];
}

export interface ArrayOfClsBFEResponse_UMed {
  readonly ClsBFEResponse_UMed?: readonly ClsBFEResponse_UMed[];
}

export interface ArrayOfClsBFEResponse_Zon {
  readonly ClsBFEResponse_Zon?: readonly ClsBFEResponse_Zon[];
}

export interface ArrayOfItem {
  readonly Item?: readonly Item[];
}

export interface ArrayOfOpcional {
  readonly Opcional?: readonly Opcional[];
}

export interface BFEAuthorize {
  readonly Auth?: ClsBFEAuthRequest;
  readonly Cmp?: ClsBFERequest;
}

export interface BFEAuthorizeResponse {
  readonly BFEAuthorizeResult?: BFEResponseAuthorize;
}

export type BFEDummy = Readonly<Record<string, never>>;

export interface BFEDummyResponse {
  readonly BFEDummyResult?: DummyResponse;
}

export interface BFEGetCMP {
  readonly Auth?: ClsBFEAuthRequest;
  readonly Cmp?: ClsBFEGetCMP;
}

export interface BFEGetCMPResponse {
  readonly BFEResultGet?: ClsBFEGetCMPR;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEGetCMPResponseElement {
  readonly BFEGetCMPResult?: BFEGetCMPResponse;
}

export interface BFEGetCotizacion {
  readonly Auth?: ClsBFEAuthRequest;
  readonly MonId?: string;
  readonly FchCotiz?: string;
}

export interface BFEGetCotizacionResponse {
  readonly BFEGetCotizacionResult?: BFEResponse_Cotizacion;
}

export interface BFEGetLast_CMP {
  readonly Auth?: ClsBFE_LastCMP;
}

export interface BFEGetLast_CMPResponse {
  readonly BFEGetLast_CMPResult?: BFEResponseLast_CMP;
}

export interface BFEGetLast_ID {
  readonly Auth?: ClsBFEAuthRequest;
}

export interface BFEGetLast_IDResponse {
  readonly BFEGetLast_IDResult?: BFEResponse_LastID;
}

export interface BFEGetPARAM_CondicionIvaReceptor {
  readonly auth?: ClsBFEAuthRequest;
  readonly ClaseCmp?: string;
}

export interface BFEGetPARAM_CondicionIvaReceptorResponse {
  readonly BFEGetPARAM_CondicionIvaReceptorResult?: BFEResponse_CondicionIvaReceptor;
}

export interface BFEGetPARAM_MON {
  readonly auth?: ClsBFEAuthRequest;
}

export interface BFEGetPARAM_MONResponse {
  readonly BFEGetPARAM_MONResult?: BFEResponse_Mon;
}

export interface BFEGetPARAM_NCM {
  readonly Auth?: ClsBFEAuthRequest;
}

export interface BFEGetPARAM_NCMResponse {
  readonly BFEGetPARAM_NCMResult?: BFEResponse_NCM;
}

export interface BFEGetPARAM_Tipo_Cbte {
  readonly auth?: ClsBFEAuthRequest;
}

export interface BFEGetPARAM_Tipo_CbteResponse {
  readonly BFEGetPARAM_Tipo_CbteResult?: BFEResponse_Tipo_Cbte;
}

export interface BFEGetPARAM_Tipo_IVA {
  readonly auth?: ClsBFEAuthRequest;
}

export interface BFEGetPARAM_Tipo_IVAResponse {
  readonly BFEGetPARAM_Tipo_IVAResult?: BFEResponse_Tipo_IVA;
}

export interface BFEGetPARAM_Tipo_Opc {
  readonly auth?: ClsBFEAuthRequest;
}

export interface BFEGetPARAM_Tipo_OpcResponse {
  readonly BFEGetPARAM_Tipo_OpcResult?: BFEResponse_Opc;
}

export interface BFEGetPARAM_Tipo_doc {
  readonly auth?: ClsBFEAuthRequest;
}

export interface BFEGetPARAM_Tipo_docResponse {
  readonly BFEGetPARAM_Tipo_docResult?: BFEResponse_Tipo_doc;
}

export interface BFEGetPARAM_UMed {
  readonly auth?: ClsBFEAuthRequest;
}

export interface BFEGetPARAM_UMedResponse {
  readonly BFEGetPARAM_UMedResult?: BFEResponse_Umed;
}

export interface BFEGetPARAM_Zonas {
  readonly auth?: ClsBFEAuthRequest;
}

export interface BFEGetPARAM_ZonasResponse {
  readonly BFEGetPARAM_ZonasResult?: BFEResponse_Zon;
}

export interface BFEResponseAuthorize {
  readonly BFEResultAuth?: ClsBFEOutAuthorize;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponseLast_CMP {
  readonly BFEResult_LastCMP?: ClsBFE_LastCMP_Response;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_CondicionIvaReceptor {
  readonly BFEResultGet?: ArrayOfClsBFEResponse_CondicionIvaReceptor;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_Cotizacion {
  readonly BFEResultGet?: Cotizacion;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_LastID {
  readonly BFEResultGet?: ClsBFEResponse_LastID;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_Mon {
  readonly BFEResultGet?: ArrayOfClsBFEResponse_Mon;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_NCM {
  readonly BFEResultGet?: ArrayOfClsBFEResponse_NCM;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_Opc {
  readonly BFEResultGet?: ArrayOfClsBFEResponse_Opc;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_Tipo_Cbte {
  readonly BFEResultGet?: ArrayOfClsBFEResponse_Tipo_Cbte;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_Tipo_IVA {
  readonly BFEResultGet?: ArrayOfClsBFEResponse_Tipo_IVA;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_Tipo_doc {
  readonly BFEResultGet?: ArrayOfClsBFEResponse_Tipo_doc;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_Umed {
  readonly BFEResultGet?: ArrayOfClsBFEResponse_UMed;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface BFEResponse_Zon {
  readonly BFEResultGet?: ArrayOfClsBFEResponse_Zon;
  readonly BFEErr?: ClsBFEErr;
  readonly BFEEvents?: ClsBFEEvents;
}

export interface CbteAsoc {
  readonly Tipo_cbte: number;
  readonly Punto_vta: number;
  readonly Cbte_nro: number;
  readonly Cuit?: string;
  readonly Fecha_cbte?: string;
}

export interface ClsBFEAuthRequest {
  readonly Token?: string;
  readonly Sign?: string;
  readonly Cuit: number;
}

export interface ClsBFEErr {
  readonly ErrCode: number;
  readonly ErrMsg?: string;
}

export interface ClsBFEEvents {
  readonly EventCode: number;
  readonly EventMsg?: string;
}

export interface ClsBFEGetCMP {
  readonly Tipo_cbte: number;
  readonly Punto_vta: number;
  readonly Cbte_nro: number;
}

export interface ClsBFEGetCMPR {
  readonly Id: number;
  readonly Cuit: number;
  readonly Tipo_doc: number;
  readonly Nro_doc: number;
  readonly Tipo_cbte: number;
  readonly Punto_vta: number;
  readonly Cbte_nro: number;
  readonly Imp_total: number;
  readonly Imp_tot_conc: number;
  readonly Imp_neto: number;
  readonly Impto_liq: number;
  readonly Impto_liq_rni: number;
  readonly Imp_op_ex: number;
  readonly Imp_perc: number;
  readonly Imp_iibb: number;
  readonly Imp_perc_mun: number;
  readonly Imp_internos: number;
  readonly Imp_moneda_Id?: string;
  readonly Imp_moneda_ctz: number;
  readonly Fecha_cbte_orig?: string;
  readonly Fecha_cbte_cae?: string;
  readonly Fecha_vto_pago?: string;
  readonly Fch_venc_Cae?: string;
  readonly Cae?: string;
  readonly Resultado?: string;
  readonly Obs?: string;
  readonly CondicionIVAReceptorId?: number;
  readonly CanMisMonExt?: string;
  readonly Opcionales?: ArrayOfOpcional;
  readonly Items?: ArrayOfItem;
  readonly CbtesAsoc?: ArrayOfCbteAsoc;
}

export interface ClsBFEOutAuthorize {
  readonly Id: number;
  readonly Cuit: number;
  readonly Cae?: string;
  readonly Fch_venc_Cae?: string;
  readonly Fch_cbte?: string;
  readonly Resultado?: string;
  readonly Reproceso?: string;
  readonly Obs?: string;
}

export interface ClsBFERequest {
  readonly Id: number;
  readonly Tipo_doc: number;
  readonly Nro_doc: number;
  readonly Zona: number;
  readonly Tipo_cbte: number;
  readonly Punto_vta: number;
  readonly Cbte_nro: number;
  readonly Imp_total: number;
  readonly Imp_tot_conc: number;
  readonly Imp_neto: number;
  readonly Impto_liq: number;
  readonly Impto_liq_rni: number;
  readonly Imp_op_ex: number;
  readonly Imp_perc: number;
  readonly Imp_iibb: number;
  readonly Imp_perc_mun: number;
  readonly Imp_internos: number;
  readonly Imp_moneda_Id?: string;
  readonly Imp_moneda_ctz?: number;
  readonly Fecha_cbte?: string;
  readonly Fecha_vto_pago?: string;
  readonly CondicionIVAReceptorId?: number;
  readonly CanMisMonExt?: string;
  readonly Opcionales?: ArrayOfOpcional;
  readonly Items?: ArrayOfItem;
  readonly CbtesAsoc?: ArrayOfCbteAsoc;
}

export interface ClsBFEResponse_CondicionIvaReceptor {
  readonly Id: number;
  readonly Desc?: string;
  readonly Cmp_Clase?: string;
}

export interface ClsBFEResponse_LastID {
  readonly Id: number;
}

export interface ClsBFEResponse_Mon {
  readonly Mon_Id?: string;
  readonly Mon_Ds?: string;
  readonly Mon_vig_desde?: string;
  readonly Mon_vig_hasta?: string;
}

export interface ClsBFEResponse_NCM {
  readonly NCM_Codigo?: string;
  readonly NCM_Ds?: string;
  readonly NCM_Nota?: string;
  readonly NCM_vig_desde?: string;
  readonly NCM_vig_hasta?: string;
}

export interface ClsBFEResponse_Opc {
  readonly Opc_Id?: string;
  readonly Opc_Ds?: string;
  readonly Opc_vig_desde?: string;
  readonly Opc_vig_hasta?: string;
}

export interface ClsBFEResponse_Tipo_Cbte {
  readonly Cbte_Id: number;
  readonly Cbte_Ds?: string;
  readonly Cbte_vig_desde?: string;
  readonly Cbte_vig_hasta?: string;
}

export interface ClsBFEResponse_Tipo_IVA {
  readonly IVA_Id: number;
  readonly IVA_Ds?: string;
  readonly IVA_vig_desde?: string;
  readonly IVA_vig_hasta?: string;
}

export interface ClsBFEResponse_Tipo_doc {
  readonly Doc_Id: number;
  readonly Doc_Ds?: string;
  readonly Doc_vig_desde?: string;
  readonly Doc_vig_hasta?: string;
}

export interface ClsBFEResponse_UMed {
  readonly Umed_Id: number;
  readonly Umed_Ds?: string;
  readonly Umed_vig_desde?: string;
  readonly Umed_vig_hasta?: string;
}

export interface ClsBFEResponse_Zon {
  readonly Zon_Id: number;
  readonly Zon_Ds?: string;
  readonly Zon_vig_desde?: string;
  readonly Zon_vig_hasta?: string;
}

export interface ClsBFE_LastCMP {
  readonly Token?: string;
  readonly Sign?: string;
  readonly Cuit: number;
  readonly Pto_venta: number;
  readonly Tipo_cbte: number;
}

export interface ClsBFE_LastCMP_Response {
  readonly Cbte_nro: number;
  readonly Cbte_fecha?: string;
}

export interface Cotizacion {
  readonly MonId?: string;
  readonly MonCotiz: number;
  readonly FchCotiz?: string;
}

export interface DummyResponse {
  readonly AppServer?: string;
  readonly DbServer?: string;
  readonly AuthServer?: string;
}

export interface Item {
  readonly Pro_codigo_ncm?: string;
  readonly Pro_codigo_sec?: string;
  readonly Pro_ds?: string;
  readonly Pro_qty: number;
  readonly Pro_umed: number;
  readonly Pro_precio_uni: number;
  readonly Imp_bonif: number;
  readonly Imp_total: number;
  readonly Iva_id: number;
}

export interface Opcional {
  readonly Id?: string;
  readonly Valor?: string;
}

/** Bonos fiscales electrónicos. */
export interface Service_wsbfe {
  /** Autoriza un comprobante, devolviendo su CAE correspondiente */
  readonly BFEAuthorize: Write<Omit<BFEAuthorize, 'Auth'>, BFEAuthorizeResponse>;
  /** Recupera los datos completos de un comprobante ya autorizado */
  readonly BFEGetCMP: Query<Omit<BFEGetCMP, 'Auth'>, BFEGetCMPResponseElement>;
  /** Recupera el listado de los tipos de comprobante y su codigo utilizables en servicio de autorizacion */
  readonly BFEGetPARAM_Tipo_doc: Query<Readonly<Record<string, never>>, BFEGetPARAM_Tipo_docResponse>;
  /** Recupera el listado de las alicuotas de IVA y su codigo utilizables en servicio de autorizacion */
  readonly BFEGetPARAM_Tipo_IVA: Query<Readonly<Record<string, never>>, BFEGetPARAM_Tipo_IVAResponse>;
  /** Recupera el listado de los opcionales y su codigo utilizables en servicio de autorizacion */
  readonly BFEGetPARAM_Tipo_Opc: Query<Readonly<Record<string, never>>, BFEGetPARAM_Tipo_OpcResponse>;
  /** Recupera el listado de las alicuotas de IVA y su codigo utilizables en servicio de autorizacion */
  readonly BFEGetPARAM_Zonas: Query<Readonly<Record<string, never>>, BFEGetPARAM_ZonasResponse>;
  /** Recupera el listado de los tipos de comprobante y su codigo utilizables en servicio de autorizacion */
  readonly BFEGetPARAM_Tipo_Cbte: Query<Readonly<Record<string, never>>, BFEGetPARAM_Tipo_CbteResponse>;
  /** Recupera el listado de las unidades de medida y su codigo utilizables en servicio de autorizacion */
  readonly BFEGetPARAM_UMed: Query<Readonly<Record<string, never>>, BFEGetPARAM_UMedResponse>;
  /** Recupera el listado de productos y su codigo utilizables en servicio de autorizacion */
  readonly BFEGetPARAM_NCM: Query<Readonly<Record<string, never>>, BFEGetPARAM_NCMResponse>;
  /** Recupera el listado de monedas y su codigo utilizables en servicio de autorizacion */
  readonly BFEGetPARAM_MON: Query<Readonly<Record<string, never>>, BFEGetPARAM_MONResponse>;
  /** Recupera el ultimos comprobante autorizado */
  readonly BFEGetLast_CMP: Query<
    { readonly Auth: Omit<ClsBFE_LastCMP, 'Cuit' | 'Sign' | 'Token'> },
    BFEGetLast_CMPResponse
  >;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly BFEDummy: Query<BFEDummy, BFEDummyResponse>;
  /** Recupera el ultimo ID y su fecha */
  readonly BFEGetLast_ID: Query<Readonly<Record<string, never>>, BFEGetLast_IDResponse>;
  /** Recupera la cotizacion de la moneda consultada y su fecha */
  readonly BFEGetCotizacion: Query<Omit<BFEGetCotizacion, 'Auth'>, BFEGetCotizacionResponse>;
  /** Recupera la condicion frente al IVA del receptor (para una clase de comprobante determinada o para todos si no se especifica). */
  readonly BFEGetPARAM_CondicionIvaReceptor: Query<
    Omit<BFEGetPARAM_CondicionIvaReceptor, 'auth'>,
    BFEGetPARAM_CondicionIvaReceptorResponse
  >;
}
