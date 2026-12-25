// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayOfClsSEGResponse_CondicionIvaReceptor {
  readonly ClsSEGResponse_CondicionIvaReceptor?: readonly ClsSEGResponse_CondicionIvaReceptor[];
}

export interface ArrayOfClsSEGResponse_Mon {
  readonly ClsSEGResponse_Mon?: readonly ClsSEGResponse_Mon[];
}

export interface ArrayOfClsSEGResponse_Tipo_Cbte {
  readonly ClsSEGResponse_Tipo_Cbte?: readonly ClsSEGResponse_Tipo_Cbte[];
}

export interface ArrayOfClsSEGResponse_Tipo_IVA {
  readonly ClsSEGResponse_Tipo_IVA?: readonly ClsSEGResponse_Tipo_IVA[];
}

export interface ArrayOfClsSEGResponse_Tipo_doc {
  readonly ClsSEGResponse_Tipo_doc?: readonly ClsSEGResponse_Tipo_doc[];
}

export interface ArrayOfItem {
  readonly Item?: readonly Item[];
}

export interface ClsSEGAuthRequest {
  readonly Token?: string;
  readonly Sign?: string;
  readonly Cuit: number;
}

export interface ClsSEGErr {
  readonly ErrCode: number;
  readonly ErrMsg?: string;
}

export interface ClsSEGEvents {
  readonly EventCode: number;
  readonly EventMsg?: string;
}

export interface ClsSEGGetCMP {
  readonly Tipo_cbte: number;
  readonly Punto_vta: number;
  readonly Cbte_nro: number;
}

export interface ClsSEGGetCMPR {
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
  readonly Imp_otrib_prov: number;
  readonly Fecha_cbte_orig?: string;
  readonly Fecha_cbte_cae?: string;
  readonly Fch_venc_Cae?: string;
  readonly Cae?: string;
  readonly Resultado?: string;
  readonly Obs?: string;
  readonly CanMisMonExt?: string;
  readonly CondicionIVAReceptorId?: number;
  readonly Items?: ArrayOfItem;
}

export interface ClsSEGOutAuthorize {
  readonly Id: number;
  readonly Cuit: number;
  readonly Cae?: string;
  readonly Fch_venc_Cae?: string;
  readonly Fch_cbte?: string;
  readonly Resultado?: string;
  readonly Reproceso?: string;
  readonly Obs?: string;
}

export interface ClsSEGRequest {
  readonly Id: number;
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
  readonly Imp_moneda_ctz?: number;
  readonly Imp_otrib_prov: number;
  readonly Fecha_cbte?: string;
  readonly CanMisMonExt?: string;
  readonly CondicionIVAReceptorId?: number;
  readonly Items?: ArrayOfItem;
}

export interface ClsSEGResponse_CondicionIvaReceptor {
  readonly Id: number;
  readonly Desc?: string;
  readonly Cmp_Clase?: string;
}

export interface ClsSEGResponse_Ctz {
  readonly MonId?: string;
  readonly MonCotiz: number;
  readonly FchCotiz?: string;
}

export interface ClsSEGResponse_LastID {
  readonly Id: number;
}

export interface ClsSEGResponse_Mon {
  readonly Mon_Id?: string;
  readonly Mon_Ds?: string;
  readonly Mon_vig_desde?: string;
  readonly Mon_vig_hasta?: string;
}

export interface ClsSEGResponse_Tipo_Cbte {
  readonly Cbte_Id: number;
  readonly Cbte_Ds?: string;
  readonly Cbte_vig_desde?: string;
  readonly Cbte_vig_hasta?: string;
}

export interface ClsSEGResponse_Tipo_IVA {
  readonly IVA_Id: number;
  readonly IVA_Ds?: string;
  readonly IVA_vig_desde?: string;
  readonly IVA_vig_hasta?: string;
}

export interface ClsSEGResponse_Tipo_doc {
  readonly Doc_Id: number;
  readonly Doc_Ds?: string;
  readonly Doc_vig_desde?: string;
  readonly Doc_vig_hasta?: string;
}

export interface ClsSEG_LastCMP {
  readonly Token?: string;
  readonly Sign?: string;
  readonly Cuit: number;
  readonly Pto_venta: number;
  readonly Tipo_cbte: number;
}

