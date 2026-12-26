// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface ArrayOfLegajo {
  readonly Legajo?: readonly Legajo[];
}

export interface Autenticacion {
  readonly Token: string | null;
  readonly Sign: string | null;
  readonly Cuit?: string;
  readonly TipoAgente?: string;
  readonly Rol?: string;
}

export type Dummy = Readonly<Record<string, never>>;

export interface DummyResponse {
  readonly DummyResult?: WsDummyResponse;
}

export interface InListaEstado {
  readonly CodigoCarpeta?: string;
  readonly NroLegajo?: string;
  readonly Ticket?: string;
  readonly Sigea?: string;
}

export interface InPndListaEndo {
  readonly CuitDeclarante?: string;
  readonly CodigoCarpeta?: string;
  readonly FechaDesde: string;
  readonly FechaHasta: string;
}

export interface Legajo {
  readonly CuitDeclarante?: string;
  readonly DescDeclarante?: string;
  readonly CuitIE?: string;
  readonly DescIE?: string;
  readonly NroLegajo?: string;
  readonly Codigo?: string;
  readonly Ticket?: string;
  readonly ImporteLiq: number;
  readonly FechaOfic: string;
  readonly FechaEndo: string;
  readonly Sigea?: string;
  readonly NroReferencia?: string;
  readonly OptoCambioVia?: string;
}

export interface LegajoEstado {
  readonly NroLegajo?: string;
  readonly Codigo?: string;
  readonly Estado?: string;
  readonly FechaVtoPSAD: string;
  readonly FechaVtoDIGI: string;
  readonly CuitIE?: string;
  readonly DescIE?: string;
  readonly CuitDesp?: string;
  readonly DescDesp?: string;
  readonly Sigea?: string;
}

export interface ListaEstado {
  readonly argAutentica?: Autenticacion;
  readonly argInListaEstado?: InListaEstado;
}

export interface ListaEstadoResponse {
  readonly ListaEstadoResult?: RtaListaEstado;
}

export interface PndListaEndo {
  readonly argAutentica?: Autenticacion;
  readonly argInPndListaEndo?: InPndListaEndo;
}

export interface PndListaEndoResponse {
  readonly PndListaEndoResult?: RtaPndListaEndo;
}

export interface Recibo {
  readonly CodErr: number;
  readonly DescErr?: string;
  readonly DescAdicErr?: string;
}

export interface RtaListaEstado {
  readonly Recibo?: Recibo;
  readonly LegajoEstado?: LegajoEstado;
}

export interface RtaPndListaEndo {
  readonly Recibo?: Recibo;
  readonly Legajos?: ArrayOfLegajo;
}

export interface WsDummyResponse {
  readonly appserver?: string;
  readonly dbserver?: string;
  readonly authserver?: string;
}

/** Aduana: legajos del depositario fiel. */
export interface Service_wconsdepfiel {
  /** Lista de legajos ENDO. */
  readonly PndListaEndo: Query<
    Omit<PndListaEndo, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    PndListaEndoResponse
  >;
  /** Devuelve el Estado del Legajo. */
  readonly ListaEstado: Query<
    Omit<ListaEstado, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ListaEstadoResponse
  >;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly Dummy: Query<Dummy, DummyResponse>;
}
