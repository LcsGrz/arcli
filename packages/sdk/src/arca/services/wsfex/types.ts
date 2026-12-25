// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface Actividad {
  readonly Id: number;
}

export interface ArrayOfActividad {
  readonly Actividad?: readonly Actividad[];
}

export interface ArrayOfClsFEXResponse_ActividadTipo {
  readonly ClsFEXResponse_ActividadTipo?: readonly ClsFEXResponse_ActividadTipo[];
}

export interface ArrayOfClsFEXResponse_Cbte_Tipo {
  readonly ClsFEXResponse_Cbte_Tipo?: readonly ClsFEXResponse_Cbte_Tipo[];
}

export interface ArrayOfClsFEXResponse_DST_cuit {
  readonly ClsFEXResponse_DST_cuit?: readonly ClsFEXResponse_DST_cuit[];
}

export interface ArrayOfClsFEXResponse_DST_pais {
  readonly ClsFEXResponse_DST_pais?: readonly ClsFEXResponse_DST_pais[];
}

export interface ArrayOfClsFEXResponse_Idi {
  readonly ClsFEXResponse_Idi?: readonly ClsFEXResponse_Idi[];
}

export interface ArrayOfClsFEXResponse_Inc {
  readonly ClsFEXResponse_Inc?: readonly ClsFEXResponse_Inc[];
}

export interface ArrayOfClsFEXResponse_Mon {
  readonly ClsFEXResponse_Mon?: readonly ClsFEXResponse_Mon[];
}

export interface ArrayOfClsFEXResponse_Mon_CON_Cotizacion {
  readonly ClsFEXResponse_Mon_CON_Cotizacion?: readonly ClsFEXResponse_Mon_CON_Cotizacion[];
}

export interface ArrayOfClsFEXResponse_Opc {
  readonly ClsFEXResponse_Opc?: readonly ClsFEXResponse_Opc[];
}

export interface ArrayOfClsFEXResponse_PtoVenta {
  readonly ClsFEXResponse_PtoVenta?: readonly ClsFEXResponse_PtoVenta[];
}

export interface ArrayOfClsFEXResponse_Tex {
  readonly ClsFEXResponse_Tex?: readonly ClsFEXResponse_Tex[];
}

export interface ArrayOfClsFEXResponse_UMed {
  readonly ClsFEXResponse_UMed?: readonly ClsFEXResponse_UMed[];
}

export interface ArrayOfCmp_asoc {
  readonly Cmp_asoc?: readonly Cmp_asoc[];
}

export interface ArrayOfItem {
  readonly Item?: readonly Item[];
}

export interface ArrayOfOpcional {
  readonly Opcional?: readonly Opcional[];
}

export interface ArrayOfPermiso {
  readonly Permiso?: readonly Permiso[];
}

export interface ClsFEXAuthRequest {
  readonly Token?: string;
  readonly Sign?: string;
  readonly Cuit: number;
}

export interface ClsFEXErr {
  readonly ErrCode: number;
  readonly ErrMsg?: string;
}

export interface ClsFEXEvents {
  readonly EventCode: number;
  readonly EventMsg?: string;
}

export interface ClsFEXGetCMP {
  readonly Cbte_tipo: number;
  readonly Punto_vta: number;
  readonly Cbte_nro: number;
}

export interface ClsFEXGetCMPR {
  readonly Id: number;
  readonly Fecha_cbte?: string;
  readonly Cbte_tipo: number;
  readonly Punto_vta: number;
  readonly Cbte_nro: number;
  readonly Tipo_expo: number;
  readonly Permiso_existente?: string;
  readonly Permisos?: ArrayOfPermiso;
  readonly Dst_cmp: number;
  readonly Cliente?: string;
  readonly Cuit_pais_cliente: number;
  readonly Domicilio_cliente?: string;
  readonly Id_impositivo?: string;
  readonly Moneda_Id?: string;
  readonly Moneda_ctz: number;
  readonly CanMisMonExt?: string;
  readonly Obs_comerciales?: string;
  readonly Imp_total: number;
  readonly Obs?: string;
  readonly Cmps_asoc?: ArrayOfCmp_asoc;
  readonly Forma_pago?: string;
  readonly Incoterms?: string;
  readonly Incoterms_Ds?: string;
  readonly Idioma_cbte: number;
  readonly Items?: ArrayOfItem;
  readonly Fecha_cbte_cae?: string;
  readonly Fch_venc_Cae?: string;
  readonly Cae?: string;
  readonly Resultado?: string;
  readonly Motivos_Obs?: string;
  readonly Opcionales?: ArrayOfOpcional;
  readonly Fecha_pago?: string;
  readonly Actividades?: ArrayOfActividad;
}

