// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface Alarma {
  readonly Id?: string;
  readonly Des?: string;
}

export interface ArrayOfAlarma {
  readonly Alarma?: readonly Alarma[];
}

export interface ArrayOfCoordenada {
  readonly Coordenada?: readonly Coordenada[];
}

export interface ArrayOfString {
  readonly string?: readonly string[];
}

export interface ArrayOfTraslado {
  readonly Traslado?: readonly Traslado[];
}

export interface Coordenada {
  readonly Fecha: string;
  readonly Lat: number;
  readonly Lng: number;
}

export interface DummyResponse {
  readonly appserver?: string;
  readonly dbserver?: string;
  readonly authserver?: string;
}

export interface ListarAlarmas {
  readonly AuthObj?: WSSV_AuthObj;
}

export interface ListarAlarmasResponse {
  readonly ListarAlarmasResult?: WSResponseAlarmas;
}

export interface ListarTraslado {
  readonly AuthObj?: WSSV_AuthObj;
  readonly IdTras?: string;
  readonly IdDES?: string;
}

export interface ListarTrasladoResponse {
  readonly ListarTrasladoResult?: WSResponseDetalleTraslado;
}

export interface ListarTrasladosActivos {
  readonly AuthObj?: WSSV_AuthObj;
}

export interface ListarTrasladosActivosResponse {
  readonly ListarTrasladosActivosResult?: WSResponseTraslados;
}

export interface Reporte {
  readonly AuthObj?: WSSV_AuthObj;
  readonly IdTras?: string;
  readonly IdDES?: string;
  readonly FHDES: string;
  readonly Lat: number;
  readonly Lng: number;
  readonly Alarmas?: ArrayOfString;
}

export interface ReporteResponse {
  readonly ReporteResult?: WSResponseError;
}

export interface Traslado {
  readonly IdTras?: string;
  readonly IdDES?: string;
  readonly IdRuta?: string;
}

export interface TrasladoBegin {
  readonly AuthObj?: WSSV_AuthObj;
  readonly IdTras?: string;
  readonly IdDES?: string;
  readonly IdRuta?: string;
  readonly IdCont?: string;
  readonly IdSalida?: string;
}

export interface TrasladoBeginResponse {
  readonly TrasladoBeginResult?: WSResponseError;
}

export interface TrasladoEnd {
  readonly AuthObj?: WSSV_AuthObj;
  readonly IdTras?: string;
}

export interface TrasladoEndResponse {
  readonly TrasladoEndResult?: WSResponseError;
}

export interface WSError {
  readonly ErrNum: number;
  readonly ErrMsg?: string;
}

export interface WSResponseAlarmas {
  readonly Alarmas?: ArrayOfAlarma;
  readonly RError?: WSError;
}

export interface WSResponseDetalleTraslado {
  readonly Coordenadas?: ArrayOfCoordenada;
  readonly RError?: WSError;
}

export interface WSResponseError {
  readonly RError?: WSError;
}

export interface WSResponseTraslados {
  readonly Traslados?: ArrayOfTraslado;
  readonly RError?: WSError;
}

export interface WSSV_AuthObj {
  readonly Token?: string;
  readonly Sign?: string;
  readonly CUIT: number;
}

export type dummy = Readonly<Record<string, never>>;

export interface dummyResponse {
  readonly dummyResult?: DummyResponse;
}

/** Aduana: seguimiento de vehículos. */
export interface Service_wssv {
  readonly Reporte: Write<Omit<Reporte, 'AuthObj'>, ReporteResponse>;
  readonly ListarAlarmas: Query<Readonly<Record<string, never>>, ListarAlarmasResponse>;
  readonly TrasladoBegin: Write<Omit<TrasladoBegin, 'AuthObj'>, TrasladoBeginResponse>;
  readonly TrasladoEnd: Write<Omit<TrasladoEnd, 'AuthObj'>, TrasladoEndResponse>;
  readonly ListarTrasladosActivos: Query<Readonly<Record<string, never>>, ListarTrasladosActivosResponse>;
  readonly ListarTraslado: Query<Omit<ListarTraslado, 'AuthObj'>, ListarTrasladoResponse>;
  readonly dummy: Query<dummy, dummyResponse>;
}
