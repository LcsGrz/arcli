// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface actividad {
  readonly descripcionActividad?: string;
  readonly idActividad?: number;
  readonly nomenclador?: number;
  readonly orden?: number;
  readonly periodo?: number;
}

export interface actividadJurisdiccional {
  readonly descripcionActividad?: string;
  readonly idActividadJurisdiccional?: number;
  readonly nomenclador?: number;
  readonly orden?: number;
  readonly periodo?: number;
}

export interface caracterizacion {
  readonly descripcionCaracterizacion?: string;
  readonly fechaSolicitud?: number;
  readonly idCaracterizacion?: number;
  readonly periodo?: number;
}

export interface categoria {
  readonly descripcionCategoria?: string;
  readonly idCategoria?: number;
  readonly idImpuesto?: number;
  readonly periodo?: number;
}

export interface datosGenerales {
  readonly apellido?: string;
  readonly caracterizacion?: readonly caracterizacion[];
  readonly dependencia?: dependencia;
  readonly domicilioFiscal?: domicilio;
  readonly esSucesion?: string;
  readonly estadoClave?: string;
  readonly fechaContratoSocial?: string;
  readonly fechaFallecimiento?: string;
  readonly idPersona?: number;
  readonly mesCierre?: number;
  readonly nombre?: string;
  readonly razonSocial?: string;
  readonly tipoClave?: string;
  readonly tipoPersona?: string;
}

export interface datosMonotributo {
  readonly actividad?: readonly actividad[];
  /** Solo en testing. */
  readonly actividadJurisdiccional?: readonly actividadJurisdiccional[];
  readonly actividadMonotributista?: actividad;
  readonly categoriaMonotributo?: categoria;
  readonly componenteDeSociedad?: readonly relacion[];
  readonly impuesto?: readonly impuesto[];
  /** Solo en testing. */
  readonly jurisdiccion?: readonly jurisdiccion[];
}

export interface datosRegimenGeneral {
  readonly actividad?: readonly actividad[];
  /** Solo en testing. */
  readonly actividadJurisdiccional?: readonly actividadJurisdiccional[];
  readonly categoriaAutonomo?: categoria;
  readonly impuesto?: readonly impuesto[];
  /** Solo en testing. */
  readonly jurisdiccion?: readonly jurisdiccion[];
  readonly regimen?: readonly regimen[];
}

export interface dependencia {
  readonly codPostal?: string;
  readonly descripcionDependencia?: string;
  readonly descripcionProvincia?: string;
  readonly direccion?: string;
  readonly idDependencia?: number;
  readonly idProvincia?: number;
  readonly localidad?: string;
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

export interface errorConstancia {
  readonly apellido?: string;
  readonly error?: readonly string[];
  readonly idPersona?: number;
  readonly nombre?: string;
}

export interface errorMonotributo {
  readonly error?: readonly string[];
  readonly mensaje?: string;
}

export interface errorRegimenGeneral {
  readonly error?: readonly string[];
  readonly mensaje?: string;
}

export interface getPersona {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly idPersona: number;
}

export interface getPersonaList {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly idPersona: readonly number[];
}

export interface getPersonaListResponse {
  readonly personaListReturn?: personaListReturn;
}

export interface getPersonaList_v2 {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly idPersona: readonly number[];
}

export interface getPersonaList_v2Response {
  readonly personaListReturn?: personaListReturn;
}

export interface getPersonaList_v3 {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly idPersona: readonly number[];
}

export interface getPersonaList_v3Response {
  readonly personaListReturn?: personaListReturn;
}

export interface getPersonaResponse {
  readonly personaReturn?: personaReturn;
}

export interface getPersona_v2 {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly idPersona: number;
}

export interface getPersona_v2Response {
  readonly personaReturn?: personaReturn;
}

export interface getPersona_v3 {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
  readonly idPersona: number;
}

export interface getPersona_v3Response {
  readonly personaReturn?: personaReturn;
}

export interface impuesto {
  readonly descripcionImpuesto?: string;
  readonly estadoImpuesto?: string;
  readonly idImpuesto?: number;
  readonly motivo?: string;
  readonly periodo?: number;
}

export interface jurisdiccion {
  readonly descripcionJurisdiccion?: string;
  readonly idJurisdiccion?: number;
  readonly periodoDesde?: number;
}

export interface metadata {
  readonly fechaHora?: string;
  readonly servidor?: string;
}

export interface persona {
  readonly datosGenerales?: datosGenerales;
  readonly datosMonotributo?: datosMonotributo;
  readonly datosRegimenGeneral?: datosRegimenGeneral;
  readonly errorConstancia?: errorConstancia;
  readonly errorMonotributo?: errorMonotributo;
  readonly errorRegimenGeneral?: errorRegimenGeneral;
}

export interface personaListReturn {
  readonly metadata?: metadata;
  readonly persona?: readonly persona[];
}

export interface personaReturn {
  readonly datosGenerales?: datosGenerales;
  readonly datosMonotributo?: datosMonotributo;
  readonly datosRegimenGeneral?: datosRegimenGeneral;
  readonly errorConstancia?: errorConstancia;
  readonly errorMonotributo?: errorMonotributo;
  readonly errorRegimenGeneral?: errorRegimenGeneral;
  readonly metadata?: metadata;
}

export interface regimen {
  readonly descripcionRegimen?: string;
  readonly idImpuesto?: number;
  readonly idRegimen?: number;
  readonly periodo?: number;
  readonly tipoRegimen?: string;
}

export interface relacion {
  readonly apellidoPersonaAsociada?: string;
  readonly ffRelacion?: string;
  readonly ffVencimiento?: string;
  readonly idPersonaAsociada?: number;
  readonly nombrePersonaAsociada?: string;
  readonly razonSocialPersonaAsociada?: string;
  readonly tipoComponente?: string;
}

/** Constancia de inscripción. */
export interface Service_ws_sr_constancia_inscripcion {
  readonly getPersona: Query<Omit<getPersona, 'cuitRepresentada' | 'sign' | 'token'>, getPersonaResponse>;
  readonly getPersonaList: Query<Omit<getPersonaList, 'cuitRepresentada' | 'sign' | 'token'>, getPersonaListResponse>;
  readonly getPersona_v2: Query<Omit<getPersona_v2, 'cuitRepresentada' | 'sign' | 'token'>, getPersona_v2Response>;
  readonly dummy: Query<dummy, dummyResponse>;
  /** Solo en testing. */
  readonly getPersona_v3: Query<Omit<getPersona_v3, 'cuitRepresentada' | 'sign' | 'token'>, getPersona_v3Response>;
  /** Solo en testing. */
  readonly getPersonaList_v3: Query<
    Omit<getPersonaList_v3, 'cuitRepresentada' | 'sign' | 'token'>,
    getPersonaList_v3Response
  >;
  readonly getPersonaList_v2: Query<
    Omit<getPersonaList_v2, 'cuitRepresentada' | 'sign' | 'token'>,
    getPersonaList_v2Response
  >;
}