export interface ClsFEXOutAuthorize {
  readonly Id: number;
  readonly Cuit: number;
  readonly Cbte_tipo: number;
  readonly Punto_vta: number;
  readonly Cbte_nro: number;
  readonly Cae?: string;
  readonly Fch_venc_Cae?: string;
  readonly Fch_cbte?: string;
  readonly Resultado?: string;
  readonly Reproceso?: string;
  readonly Motivos_Obs?: string;
}

export interface ClsFEXRequest {
  readonly Id: number;
  readonly Fecha_cbte?: string;
  readonly Cbte_Tipo: number;
  readonly Punto_vta: number;
  readonly Cbte_nro: number;
  readonly Tipo_expo: number;
  readonly Permiso_existente?: string;
  readonly Permisos?: ArrayOfPermiso;
  readonly Dst_cmp: number;
  readonly Cliente?: string;
  readonly Cuit_pais_cliente: number;
  readonly Domicilio_cliente?: string;
  readonly Id_impositivo?: string;
  readonly Moneda_Id?: string;
  readonly Moneda_ctz?: number;
  readonly CanMisMonExt?: string;
  readonly Obs_comerciales?: string;
  readonly Imp_total: number;
  readonly Obs?: string;
  readonly Cmps_asoc?: ArrayOfCmp_asoc;
  readonly Forma_pago?: string;
  readonly Incoterms?: string;
  readonly Incoterms_Ds?: string;
  readonly Idioma_cbte: number;
  readonly Items?: ArrayOfItem;
  readonly Opcionales?: ArrayOfOpcional;
  readonly Fecha_pago?: string;
  readonly Actividades?: ArrayOfActividad;
}

export interface ClsFEXResponse_ActividadTipo {
  readonly Id: number;
  readonly Orden: number;
  readonly Desc?: string;
}

export interface ClsFEXResponse_Cbte_Tipo {
  readonly Cbte_Id: number;
  readonly Cbte_Ds?: string;
  readonly Cbte_vig_desde?: string;
  readonly Cbte_vig_hasta?: string;
}

export interface ClsFEXResponse_CheckPermiso {
  readonly Status?: string;
}

export interface ClsFEXResponse_Ctz {
  readonly Mon_ctz: number;
  readonly Mon_fecha?: string;
}

export interface ClsFEXResponse_DST_cuit {
  readonly DST_CUIT: number;
  readonly DST_Ds?: string;
}

export interface ClsFEXResponse_DST_pais {
  readonly DST_Codigo?: string;
  readonly DST_Ds?: string;
}

export interface ClsFEXResponse_Idi {
  readonly Idi_Id: number;
  readonly Idi_Ds?: string;
  readonly Idi_vig_desde?: string;
  readonly Idi_vig_hasta?: string;
}

export interface ClsFEXResponse_Inc {
  readonly Inc_Id?: string;
  readonly Inc_Ds?: string;
  readonly Inc_vig_desde?: string;
  readonly Inc_vig_hasta?: string;
}

export interface ClsFEXResponse_LastID {
  readonly Id: number;
}

export interface ClsFEXResponse_Mon {
  readonly Mon_Id?: string;
  readonly Mon_Ds?: string;
  readonly Mon_vig_desde?: string;
  readonly Mon_vig_hasta?: string;
}

