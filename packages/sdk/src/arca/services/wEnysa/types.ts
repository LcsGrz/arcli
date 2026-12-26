// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayOfDatosConductor {
  readonly DatosConductor?: readonly DatosConductor[];
}

export interface ArrayOfSeguro {
  readonly Seguro?: readonly Seguro[];
}

export interface Autenticacion {
  readonly tipoAgente?: string;
  readonly usuRol?: string;
  readonly usuAduana?: string;
  readonly lugOper?: string;
  readonly token: string | null;
  readonly firma: string | null;
}

export interface CargaDatosVehiculo {
  readonly autenticacion?: Autenticacion;
  readonly datosVehiculo?: DatosVehiculo;
}

export interface CargaDatosVehiculoResponse {
  readonly CargaDatosVehiculoResult?: MsgError;
}

export interface CargaEventoEntradaSalida {
  readonly autenticacion?: Autenticacion;
  readonly eventoEntradaSalida?: EventoEntradaSalida;
}

export interface CargaEventoEntradaSalidaResponse {
  readonly CargaEventoEntradaSalidaResult?: MsgError;
}

export interface ConsultaDatosVehiculo {
  readonly autenticacion?: Autenticacion;
  readonly anioFormulario?: string;
  readonly tipoTransaccion?: string;
  readonly aduanaFormulario?: string;
  readonly numeroFormulario?: string;
}

export interface ConsultaDatosVehiculoResponse {
  readonly ConsultaDatosVehiculoResult?: DatosVehiculoResponse;
}

export interface DatosAlquiler {
  readonly tipoContrato?: string;
  readonly numeroDocumentoEmpresa?: string;
  readonly razonSocialEmpresa?: string;
  readonly domicilioEmpresa?: string;
  readonly tipoDocumentoEmpresa?: string;
  readonly numeroContrato?: string;
  readonly fechaVencimientoContrato?: string;
  readonly DatosConductores?: ArrayOfDatosConductor;
  readonly Seguros?: ArrayOfSeguro;
}

export interface DatosConductor {
  readonly tipoDocumentoConductor?: string;
  readonly numeroDocumentoConductor?: string;
  readonly nacionalidad?: string;
  readonly numeroLicenciaConducir?: string;
  readonly apellidoMaternoConductor?: string;
  readonly apellidoPaternoConductor?: string;
  readonly nombreConductor?: string;
  readonly titular?: string;
}

export interface DatosVehiculo {
  readonly anioFabricacion?: string;
  readonly color?: string;
  readonly aduanaFormulario?: string;
  readonly anioFormulario?: string;
  readonly apellidoMaterno?: string;
  readonly apellidoPaterno?: string;
  readonly arrastreSiNo?: string;
  readonly codigoAduanaMovimiento?: string;
  readonly codigoPais?: string;
  readonly codigoPaisVehiculo?: string;
  readonly codigoResguardo?: string;
  readonly direccion?: string;
  readonly fechaDocumentoAut?: string;
  readonly fechaMovimiento?: string;
  readonly fechaOrigenDocumento?: string;
  readonly fechaVencimiento?: string;
  readonly marca?: string;
  readonly marcaModelo?: string;
  readonly modelo?: string;
  readonly nacionalidad?: string;
  readonly nombres?: string;
  readonly numeroChasis?: string;
  readonly numeroDocumento?: string;
  readonly numeroFormulario?: string;
  readonly numeroMotor?: string;
  readonly observaciones?: string;
  readonly pasajeros: number;
  readonly patente?: string;
  readonly propietario?: string;
  readonly tipoDocumento?: string;
  readonly tipoDocumentoAut?: string;
  readonly tipoVehiculo?: string;
  readonly datosAlquiler?: DatosAlquiler;
}

export interface DatosVehiculoResponse {
  readonly aduanaFormulario?: string;
  readonly anioFormulario?: string;
  readonly datosVehiculo?: DatosVehiculo;
  readonly msgError?: MsgError;
  readonly numeroFormulario?: string;
  readonly tipoTransaccion?: string;
}

export type Dummy = Readonly<Record<string, never>>;

export interface DummyResponse {
  readonly DummyResult?: WsDummyResponse;
}

export interface EventoEntradaSalida {
  readonly aduanaEvento?: string;
  readonly aduanaFormulario?: string;
  readonly anioFormulario?: string;
  readonly codigoAduanaMovimiento?: string;
  readonly codigoPais?: string;
  readonly codigoResguardo?: string;
  readonly fechaCancelacionDocumento?: string;
  readonly fechaEvento?: string;
  readonly fechaMovimiento?: string;
  readonly fechaOrigenDocumento?: string;
  readonly fechaVencimiento?: string;
  readonly numeroDocumento?: string;
  readonly numeroFormulario?: string;
  readonly pasajeros: number;
  readonly patente?: string;
  readonly tipoTransaccion?: string;
}

export type GetVersion = Readonly<Record<string, never>>;

export interface GetVersionResponse {
  readonly GetVersionResult?: string;
}

export interface MsgError {
  readonly codigoError: number;
  readonly descripcion?: string;
  readonly descripcionAdicional?: string;
}

export interface NotificaSalidaObservada {
  readonly autenticacion?: Autenticacion;
  readonly salidaObservada?: SalidaObservada;
}

export interface NotificaSalidaObservadaResponse {
  readonly NotificaSalidaObservadaResult?: MsgError;
}

export interface SalidaObservada {
  readonly codigoAduanaMovimiento?: string;
  readonly codigoResguardo?: string;
  readonly fechaMovimiento?: string;
  readonly codigoPaisVehiculo?: string;
  readonly patente?: string;
}

export interface Seguro {
  readonly numeroSeguro?: string;
  readonly fechaInicio?: string;
  readonly fechaFin?: string;
  readonly razonSocialAseguradora?: string;
}

export interface WsDummyResponse {
  readonly appserver?: string;
  readonly dbserver?: string;
  readonly authserver?: string;
}

/** Aduana: vehículos que entran y salen del país. */
export interface Service_wEnysa {
  /** Envío de datos de un vehículo */
  readonly CargaDatosVehiculo: Write<
    Omit<CargaDatosVehiculo, 'autenticacion'> & { readonly autenticacion: Omit<Autenticacion, 'firma' | 'token'> },
    CargaDatosVehiculoResponse
  >;
  /** Envío de datos de un evento asociado a un vehículo */
  readonly CargaEventoEntradaSalida: Write<
    Omit<CargaEventoEntradaSalida, 'autenticacion'> & {
      readonly autenticacion: Omit<Autenticacion, 'firma' | 'token'>;
    },
    CargaEventoEntradaSalidaResponse
  >;
  /** Envío de datos correspondientes a la salida observada de un vehículo */
  readonly NotificaSalidaObservada: Write<
    Omit<NotificaSalidaObservada, 'autenticacion'> & { readonly autenticacion: Omit<Autenticacion, 'firma' | 'token'> },
    NotificaSalidaObservadaResponse
  >;
  /** Consulta de datos de un vehículo */
  readonly ConsultaDatosVehiculo: Query<
    Omit<ConsultaDatosVehiculo, 'autenticacion'> & { readonly autenticacion: Omit<Autenticacion, 'firma' | 'token'> },
    ConsultaDatosVehiculoResponse
  >;
  /** Obtención de la Versión del Web Service */
  readonly GetVersion: Query<GetVersion, GetVersionResponse>;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly Dummy: Query<Dummy, DummyResponse>;
}
