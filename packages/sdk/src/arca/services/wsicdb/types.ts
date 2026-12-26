// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface Auth {
  readonly token: string;
  readonly sign: string;
  readonly cuit: number;
}

export interface BeneficioRespuesta {
  readonly codigoDescripcion?: CodigoDescripcion;
  readonly norma?: string;
  readonly articulo?: string;
  readonly inciso?: string;
}

export interface CodigoDescripcion {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface ConsultaSolicitudRespuesta {
  readonly cuit?: number;
  readonly cbu?: string;
  readonly codigoBeneficio?: string;
  readonly codigoEstado?: string;
  readonly fechaVigencia?: string;
  readonly errores?: Errores;
}

export interface ConsultarBeneficiosRequest {
  readonly auth: Auth;
}

export interface ConsultarBeneficiosResponse {
  readonly respuesta: ConsultarBeneficiosRespuesta;
}

export interface ConsultarBeneficiosRespuesta {
  readonly beneficio?: readonly BeneficioRespuesta[];
  readonly errores?: Errores;
}

export interface ConsultarEnteExentoLey25413Request {
  readonly auth: Auth;
  readonly solicitud: ConsultarEnteExentoLey25413Solicitud;
}

export interface ConsultarEnteExentoLey25413Response {
  readonly respuesta: ConsultarEnteExentoLey25413Respuesta;
}

export interface ConsultarEnteExentoLey25413Respuesta {
  readonly ente?: EnteExentoLey25413Respuesta;
  readonly errores?: Errores;
}

export interface ConsultarEnteExentoLey25413Solicitud {
  readonly cuitCliente: number;
}

export interface ConsultarEntesExentosLey25413Request {
  readonly auth: Auth;
}

export interface ConsultarEntesExentosLey25413Response {
  readonly respuesta: ConsultarEntesExentosLey25413Respuesta;
}

export interface ConsultarEntesExentosLey25413Respuesta {
  readonly ente?: readonly EnteExentoLey25413Respuesta[];
  readonly errores?: Errores;
}

export interface ConsultarEstadoCuentaPorFechaRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarEstadoCuentaPorFechaSolicitud;
}

export interface ConsultarEstadoCuentaPorFechaResponse {
  readonly respuesta: ConsultarEstadoCuentaPorFechaRespuesta;
}

export interface ConsultarEstadoCuentaPorFechaRespuesta {
  readonly registro?: readonly ConsultaSolicitudRespuesta[];
  readonly errores?: Errores;
}

export interface ConsultarEstadoCuentaPorFechaSolicitud {
  readonly cuitCliente: number;
  readonly cbu: string;
  readonly fecha: string;
}

export interface ConsultarEstadosRequest {
  readonly auth: Auth;
}

export interface ConsultarEstadosResponse {
  readonly respuesta: ConsultarEstadosRespuesta;
}

export interface ConsultarEstadosRespuesta {
  readonly estado?: readonly EstadoRespuesta[];
  readonly errores?: Errores;
}

export interface ConsultarInscriptosRegistroRequest {
  readonly auth: Auth;
}

export interface ConsultarInscriptosRegistroResponse {
  readonly respuesta: ConsultarInscriptosRegistroRespuesta;
}

export interface ConsultarInscriptosRegistroRespuesta {
  readonly registro?: readonly InscriptoRegistroRespuesta[];
  readonly errores?: Errores;
}

export interface ConsultarNovedadesPorFechaRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarNovedadesPorFechaSolicitud;
}

export interface ConsultarNovedadesPorFechaResponse {
  readonly respuesta: ConsultarNovedadesPorFechaRespuesta;
}

export interface ConsultarNovedadesPorFechaRespuesta {
  readonly registro?: readonly ConsultaSolicitudRespuesta[];
  readonly errores?: Errores;
}

export interface ConsultarNovedadesPorFechaSolicitud {
  readonly fecha: string;
}

export interface DummyResponse {
  readonly respuesta: DummyRespuesta;
}

export interface DummyRespuesta {
  readonly appserver?: string;
  readonly authserver?: string;
  readonly dbserver?: string;
}

export interface EnteExentoLey25413Respuesta {
  readonly cuit?: number;
  readonly razonSocial?: string;
}

export interface Errores {
  readonly error?: readonly CodigoDescripcion[];
}

export interface EstadoRespuesta {
  readonly codigoDescripcion?: CodigoDescripcion;
}

export interface InscriptoRegistroRespuesta {
  readonly cuit?: number;
  readonly cbu?: string;
  readonly codBeneficio?: string;
  readonly fechaVigencia?: string;
}

/** Beneficios del impuesto a los débitos y créditos. */
export interface Service_wsicdb {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponse>;
  readonly consultarNovedadesPorFecha: Query<
    Omit<ConsultarNovedadesPorFechaRequest, 'auth'>,
    ConsultarNovedadesPorFechaResponse
  >;
  readonly consultarEstadoCuentaPorFecha: Query<
    Omit<ConsultarEstadoCuentaPorFechaRequest, 'auth'>,
    ConsultarEstadoCuentaPorFechaResponse
  >;
  readonly consultarBeneficios: Query<Readonly<Record<string, never>>, ConsultarBeneficiosResponse>;
  readonly consultarEstados: Query<Readonly<Record<string, never>>, ConsultarEstadosResponse>;
  readonly consultarEnteExentoLey25413: Query<
    Omit<ConsultarEnteExentoLey25413Request, 'auth'>,
    ConsultarEnteExentoLey25413Response
  >;
  readonly consultarInscriptosRegistro: Query<Readonly<Record<string, never>>, ConsultarInscriptosRegistroResponse>;
  readonly consultarEntesExentosLey25413: Query<Readonly<Record<string, never>>, ConsultarEntesExentosLey25413Response>;
}
