// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface ArrayOfMisAportesCasasParticularesModel {
  readonly Item?: readonly MisAportesCasasParticularesModel[];
}

export interface ArrayOfMisAportesModel {
  readonly Item?: readonly MisAportesModel[];
}

export interface Credencial {
  readonly Token?: string;
  readonly Sign?: string;
  readonly CUITrepresentada: number;
}

export type Dummy = Readonly<Record<string, never>>;

export interface DummyResponse {
  readonly DummyResult?: DummyResponseModel;
}

export interface DummyResponseModel {
  readonly AppServer?: string;
  readonly DBServer?: string;
  readonly AuthServer?: string;
}

export interface InformacionLaboralModel {
  readonly Cuil: number;
  readonly Nombre?: string;
  readonly Apellido?: string;
  readonly CodigoMensaje: number;
  readonly Mensaje?: string;
  readonly MisAportes?: ArrayOfMisAportesModel;
  readonly MisAportesCasasParticulares?: ArrayOfMisAportesCasasParticularesModel;
}

export interface ItemRespuestaEstado {
  readonly Id?: string;
  readonly Codigo: number;
  readonly Descripcion?: string;
}

export interface ItemRespuestaOfInformacionLaboralModel {
  readonly EstadoTransaccion?: ItemRespuestaEstado;
  readonly Datos?: InformacionLaboralModel;
}

export interface MisAportesCasasParticularesModel {
  readonly CodigoMensaje: number;
  readonly Mensaje?: string;
  readonly Cuit?: string;
  readonly RazonSocial?: string;
  readonly ObraSocial?: string;
  readonly FechaInicioRelacionLaboral?: string;
  readonly DomicilioLaboral?: string;
  readonly CategoriaProfesional?: string;
  readonly HorasSemanales?: string;
  readonly ModalidadContratacion?: string;
  readonly AseguradoraDeRiesgosDelTrabajo?: string;
  readonly UltimoPagoRegistrado?: string;
}

export interface MisAportesModel {
  readonly CodigoMensaje: number;
  readonly Mensaje?: string;
  readonly Cuit?: string;
  readonly RazonSocial?: string;
  readonly FechaInicioRelacionLaboral?: string;
  readonly DomicilioLaboral?: string;
  readonly CodigoDomicilioLaboral?: string;
  readonly UltimaVezQueFuisteDeclaradoPorEsteEmpleador?: string;
  readonly ModalidadContratacion?: string;
  readonly EstadoAportesSeguridadSocial?: string;
  readonly EstadoAportesObraSocial?: string;
  readonly EstadoContribucionesObraSocial?: string;
}

export interface ObtenerInformacionLaboral {
  readonly credencial?: Credencial;
  readonly cuil: number;
}

export interface ObtenerInformacionLaboralResponse {
  readonly ObtenerInformacionLaboralResult?: ItemRespuestaOfInformacionLaboralModel;
}

/** Información laboral de un trabajador. */
export interface Service_miargentina_ws {
  /** Prueba del servicio */
  readonly Dummy: Query<Dummy, DummyResponse>;
  /** Obtiene la información laboral dado un CUIL */
  readonly ObtenerInformacionLaboral: Query<
    Omit<ObtenerInformacionLaboral, 'credencial'>,
    ObtenerInformacionLaboralResponse
  >;
}
