// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface dependencia {
  readonly descripcionDependencia?: string;
  readonly idDependencia?: number;
}

export interface domicilio {
  readonly codPostal?: string;
  readonly datoAdicional?: string;
  readonly descripcionProvincia?: string;
  readonly direccion?: string;
  readonly idProvincia?: number;
  readonly localidad?: string;
  readonly tipoDatoAdicional?: string;
  readonly tipoDomicilio?: string;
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

export interface getPersona {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly idPersona: number;
}

export interface getPersonaResponse {
  readonly personaReturn?: personaReturn;
}

export interface metadata {
  readonly fechaHora?: string;
  readonly servidor?: string;
}

export interface persona {
  readonly apellido?: string;
  readonly claveInactivaAsociada?: readonly number[];
  readonly dependencia?: dependencia;
  readonly descripcionActividadPrincipal?: string;
  readonly domicilio?: readonly domicilio[];
  readonly estadoClave?: string;
  readonly idActividadPrincipal?: number;
  readonly idPersona?: number;
  readonly nombre?: string;
  readonly numeroDocumento?: string;
  readonly razonSocial?: string;
  readonly tipoClave?: string;
  readonly tipoDocumento?: string;
  readonly tipoPersona?: string;
}

export interface personaReturn {
  readonly metadata?: metadata;
  readonly persona?: persona;
}

/** Padrón, alcance 10. */
export interface Service_ws_sr_padron_a10 {
  readonly getPersona: Query<Omit<getPersona, 'cuitRepresentada' | 'sign' | 'token'>, getPersonaResponse>;
  readonly dummy: Query<dummy, dummyResponse>;
}
