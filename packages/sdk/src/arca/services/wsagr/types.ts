// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface ArrayOfDetalleCuits {
  readonly DetalleCuits?: readonly DetalleCuits[];
}

export interface ArrayOfWsObs {
  readonly WsObs?: readonly WsObs[];
}

export interface ArrayOfWsResp {
  readonly WsResp?: readonly WsResp[];
}

export interface Auth {
  readonly Token?: string;
  readonly Sign?: string;
  readonly Cuit: number | null;
}

export interface Consulta {
  readonly Auth?: Auth;
  readonly Periodo?: string;
  readonly Cuit?: readonly number[];
}

export interface ConsultaCantCuit {
  readonly Auth?: Auth;
}

export interface ConsultaCantCuitResponse {
  readonly Respuesta?: ResCantCuit;
}

export interface ConsultaCodResp {
  readonly Auth?: Auth;
}

export interface ConsultaCodRespResponse {
  readonly Respuesta?: ResConsultaCodResp;
}

export interface ConsultaCondRet {
  readonly Auth?: Auth;
  readonly Periodo?: string;
  readonly Cuit?: readonly number[];
}

export interface ConsultaCondRetResponse {
  readonly Respuesta?: ResConsultaCondRet;
}

export interface ConsultaHistorica {
  readonly Auth?: Auth;
  readonly Periodo?: string;
  readonly Cuit?: readonly number[];
}

export interface ConsultaHistoricaResponse {
  readonly Respuesta?: ResConsultaHistorica;
}

export interface ConsultaObs {
  readonly Auth?: Auth;
}

export interface ConsultaObsResponse {
  readonly Respuesta?: ResConsultaObs;
}

export interface ConsultaRectificada {
  readonly Auth?: Auth;
  readonly Periodo?: string;
}

export interface ConsultaRectificadaResponse {
  readonly Respuesta?: ResConsultaRectificada;
}

export interface ConsultaResponse {
  readonly Respuesta?: ResConsulta;
}

export interface DetalleCuits {
  readonly Cuit: number | null;
  readonly Pdo?: string;
  readonly Rsp?: string;
  readonly RTran?: string;
  readonly FTran?: string;
  readonly CodObs?: string;
  readonly Err?: WsErrors;
  readonly Evt?: WsEvents;
}

export interface DummyResponse {
  readonly AppServer?: string;
  readonly DbServer?: string;
  readonly AuthServer?: string;
}

export interface ResCantCuit {
  readonly Err?: WsErrors;
  readonly Cantidad: number;
}

export interface ResConsulta {
  readonly Det?: ArrayOfDetalleCuits;
  readonly Err?: WsErrors;
  readonly Evt?: WsEvents;
}

export interface ResConsultaCodResp {
  readonly Err?: WsErrors;
  readonly Evt?: WsEvents;
  readonly Rsp?: ArrayOfWsResp;
}

export interface ResConsultaCondRet {
  readonly Det?: ArrayOfDetalleCuits;
  readonly Err?: WsErrors;
  readonly Evt?: WsEvents;
}

export interface ResConsultaHistorica {
  readonly Det?: ArrayOfDetalleCuits;
  readonly Err?: WsErrors;
  readonly Evt?: WsEvents;
}

export interface ResConsultaObs {
  readonly Err?: WsErrors;
  readonly Evt?: WsEvents;
  readonly Obs?: ArrayOfWsObs;
}

export interface ResConsultaRectificada {
  readonly Det?: ArrayOfDetalleCuits;
  readonly Err?: WsErrors;
  readonly Evt?: WsEvents;
}

export interface WsErrors {
  readonly Code: number;
  readonly Msg?: string;
}

export interface WsEvents {
  readonly Code: number;
  readonly Msg?: string;
}

export interface WsObs {
  readonly Code?: string;
  readonly Msg?: string;
}

export interface WsResp {
  readonly Code?: string;
  readonly Msg?: string;
}

export type dummy = Readonly<Record<string, never>>;

export interface dummyResponse {
  readonly Respuesta?: DummyResponse;
}

/** Situación de un proveedor para retenerle (Reproweb). */
export interface Service_wsagr {
  /** Consulta Puntual */
  readonly Consulta: Query<Omit<Consulta, 'Auth'>, ConsultaResponse>;
  /** Consulta Historica */
  readonly ConsultaHistorica: Query<Omit<ConsultaHistorica, 'Auth'>, ConsultaHistoricaResponse>;
  /** Consulta Rectificada */
  readonly ConsultaRectificada: Query<Omit<ConsultaRectificada, 'Auth'>, ConsultaRectificadaResponse>;
  /** Consulta de condiciones de retencion */
  readonly ConsultaCondRet: Query<Omit<ConsultaCondRet, 'Auth'>, ConsultaCondRetResponse>;
  /** Consulta parametrica que devuelve la lista de codigos de respuesta y su descripcion */
  readonly ConsultaCodResp: Query<Readonly<Record<string, never>>, ConsultaCodRespResponse>;
  /** Consulta parametrica que devuelve la cantidad maxima de cuits que se pueden consultar en un solo request */
  readonly ConsultaCantCuit: Query<Readonly<Record<string, never>>, ConsultaCantCuitResponse>;
  /** Consulta parametrica que devuelve la lista de codigos de observacion y su descripcion */
  readonly ConsultaObs: Query<Readonly<Record<string, never>>, ConsultaObsResponse>;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly dummy: Query<dummy, dummyResponse>;
}
