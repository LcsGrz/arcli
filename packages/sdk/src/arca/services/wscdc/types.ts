// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface ArrayOfCbteTipo {
  readonly CbteTipo?: readonly CbteTipo[];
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

export interface ArrayOfFacModTipo {
  readonly FacModTipo?: readonly FacModTipo[];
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

export interface CbteTipo {
  readonly Id: number;
  readonly Desc?: string;
}

export interface CbteTipoResponse {
  readonly ResultGet?: ArrayOfCbteTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface CmpAuthRequest {
  readonly Token?: string;
  readonly Sign?: string;
  readonly Cuit: number;
}

export interface CmpDatos {
  readonly CbteModo?: string;
  readonly CuitEmisor: number;
  readonly PtoVta: number;
  readonly CbteTipo: number;
  readonly CbteNro: number;
  readonly CbteFch?: string;
  readonly ImpTotal: number;
  readonly CodAutorizacion?: string;
  readonly DocTipoReceptor?: string;
  readonly DocNroReceptor?: string;
  readonly Opcionales?: ArrayOfOpcional;
}

export interface CmpResponse {
  readonly CmpResp?: CmpDatos;
  readonly Resultado?: string;
  readonly Observaciones?: ArrayOfObs;
  readonly FchProceso?: string;
  readonly Events?: ArrayOfEvt;
  readonly Errors?: ArrayOfErr;
}

export interface ComprobanteConstatar {
  readonly Auth?: CmpAuthRequest;
  readonly CmpReq?: CmpDatos;
}

export interface ComprobanteConstatarResponse {
  readonly ComprobanteConstatarResult?: CmpResponse;
}

export type ComprobanteDummy = Readonly<Record<string, never>>;

export interface ComprobanteDummyResponse {
  readonly ComprobanteDummyResult?: DummyResponse;
}

export interface ComprobantesModalidadConsultar {
  readonly Auth?: CmpAuthRequest;
}

export interface ComprobantesModalidadConsultarResponse {
  readonly ComprobantesModalidadConsultarResult?: FacModTipoResponse;
}

export interface ComprobantesTipoConsultar {
  readonly Auth?: CmpAuthRequest;
}

export interface ComprobantesTipoConsultarResponse {
  readonly ComprobantesTipoConsultarResult?: CbteTipoResponse;
}

export interface DocTipo {
  readonly Id?: string;
  readonly Desc?: string;
}

export interface DocTipoResponse {
  readonly ResultGet?: ArrayOfDocTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface DocumentosTipoConsultar {
  readonly Auth?: CmpAuthRequest;
}

export interface DocumentosTipoConsultarResponse {
  readonly DocumentosTipoConsultarResult?: DocTipoResponse;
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

export interface FacModTipo {
  readonly Cod?: string;
  readonly Desc?: string;
  readonly FchDesde?: string;
  readonly FchHasta?: string;
}

export interface FacModTipoResponse {
  readonly ResultGet?: ArrayOfFacModTipo;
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
}

export interface OpcionalTipoResponse {
  readonly ResultGet?: ArrayOfOpcionalTipo;
  readonly Errors?: ArrayOfErr;
  readonly Events?: ArrayOfEvt;
}

export interface OpcionalesTipoConsultar {
  readonly Auth?: CmpAuthRequest;
}

export interface OpcionalesTipoConsultarResponse {
  readonly OpcionalesTipoConsultarResult?: OpcionalTipoResponse;
}

/** Constatación de comprobantes. */
export interface Service_wscdc {
  /** Determina los modos de facturación habilitados a consultar por este medio. */
  readonly ComprobantesModalidadConsultar: Query<
    Readonly<Record<string, never>>,
    ComprobantesModalidadConsultarResponse
  >;
  /** Recupera los Tipos de Comprobantes habilitados a consultar por este medio. */
  readonly ComprobantesTipoConsultar: Query<Readonly<Record<string, never>>, ComprobantesTipoConsultarResponse>;
  /** Recupera los Tipos de Documentos habilitados a consultar por este medio. */
  readonly DocumentosTipoConsultar: Query<Readonly<Record<string, never>>, DocumentosTipoConsultarResponse>;
  /** Recupera el listado de identificadores para los campos Opcionales */
  readonly OpcionalesTipoConsultar: Query<Readonly<Record<string, never>>, OpcionalesTipoConsultarResponse>;
  /** Constatación de comprobantes de forma electronica */
  readonly ComprobanteConstatar: Query<Omit<ComprobanteConstatar, 'Auth'>, ComprobanteConstatarResponse>;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly ComprobanteDummy: Query<ComprobanteDummy, ComprobanteDummyResponse>;
}
