// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface actividad {
  readonly descripcionActividad?: string;
  readonly idActividad?: number;
  readonly nomenclador?: number;
  readonly orden?: number;
  readonly periodo?: number;
}

export interface categoria {
  readonly descripcionCategoria?: string;
  readonly estado?: string;
  readonly idCategoria?: number;
  readonly idImpuesto?: number;
  readonly periodo?: number;
}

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
  readonly orden?: number;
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

export interface email {
  readonly direccion?: string;
  readonly estado?: string;
  readonly tipoEmail?: string;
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

export interface impuesto {
  readonly descripcionImpuesto?: string;
  readonly diaPeriodo?: number;
  readonly estado?: string;
  readonly ffInscripcion?: string;
  readonly idImpuesto?: number;
  readonly periodo?: number;
}

export interface metadata {
  readonly fechaHora?: string;
  readonly servidor?: string;
}

export interface persona {
  readonly actividad?: readonly actividad[];
  readonly apellido?: string;
  readonly cantidadSociosEmpresaMono?: number;
  readonly categoria?: readonly categoria[];
  readonly claveInactivaAsociada?: readonly number[];
  readonly dependencia?: dependencia;
  readonly domicilio?: readonly domicilio[];
  readonly email?: readonly email[];
  readonly estadoClave?: string;
  readonly fechaContratoSocial?: string;
  readonly fechaFallecimiento?: string;
  readonly fechaInscripcion?: string;
  readonly fechaJubilado?: string;
  readonly fechaNacimiento?: string;
  readonly fechaVencimientoMigracion?: string;
  readonly formaJuridica?: string;
  readonly idPersona?: number;
  readonly impuesto?: readonly impuesto[];
  readonly leyJubilacion?: number;
  readonly localidadInscripcion?: string;
  readonly mesCierre?: number;
  readonly nombre?: string;
  readonly numeroDocumento?: string;
  readonly numeroInscripcion?: string;
  readonly organismoInscripcion?: string;
  readonly organismoOriginante?: string;
  readonly porcentajeCapitalNacional?: number;
  readonly provinciaInscripcion?: string;
  readonly razonSocial?: string;
  readonly regimen?: readonly regimen[];
  readonly relacion?: readonly relacion[];
  readonly sexo?: string;
  readonly telefono?: readonly telefono[];
  readonly tipoClave?: string;
  readonly tipoDocumento?: string;
  readonly tipoOrganismoOriginante?: string;
  readonly tipoPersona?: string;
  readonly tipoResidencia?: string;
}

export interface personaReturn {
  readonly metadata?: metadata;
  readonly persona?: persona;
}

export interface regimen {
  readonly descripcionRegimen?: string;
  readonly diaPeriodo?: number;
  readonly estado?: string;
  readonly idImpuesto?: number;
  readonly idRegimen?: number;
  readonly periodo?: number;
  readonly tipoRegimen?: string;
}

export interface relacion {
  readonly ffRelacion?: string;
  readonly ffVencimiento?: string;
  readonly idPersona?: number;
  readonly idPersonaAsociada?: number;
  readonly subtipoRelacion?: string;
  readonly tipoRelacion?: string;
}

export interface telefono {
  readonly numero?: number;
  readonly tipoLinea?: string;
  readonly tipoTelefono?: string;
}

/** Padrón, alcance 4. */
export interface Service_ws_sr_padron_a4 {
  readonly dummy: Query<dummy, dummyResponse>;
  readonly getPersona: Query<Omit<getPersona, 'cuitRepresentada' | 'sign' | 'token'>, getPersonaResponse>;
}
