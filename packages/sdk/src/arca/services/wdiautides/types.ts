// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ActualizaDispositivo {
  readonly argAutentica?: Autenticacion;
  readonly argDispositivo?: InActualizaDispositivo;
}

export interface ActualizaDispositivoResponse {
  readonly ActualizaDispositivoResult?: Recibo;
}

export interface ArrayOfContenedor {
  readonly Contenedor?: readonly Contenedor[];
}

export interface ArrayOfDispositivo {
  readonly Dispositivo?: readonly Dispositivo[];
}

export interface ArrayOfPema {
  readonly Pema?: readonly Pema[];
}

export interface Autenticacion {
  readonly Token: string | null;
  readonly Sign: string | null;
  readonly Cuit?: string;
  readonly TipoAgente?: string;
  readonly Rol?: string;
}

export interface ConsultaContenedor {
  readonly argAutentica?: Autenticacion;
  readonly argContenedor?: InContenedor;
}

export interface ConsultaContenedorResponse {
  readonly ConsultaContenedorResult?: RtaConsultaContenedor;
}

export interface ConsultaDatosATA {
  readonly argAutentica?: Autenticacion;
  readonly argCuitATA?: string;
}

export interface ConsultaDatosATAResponse {
  readonly ConsultaDatosATAResult?: RtaConsultaDatosATA;
}

export interface ConsultaDispositivo {
  readonly argAutentica?: Autenticacion;
  readonly argIdentificadorDispositivo?: string;
}

export interface ConsultaDispositivoResponse {
  readonly ConsultaDispositivoResult?: RtaConsultaDispositivo;
}

export interface ConsultaPemaPadron {
  readonly argAutentica?: Autenticacion;
  readonly argConsultaPemaPadron?: InConsultaPemaPadron;
}

export interface ConsultaPemaPadronResponse {
  readonly ConsultaPemaPadronResult?: RtaConsultaPemaPadron;
}

export interface Contenedor {
  readonly IdentificadorDestinacion?: string;
  readonly IdentificadorDispositivo?: string;
  readonly IdentificadorContenedor?: string;
  readonly EstadoContenedor?: string;
  readonly IdentificadorSalida?: string;
  readonly IdentificadorAduana?: string;
  readonly IndUsaDES?: string;
  readonly CUITPrestador?: string;
  readonly EstadoOperacion?: string;
  readonly FechaEstadoOperacion?: string;
  readonly FechaEstadoContenedor?: string;
}

export interface DatosATA {
  readonly CuitATA?: string;
  readonly CodigoEstado?: string;
  readonly RazonSocial?: string;
}

export interface Dispositivo {
  readonly CuitPrestador?: string;
  readonly IdentificadorDispositivo?: string;
  readonly EstadoOperacion?: string;
  readonly FechaEstadoOperacion?: string;
  readonly IdentificadorDestinacion?: string;
  readonly IdentificadorContenedor?: string;
  readonly IdentificadorAduana?: string;
  readonly IdentificadorSalida?: string;
}

export type Dummy = Readonly<Record<string, never>>;

export interface DummyResponse {
  readonly DummyResult?: WsDummyResponse;
}

export interface InActualizaDispositivo {
  readonly IdentificadorDispositivo?: string;
  readonly IdentificadorDestinacion?: string;
  readonly Contenedor?: string;
  readonly Estado?: string;
  readonly FechaEstado?: string;
}

export interface InConsultaPemaPadron {
  readonly IdentificadorDispositivo?: string;
  readonly EstadoDispositivo?: string;
  readonly TipoDispositivo?: string;
}

export interface InContenedor {
  readonly IdentificadorDestinacion?: string;
  readonly IdentificadorDispositivo?: string;
  readonly IdentificadorContenedor?: string;
  readonly EstadoOperacion?: string;
  readonly AduanaOrigen?: string;
}

export interface InInicioCargaSuelta {
  readonly IdentificadorDispositivo?: string;
  readonly IdentificadorDestinacion?: string;
  readonly PaisPatente?: string;
  readonly Fecha?: string;
}

export interface InNovedadDispositivo {
  readonly IdentificadorDispositivo?: string;
  readonly TipoDispositivo?: string;
  readonly IdentificadorDispositivoInterno?: string;
  readonly ModeloDispositivo?: string;
  readonly Novedad?: string;
  /** Solo en testing. */
  readonly IdentificadorDispositivoSatelital?: string;
  /** Solo en testing. */
  readonly IdentificadorDispositivoNuevo?: string;
}

export interface InicioCargaSuelta {
  readonly argAutentica?: Autenticacion;
  readonly argInicioCargaSuelta?: InInicioCargaSuelta;
}

export interface InicioCargaSueltaResponse {
  readonly InicioCargaSueltaResult?: Recibo;
}

export interface NovedadDispositivo {
  readonly argAutentica?: Autenticacion;
  readonly argNovedadDispositivo?: InNovedadDispositivo;
}

export interface NovedadDispositivoResponse {
  readonly NovedadDispositivoResult?: Recibo;
}

export interface Pema {
  readonly Identificador?: string;
  readonly Tipo?: string;
  readonly Estado?: string;
  readonly FechaEstado: string;
  readonly IdentificadorInterno?: string;
  readonly IdentificadorModelo?: string;
  readonly FechaAlta: string;
  readonly Observaciones?: string;
}

export interface Recibo {
  readonly CodErr: number;
  readonly DesError?: string;
  readonly DescAdicErr?: string;
}

export interface RtaConsultaContenedor {
  readonly Recibo?: Recibo;
  readonly Contenedores?: ArrayOfContenedor;
}

export interface RtaConsultaDatosATA {
  readonly Recibo?: Recibo;
  readonly DatosATA?: DatosATA;
}

export interface RtaConsultaDispositivo {
  readonly Recibo?: Recibo;
  readonly Dispositivos?: ArrayOfDispositivo;
}

export interface RtaConsultaPemaPadron {
  readonly Recibo?: Recibo;
  readonly DispositivosPema?: ArrayOfPema;
}

export interface WsDummyResponse {
  readonly appserver?: string;
  readonly dbserver?: string;
  readonly authserver?: string;
}

/** Aduana: precintos electrónicos de tránsito (PEMA). */
export interface Service_wdiautides {
  /** Consulta de un dispositivo DES. */
  readonly ConsultaDispositivo: Query<
    Omit<ConsultaDispositivo, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ConsultaDispositivoResponse
  >;
  /** Consulta de Contenedores. */
  readonly ConsultaContenedor: Query<
    Omit<ConsultaContenedor, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ConsultaContenedorResponse
  >;
  /** Actualizacion de un dispositivo DES. */
  readonly ActualizaDispositivo: Write<
    Omit<ActualizaDispositivo, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ActualizaDispositivoResponse
  >;
  /** Inicializacion des circuito Carga Suelta. */
  readonly InicioCargaSuelta: Write<
    Omit<InicioCargaSuelta, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    InicioCargaSueltaResponse
  >;
  /** Consulta de Datos de Agentes de Transporte Aduanero (ATA). */
  readonly ConsultaDatosATA: Query<
    Omit<ConsultaDatosATA, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ConsultaDatosATAResponse
  >;
  /** Altas, Bajas y Modificaciones de Dispositivos */
  readonly NovedadDispositivo: Write<
    Omit<NovedadDispositivo, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    NovedadDispositivoResponse
  >;
  /** Consulta del padron de PEMAs */
  readonly ConsultaPemaPadron: Query<
    Omit<ConsultaPemaPadron, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ConsultaPemaPadronResponse
  >;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly Dummy: Query<Dummy, DummyResponse>;
}
