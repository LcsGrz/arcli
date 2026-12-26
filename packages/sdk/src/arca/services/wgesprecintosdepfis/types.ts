// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayOfEventoPrecinto {
  readonly EventoPrecinto?: readonly EventoPrecinto[];
}

export interface ArrayOfPrecinto {
  readonly Precinto?: readonly Precinto[];
}

export interface ArrayOfPrecintoPendiente {
  readonly PrecintoPendiente?: readonly PrecintoPendiente[];
}

export interface ArrayOfRtaDispositivo {
  readonly Dispositivo?: readonly RtaDispositivo[];
}

export interface ArrayOfString {
  readonly string?: readonly string[];
}

export interface Autenticacion {
  readonly Token: string | null;
  readonly Sign: string | null;
  readonly Cuit?: string;
  readonly TipoAgente?: string;
  readonly Rol?: string;
}

export interface ConsultaCemaPadron {
  readonly argAutentica?: Autenticacion;
  readonly argConsulta?: InConsultaCemaPadron;
}

export interface ConsultaCemaPadronResponse {
  readonly ConsultaCemaPadronResult?: RtaConsultaCemaPadron;
}

export interface ConsultarPrecintos {
  readonly argAutentica?: Autenticacion;
  readonly argConsultaPrecintos?: InConsultaPrecintos;
}

export interface ConsultarPrecintosPendientes {
  readonly argAutentica?: Autenticacion;
}

export interface ConsultarPrecintosPendientesResponse {
  readonly ConsultarPrecintosPendientesResult?: RtaPrecintosPendientes;
}

export interface ConsultarPrecintosResponse {
  readonly ConsultarPrecintosResult?: RtaConsultaPrecintos;
}

export type Dummy = Readonly<Record<string, never>>;

export interface DummyResponse {
  readonly DummyResult?: WsDummyResponse;
}

export interface EventoPrecinto {
  readonly IdPrecinto?: string;
  readonly CodAlarma?: string;
  readonly FechaEvento: string;
}

export interface InConsultaCemaPadron {
  readonly IdPrecinto?: string;
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly EstadoPrecinto?: string;
  readonly EstadoAcepDepo?: string;
}

export interface InConsultaPrecintos {
  readonly IdPrecinto?: string;
  readonly Estado?: string;
}

export interface InInformarEstadoPrecintos {
  readonly EventoPrecintos?: ArrayOfEventoPrecinto;
}

export interface InIniciarMonitoreo {
  readonly IdPrecinto?: ArrayOfString;
}

export interface InPrecinto {
  readonly IdPrecinto?: string;
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
}

export interface InTerminarMonitoreo {
  readonly IdPrecinto?: ArrayOfString;
}

export interface InformarEstadoPrecintos {
  readonly argAutentica?: Autenticacion;
  readonly argInformarEstadoPrecintos?: InInformarEstadoPrecintos;
}

export interface InformarEstadoPrecintosResponse {
  readonly InformarEstadoPrecintosResult?: Recibo;
}

export interface IniciarMonitoreo {
  readonly argAutentica?: Autenticacion;
  readonly argIniciarMonitoreo?: InIniciarMonitoreo;
}

export interface IniciarMonitoreoResponse {
  readonly IniciarMonitoreoResult?: Recibo;
}

export interface NovedadPrecinto {
  readonly argAutentica?: Autenticacion;
  readonly argPrecinto?: InPrecinto;
}

export interface NovedadPrecintoResponse {
  readonly NovedadPrecintoResult?: Recibo;
}

export interface Precinto {
  readonly IdPrecinto?: string;
  readonly Estado?: string;
  readonly CodAlarma?: string;
  readonly FUltEstado: string;
  readonly FUltEvento: string;
}

export interface PrecintoPendiente {
  readonly IdPrecinto?: string;
  readonly Estado?: string;
  readonly FechaEstado: string;
}

export interface Recibo {
  readonly CodErr: number;
  readonly DesError?: string;
  readonly DescAdicErr?: string;
}

export interface RtaConsultaCemaPadron {
  readonly Recibo?: Recibo;
  readonly Dispositivos?: ArrayOfRtaDispositivo;
}

export interface RtaConsultaPrecintos {
  readonly Precintos?: ArrayOfPrecinto;
  readonly Recibo?: Recibo;
}

export interface RtaDispositivo {
  readonly IdPrecinto?: string;
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly EstadoPrecinto?: string;
  readonly FechaEstado: string;
  readonly EstadoAcepDepo?: string;
}

export interface RtaPrecintosPendientes {
  readonly PrecintosPendientes?: ArrayOfPrecintoPendiente;
  readonly Recibo?: Recibo;
}

export interface TerminarMonitoreo {
  readonly argAutentica?: Autenticacion;
  readonly argTerminarMonitoreo?: InTerminarMonitoreo;
}

export interface TerminarMonitoreoResponse {
  readonly TerminarMonitoreoResult?: Recibo;
}

export interface WsDummyResponse {
  readonly appserver?: string;
  readonly dbserver?: string;
  readonly authserver?: string;
}

/** Aduana: precintos electrónicos de depósitos. */
export interface Service_wgesprecintosdepfis {
  /** Consulta de los precintos cuyo estado requiere iniciar o terminar el monitoreo */
  readonly ConsultarPrecintosPendientes: Query<
    { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ConsultarPrecintosPendientesResponse
  >;
  /** Inicio del monitoreo del dispositivo */
  readonly IniciarMonitoreo: Write<
    Omit<IniciarMonitoreo, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    IniciarMonitoreoResponse
  >;
  /** Finalizacion del monitoreo del dispositivo */
  readonly TerminarMonitoreo: Write<
    Omit<TerminarMonitoreo, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    TerminarMonitoreoResponse
  >;
  /** Comunicacion del estado de los precintos que estan siendo monitoreados. */
  readonly InformarEstadoPrecintos: Write<
    Omit<InformarEstadoPrecintos, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    InformarEstadoPrecintosResponse
  >;
  /** Consulta de informacion de los precintos del prestador */
  readonly ConsultarPrecintos: Query<
    Omit<ConsultarPrecintos, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ConsultarPrecintosResponse
  >;
  /** Novedad del Precinto Electronico */
  readonly NovedadPrecinto: Write<
    Omit<NovedadPrecinto, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    NovedadPrecintoResponse
  >;
  /** Consulta el Padron de los Precintos para Puertas de Despositos CEMA */
  readonly ConsultaCemaPadron: Query<
    Omit<ConsultaCemaPadron, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ConsultaCemaPadronResponse
  >;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly Dummy: Query<Dummy, DummyResponse>;
}