export interface ClsFEXResponse_Mon_CON_Cotizacion {
  readonly Mon_Id?: string;
  readonly Mon_Ds?: string;
  readonly Mon_ctz?: string;
  readonly Fecha_ctz?: string;
}

export interface ClsFEXResponse_Opc {
  readonly Opc_Id: number;
  readonly Opc_Ds?: string;
  readonly Opc_vig_desde?: string;
  readonly Opc_vig_hasta?: string;
}

export interface ClsFEXResponse_PtoVenta {
  readonly Pve_Nro: number;
  readonly Pve_Bloqueado?: string;
  readonly Pve_FchBaja?: string;
}

export interface ClsFEXResponse_Tex {
  readonly Tex_Id: number;
  readonly Tex_Ds?: string;
  readonly Tex_vig_desde?: string;
  readonly Tex_vig_hasta?: string;
}

export interface ClsFEXResponse_UMed {
  readonly Umed_Id: number;
  readonly Umed_Ds?: string;
  readonly Umed_vig_desde?: string;
  readonly Umed_vig_hasta?: string;
}

export interface ClsFEX_LastCMP {
  readonly Token?: string;
  readonly Sign?: string;
  readonly Cuit: number;
  readonly Pto_venta: number;
  readonly Cbte_Tipo: number;
}

export interface ClsFEX_LastCMP_Response {
  readonly Cbte_nro: number;
  readonly Cbte_fecha?: string;
}

export interface Cmp_asoc {
  readonly Cbte_tipo: number;
  readonly Cbte_punto_vta: number;
  readonly Cbte_nro: number;
  readonly Cbte_cuit: number;
}

export interface DummyResponse {
  readonly AppServer?: string;
  readonly DbServer?: string;
  readonly AuthServer?: string;
}

export interface FEXAuthorize {
  readonly Auth?: ClsFEXAuthRequest;
  readonly Cmp?: ClsFEXRequest;
}

export interface FEXAuthorizeResponse {
  readonly FEXAuthorizeResult?: FEXResponseAuthorize;
}

export interface FEXCheck_Permiso {
  readonly Auth?: ClsFEXAuthRequest;
  readonly ID_Permiso?: string;
  readonly Dst_merc: number;
}

export interface FEXCheck_PermisoResponse {
  readonly FEXCheck_PermisoResult?: FEXResponse_CheckPermiso;
}

export type FEXDummy = Readonly<Record<string, never>>;

export interface FEXDummyResponse {
  readonly FEXDummyResult?: DummyResponse;
}

export interface FEXGetCMP {
  readonly Auth?: ClsFEXAuthRequest;
  readonly Cmp?: ClsFEXGetCMP;
}