export interface ClsSEG_LastCMP_Response {
  readonly Cbte_nro: number;
  readonly Cbte_fecha?: string;
}

export interface DummyResponse {
  readonly AppServer?: string;
  readonly DbServer?: string;
  readonly AuthServer?: string;
}

export interface Item {
  readonly Poliza?: string;
  readonly Endoso?: string;
  readonly Ds?: string;
  readonly Qty: number;
  readonly Precio_uni: number;
  readonly Imp_bonif: number;
  readonly Imp_total: number;
  readonly Imp_valor_aseg: number;
  readonly Imp_moneda_vaseg?: string;
  readonly Iva_id: number;
}

export interface SEGAuthorize {
  readonly Auth?: ClsSEGAuthRequest;
  readonly Cmp?: ClsSEGRequest;
}

export interface SEGAuthorizeResponse {
  readonly SEGAuthorizeResult?: SEGResponseAuthorize;
}

export type SEGDummy = Readonly<Record<string, never>>;

export interface SEGDummyResponse {
  readonly SEGDummyResult?: DummyResponse;
}

export interface SEGGetCMP {
  readonly Auth?: ClsSEGAuthRequest;
  readonly Cmp?: ClsSEGGetCMP;
}

export interface SEGGetCMPResponse {
  readonly SEGResultGet?: ClsSEGGetCMPR;
  readonly SEGErr?: ClsSEGErr;
  readonly SEGEvents?: ClsSEGEvents;
}

export interface SEGGetCMPResponseElement {
  readonly SEGGetCMPResult?: SEGGetCMPResponse;
}

export interface SEGGetCondicionIvaReceptor {
  readonly Auth?: ClsSEGAuthRequest;
  readonly ClaseCmp?: string;
}

export interface SEGGetCondicionIvaReceptorResponse {
  readonly SEGGetCondicionIvaReceptorResult?: SEGResponse_CondicionIvaReceptor;
}

export interface SEGGetLast_CMP {
  readonly Auth?: ClsSEG_LastCMP;
}

export interface SEGGetLast_CMPResponse {
  readonly SEGGetLast_CMPResult?: SEGResponseLast_CMP;
}

export interface SEGGetLast_ID {
  readonly Auth?: ClsSEGAuthRequest;
}

export interface SEGGetLast_IDResponse {
  readonly SEGGetLast_IDResult?: SEGResponse_LastID;
}

export interface SEGGetPARAM_Ctz {
  readonly auth?: ClsSEGAuthRequest;
  readonly MonId?: string;
  readonly FchCotiz?: string;
}

export interface SEGGetPARAM_CtzResponse {
  readonly SEGGetPARAM_CtzResult?: SEGResponse_Ctz;
}

export interface SEGGetPARAM_MON {
  readonly auth?: ClsSEGAuthRequest;
}

export interface SEGGetPARAM_MONResponse {
  readonly SEGGetPARAM_MONResult?: SEGResponse_Mon;
}

export interface SEGGetPARAM_Tipo_Cbte {
  readonly auth?: ClsSEGAuthRequest;
}

export interface SEGGetPARAM_Tipo_CbteResponse {
  readonly SEGGetPARAM_Tipo_CbteResult?: SEGResponse_Tipo_Cbte;
}

export interface SEGGetPARAM_Tipo_IVA {
  readonly auth?: ClsSEGAuthRequest;
}

export interface SEGGetPARAM_Tipo_IVAResponse {
  readonly SEGGetPARAM_Tipo_IVAResult?: SEGResponse_Tipo_IVA;
}

export interface SEGGetPARAM_Tipo_doc {
  readonly auth?: ClsSEGAuthRequest;
}

export interface SEGGetPARAM_Tipo_docResponse {
  readonly SEGGetPARAM_Tipo_docResult?: SEGResponse_Tipo_doc;
}

export interface SEGResponseAuthorize {
  readonly SEGResultAuth?: ClsSEGOutAuthorize;
  readonly SEGErr?: ClsSEGErr;
  readonly SEGEvents?: ClsSEGEvents;
}

export interface SEGResponseLast_CMP {
  readonly SEGResult_LastCMP?: ClsSEG_LastCMP_Response;
  readonly SEGErr?: ClsSEGErr;
  readonly SEGEvents?: ClsSEGEvents;
}

