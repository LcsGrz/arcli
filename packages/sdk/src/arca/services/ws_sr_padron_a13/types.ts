// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface domicilio {
  readonly calle?: string;
  readonly codigoPostal?: string;
  readonly datoAdicional?: string;
  readonly descripcionProvincia?: string;
  readonly direccion?: string;
  readonly estadoDomicilio?: string;
  readonly idProvincia?: number;
  readonly localidad?: string;
  readonly manzana?: string;
  readonly numero?: number;
  readonly oficinaDptoLocal?: string;
  readonly piso?: string;
  readonly sector?: string;
  readonly tipoDatoAdicional?: string;
  readonly tipoDomicilio?: string;
  readonly torre?: string;
}

export type dummy = Readonly<Record<string, never>>;

export interface dummyResponse {
  readonly return?: dummyReturn;
}

export interface dummyReturn {
  readonly appserver?: string;
  readonly authserver?: string;
  readonly dbserver?: string;
}

export interface getIdPersonaListByDocumento {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly documento: string;
}

export interface getIdPersonaListByDocumentoResponse {
  readonly idPersonaListReturn?: idPersonaListReturn;
}

export interface getPersona {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly idPersona: number;
}

export interface getPersonaResponse {
  readonly personaReturn?: personaReturn;
}

export interface getPersonaV2 {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly idPersona: number;
}

export interface getPersonaV2Response {
  readonly personaReturn?: personaReturn;
}

export interface idPersonaListReturn {
  readonly idPersona?: readonly number[];
  readonly metadata?: metadata;
}

export interface metadata {
  readonly fechaHora?: string;
  readonly servidor?: string;
}

export interface persona {
  readonly apellido?: string;
  readonly claveInactivaAsociada?: readonly number[];
  readonly descripcionActividadPrincipal?: string;
  readonly domicilio?: readonly domicilio[];
  readonly estadoClave?: string;
  readonly fechaContratoSocial?: string;
  readonly fechaFallecimiento?: string;
  readonly fechaNacimiento?: string;
  readonly formaJuridica?: string;
  readonly idActividadPrincipal?: number;
  readonly idPersona?: number;
  readonly mesCierre?: number;
  readonly nombre?: string;
  readonly numeroDocumento?: string;
  readonly periodoActividadPrincipal?: number;
  readonly razonSocial?: string;
  readonly tipoClave?: string;
  readonly tipoDocumento?: string;
  readonly tipoPersona?: string;
}

export interface personaReturn {
  readonly metadata?: metadata;
  readonly persona?: persona;
}

/** Padrón, alcance 13. */
export interface Service_ws_sr_padron_a13 {
  readonly dummy: Query<dummy, dummyResponse>;
  readonly getIdPersonaListByDocumento: Query<
    Omit<getIdPersonaListByDocumento, 'cuitRepresentada' | 'sign' | 'token'>,
    getIdPersonaListByDocumentoResponse
  >;
  readonly getPersona: Query<Omit<getPersona, 'cuitRepresentada' | 'sign' | 'token'>, getPersonaResponse>;
  readonly getPersonaV2: Query<Omit<getPersonaV2, 'cuitRepresentada' | 'sign' | 'token'>, getPersonaV2Response>;
}