export interface FEXGetCMPResponse {
  readonly FEXResultGet?: ClsFEXGetCMPR;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXGetCMPResponseElement {
  readonly FEXGetCMPResult?: FEXGetCMPResponse;
}

export interface FEXGetLast_CMP {
  readonly Auth?: ClsFEX_LastCMP;
}

export interface FEXGetLast_CMPResponse {
  readonly FEXGetLast_CMPResult?: FEXResponseLast_CMP;
}

export interface FEXGetLast_ID {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetLast_IDResponse {
  readonly FEXGetLast_IDResult?: FEXResponse_LastID;
}

export interface FEXGetPARAM_Actividades {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_ActividadesResponse {
  readonly FEXGetPARAM_ActividadesResult?: FEXResponse_Actividades;
}

export interface FEXGetPARAM_Cbte_Tipo {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_Cbte_TipoResponse {
  readonly FEXGetPARAM_Cbte_TipoResult?: FEXResponse_Cbte_Tipo;
}

export interface FEXGetPARAM_Ctz {
  readonly Auth?: ClsFEXAuthRequest;
  readonly Mon_id?: string;
  readonly FchCotiz?: string;
}

export interface FEXGetPARAM_CtzResponse {
  readonly FEXGetPARAM_CtzResult?: FEXResponse_Ctz;
}

export interface FEXGetPARAM_DST_CUIT {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_DST_CUITResponse {
  readonly FEXGetPARAM_DST_CUITResult?: FEXResponse_DST_cuit;
}

export interface FEXGetPARAM_DST_pais {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_DST_paisResponse {
  readonly FEXGetPARAM_DST_paisResult?: FEXResponse_DST_pais;
}

export interface FEXGetPARAM_Idiomas {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_IdiomasResponse {
  readonly FEXGetPARAM_IdiomasResult?: FEXResponse_Idi;
}

export interface FEXGetPARAM_Incoterms {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_IncotermsResponse {
  readonly FEXGetPARAM_IncotermsResult?: FEXResponse_Inc;
}

export interface FEXGetPARAM_MON {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_MONResponse {
  readonly FEXGetPARAM_MONResult?: FEXResponse_Mon;
}

export interface FEXGetPARAM_MON_CON_COTIZACION {
  readonly Auth?: ClsFEXAuthRequest;
  readonly Fecha_CTZ?: string;
}

export interface FEXGetPARAM_MON_CON_COTIZACIONResponse {
  readonly FEXGetPARAM_MON_CON_COTIZACIONResult?: FEXResponse_Mon_CON_COTIZACION;
}

export interface FEXGetPARAM_Opcionales {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_OpcionalesResponse {
  readonly FEXGetPARAM_OpcionalesResult?: FEXResponse_Opc;
}

export interface FEXGetPARAM_PtoVenta {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_PtoVentaResponse {
  readonly FEXGetPARAM_PtoVentaResult?: FEXResponse_PtoVenta;
}

export interface FEXGetPARAM_Tipo_Expo {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_Tipo_ExpoResponse {
  readonly FEXGetPARAM_Tipo_ExpoResult?: FEXResponse_Tex;
}

export interface FEXGetPARAM_UMed {
  readonly Auth?: ClsFEXAuthRequest;
}

export interface FEXGetPARAM_UMedResponse {
  readonly FEXGetPARAM_UMedResult?: FEXResponse_Umed;
}

export interface FEXResponseAuthorize {
  readonly FEXResultAuth?: ClsFEXOutAuthorize;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponseLast_CMP {
  readonly FEXResult_LastCMP?: ClsFEX_LastCMP_Response;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_Actividades {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_ActividadTipo;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_Cbte_Tipo {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_Cbte_Tipo;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_CheckPermiso {
  readonly FEXResultGet?: ClsFEXResponse_CheckPermiso;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_Ctz {
  readonly FEXResultGet?: ClsFEXResponse_Ctz;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_DST_cuit {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_DST_cuit;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_DST_pais {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_DST_pais;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_Idi {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_Idi;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_Inc {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_Inc;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_LastID {
  readonly FEXResultGet?: ClsFEXResponse_LastID;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_Mon {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_Mon;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_Mon_CON_COTIZACION {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_Mon_CON_Cotizacion;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_Opc {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_Opc;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_PtoVenta {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_PtoVenta;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_Tex {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_Tex;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface FEXResponse_Umed {
  readonly FEXResultGet?: ArrayOfClsFEXResponse_UMed;
  readonly FEXErr?: ClsFEXErr;
  readonly FEXEvents?: ClsFEXEvents;
}

export interface Item {
  readonly Pro_codigo?: string;
  readonly Pro_ds?: string;
  readonly Pro_qty: number;
  readonly Pro_umed: number;
  readonly Pro_precio_uni: number;
  readonly Pro_bonificacion: number;
  readonly Pro_total_item: number;
}

export interface Opcional {
  readonly Id?: string;
  readonly Valor?: string;
}

export interface Permiso {
  readonly Id_permiso?: string;
  readonly Dst_merc: number;
}

/** Factura electrónica de exportación. */
export interface Service_wsfex {
  /** Autoriza un comprobante, devolviendo su CAE correspondiente */
  readonly FEXAuthorize: Write<Omit<FEXAuthorize, 'Auth'>, FEXAuthorizeResponse>;
  /** Recupera los datos completos de un comprobante ya autorizado */
  readonly FEXGetCMP: Query<Omit<FEXGetCMP, 'Auth'>, FEXGetCMPResponseElement>;
  /** Recupera el listado de los tipos de comprobante y su codigo utilizables en servicio de autorizacion */
  readonly FEXGetPARAM_Cbte_Tipo: Query<Readonly<Record<string, never>>, FEXGetPARAM_Cbte_TipoResponse>;
  /** Recupera el listado de los tipos de exportacion y sus codigo utilizables en servicio de autorizacion */
  readonly FEXGetPARAM_Tipo_Expo: Query<Readonly<Record<string, never>>, FEXGetPARAM_Tipo_ExpoResponse>;
  /** Recupera el listado Incoterms utilizables en servicio de autorizacion */
  readonly FEXGetPARAM_Incoterms: Query<Readonly<Record<string, never>>, FEXGetPARAM_IncotermsResponse>;
  /** Recupera el listado de los idiomas y sus codigos utilizables en servicio de autorizacion */
  readonly FEXGetPARAM_Idiomas: Query<Readonly<Record<string, never>>, FEXGetPARAM_IdiomasResponse>;
  /** Recupera el listado de las unidades de medida y su codigo utilizables en servicio de autorizacion */
  readonly FEXGetPARAM_UMed: Query<Readonly<Record<string, never>>, FEXGetPARAM_UMedResponse>;
  /** Recupera el listado de paises */
  readonly FEXGetPARAM_DST_pais: Query<Readonly<Record<string, never>>, FEXGetPARAM_DST_paisResponse>;
  /** Recupera el listado de las cuits de los paises de destinacion */
  readonly FEXGetPARAM_DST_CUIT: Query<Readonly<Record<string, never>>, FEXGetPARAM_DST_CUITResponse>;
  /** Recupera el listado de monedas y su codigo utilizables en servicio de autorizacion */
  readonly FEXGetPARAM_MON: Query<Readonly<Record<string, never>>, FEXGetPARAM_MONResponse>;
  /** Recupera el listado de monedas que tengan cotizacion de ADUANA a una fecha determinada, utilizables en el proceso de autorizacion de comprobantes de servicios */
  readonly FEXGetPARAM_MON_CON_COTIZACION: Query<
    Omit<FEXGetPARAM_MON_CON_COTIZACION, 'Auth'>,
    FEXGetPARAM_MON_CON_COTIZACIONResponse
  >;
  /** Recupera el ultimos comprobante autorizado */
  readonly FEXGetLast_CMP: Query<
    { readonly Auth: Omit<ClsFEX_LastCMP, 'Cuit' | 'Sign' | 'Token'> },
    FEXGetLast_CMPResponse
  >;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly FEXDummy: Query<FEXDummy, FEXDummyResponse>;
  /** Recupera la cotizacion de la moneda consultada y su fecha */
  readonly FEXGetPARAM_Ctz: Query<Omit<FEXGetPARAM_Ctz, 'Auth'>, FEXGetPARAM_CtzResponse>;
  /** Recupera el ultimo ID y su fecha */
  readonly FEXGetLast_ID: Query<Readonly<Record<string, never>>, FEXGetLast_IDResponse>;
  /** Recupera el listado de los puntos de venta registrados para Factura electronica de exportacion - WS y su estado */
  readonly FEXGetPARAM_PtoVenta: Query<Readonly<Record<string, never>>, FEXGetPARAM_PtoVentaResponse>;
  /** Verifica la existencia de la permiso/pais de destinación de embarque ingresado */
  readonly FEXCheck_Permiso: Query<Omit<FEXCheck_Permiso, 'Auth'>, FEXCheck_PermisoResponse>;
  /** Recupera el listado de identificadores para los campos Opcionales */
  readonly FEXGetPARAM_Opcionales: Query<Readonly<Record<string, never>>, FEXGetPARAM_OpcionalesResponse>;
  /** Recupera el listado de las diferentes actividades habilitadas para el emisor */
  readonly FEXGetPARAM_Actividades: Query<Readonly<Record<string, never>>, FEXGetPARAM_ActividadesResponse>;
}