export interface SEGResponse_CondicionIvaReceptor {
  readonly SEGResultGet?: ArrayOfClsSEGResponse_CondicionIvaReceptor;
  readonly SEGErr?: ClsSEGErr;
  readonly SEGEvents?: ClsSEGEvents;
}

export interface SEGResponse_Ctz {
  readonly SEGResultGet?: ClsSEGResponse_Ctz;
  readonly SEGErr?: ClsSEGErr;
  readonly SEGEvents?: ClsSEGEvents;
}

export interface SEGResponse_LastID {
  readonly SEGResultGet?: ClsSEGResponse_LastID;
  readonly SEGErr?: ClsSEGErr;
  readonly SEGEvents?: ClsSEGEvents;
}

export interface SEGResponse_Mon {
  readonly SEGResultGet?: ArrayOfClsSEGResponse_Mon;
  readonly SEGErr?: ClsSEGErr;
  readonly SEGEvents?: ClsSEGEvents;
}

export interface SEGResponse_Tipo_Cbte {
  readonly SEGResultGet?: ArrayOfClsSEGResponse_Tipo_Cbte;
  readonly SEGErr?: ClsSEGErr;
  readonly SEGEvents?: ClsSEGEvents;
}

export interface SEGResponse_Tipo_IVA {
  readonly SEGResultGet?: ArrayOfClsSEGResponse_Tipo_IVA;
  readonly SEGErr?: ClsSEGErr;
  readonly SEGEvents?: ClsSEGEvents;
}

export interface SEGResponse_Tipo_doc {
  readonly SEGResultGet?: ArrayOfClsSEGResponse_Tipo_doc;
  readonly SEGErr?: ClsSEGErr;
  readonly SEGEvents?: ClsSEGEvents;
}

/** Seguros de caución. */
export interface Service_wsseg {
  /** Autoriza un comprobante, devolviendo su CAE correspondiente */
  readonly SEGAuthorize: Write<Omit<SEGAuthorize, 'Auth'>, SEGAuthorizeResponse>;
  /** Recupera los datos completos de un comprobante ya autorizado */
  readonly SEGGetCMP: Query<Omit<SEGGetCMP, 'Auth'>, SEGGetCMPResponseElement>;
  /** Recupera el listado de los tipos de comprobante y su codigo utilizables en servicio de autorizacion */
  readonly SEGGetPARAM_Tipo_doc: Query<Readonly<Record<string, never>>, SEGGetPARAM_Tipo_docResponse>;
  /** Recupera el listado de las alicuotas de IVA y su codigo utilizables en servicio de autorizacion */
  readonly SEGGetPARAM_Tipo_IVA: Query<Readonly<Record<string, never>>, SEGGetPARAM_Tipo_IVAResponse>;
  /** Recupera el listado de los tipos de comprobante y su codigo utilizables en servicio de autorizacion */
  readonly SEGGetPARAM_Tipo_Cbte: Query<Readonly<Record<string, never>>, SEGGetPARAM_Tipo_CbteResponse>;
  /** Recupera el listado de monedas y su codigo utilizables en servicio de autorizacion */
  readonly SEGGetPARAM_MON: Query<Readonly<Record<string, never>>, SEGGetPARAM_MONResponse>;
  /** Recupera la cotizacion registrada en el organismo para la moneda y fecha indicadas */
  readonly SEGGetPARAM_Ctz: Query<Omit<SEGGetPARAM_Ctz, 'auth'>, SEGGetPARAM_CtzResponse>;
  /** Recupera el ultimos comprobante autorizado */
  readonly SEGGetLast_CMP: Query<
    { readonly Auth: Omit<ClsSEG_LastCMP, 'Cuit' | 'Sign' | 'Token'> },
    SEGGetLast_CMPResponse
  >;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly SEGDummy: Query<SEGDummy, SEGDummyResponse>;
  /** Recupera el ultimo ID y su fecha */
  readonly SEGGetLast_ID: Query<Readonly<Record<string, never>>, SEGGetLast_IDResponse>;
  /** Recupera la condicion frente al IVA del receptor (para una clase de comprobante determinada o para todos si no se especifica). */
  readonly SEGGetCondicionIvaReceptor: Query<
    Omit<SEGGetCondicionIvaReceptor, 'Auth'>,
    SEGGetCondicionIvaReceptorResponse
  >;
}
