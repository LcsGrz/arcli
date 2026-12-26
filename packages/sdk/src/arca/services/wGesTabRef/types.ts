// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query } from '../operation.js';

export interface ArrayOfDatoComplementario {
  readonly DatoComplementario?: readonly DatoComplementario[];
}

export interface ArrayOfDescripcion {
  readonly Descripcion?: readonly Descripcion[];
}

export interface ArrayOfDescripcionCodificacion {
  readonly DescripcionCodificacion?: readonly DescripcionCodificacion[];
}

export interface ArrayOfEmpresa {
  readonly Empresa?: readonly Empresa[];
}

export interface ArrayOfLugarOperativo {
  readonly LugarOperativo?: readonly LugarOperativo[];
}

export interface ArrayOfOpcion {
  readonly Opcion?: readonly Opcion[];
}

export interface ArrayOfPaisAduana {
  readonly PaisAduana?: readonly PaisAduana[];
}

export interface ArrayOfTablaReferencia {
  readonly TablaReferencia?: readonly TablaReferencia[];
}

export interface ArrayOfVigencia {
  readonly Vigencia?: readonly Vigencia[];
}

export interface ArrayOfVigenciaIndicador {
  readonly VigenciaIndicador?: readonly VigenciaIndicador[];
}

export interface Autenticacion {
  readonly Cuit?: string;
  readonly TipoAgente?: string;
  readonly Rol?: string;
  readonly Token: string | null;
  readonly Sign: string | null;
}

export interface ConsultarFechaUltAct {
  readonly Autentica?: Autenticacion;
  readonly IdReferencia?: string;
}

export interface ConsultarFechaUltActResponse {
  readonly ConsultarFechaUltActResult?: FechaUltAct;
}

export interface DatoComplementario {
  readonly Codigo?: string;
  readonly Descripcion?: string;
  readonly VigenciaDesde?: string;
  readonly VigenciaHasta?: string;
  readonly Indicador?: string;
  readonly Formato?: string;
}

export interface DatosComplementarios {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly IdReferencia?: string;
  readonly DatosComplementarios?: ArrayOfDatoComplementario;
}

export interface Descripcion {
  readonly Codigo?: string;
  readonly Descripcion?: string;
}

export interface DescripcionCodificacion {
  readonly Codigo?: string;
  readonly Descripcion?: string;
  readonly CodigoIso?: string;
}

export interface Descripciones {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly IdReferencia?: string;
  readonly Descripciones?: ArrayOfDescripcion;
}

export interface DescripcionesCodificaciones {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly IdReferencia?: string;
  readonly DescripcionesCodificaciones?: ArrayOfDescripcionCodificacion;
}

export interface DocumentosVigentes {
  readonly Autentica?: Autenticacion;
}

export interface DocumentosVigentesResponse {
  readonly DocumentosVigentesResult?: VigenciasIndicador;
}

export type Dummy = Readonly<Record<string, never>>;

export interface DummyResponse {
  readonly DummyResult?: WsDummyResponse;
}

export interface Empresa {
  readonly Cuit?: string;
  readonly RazonSocial?: string;
}

export interface Empresas {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly IdReferencia?: string;
  readonly Empresas?: ArrayOfEmpresa;
}

export interface FechaUltAct {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly Fecha: string;
  readonly IdReferencia?: string;
}

export interface ListaArancel {
  readonly Autentica?: Autenticacion;
  readonly IdReferencia?: string;
}

export interface ListaArancelResponse {
  readonly ListaArancelResult?: Opciones;
}

export interface ListaDatoComplementario {
  readonly Autentica?: Autenticacion;
  readonly IdReferencia?: string;
}

export interface ListaDatoComplementarioResponse {
  readonly ListaDatoComplementarioResult?: DatosComplementarios;
}

export interface ListaDescripcion {
  readonly Autentica?: Autenticacion;
  readonly IdReferencia?: string;
}

export interface ListaDescripcionDecodificacion {
  readonly Autentica?: Autenticacion;
  readonly IdReferencia?: string;
}

export interface ListaDescripcionDecodificacionResponse {
  readonly ListaDescripcionDecodificacionResult?: DescripcionesCodificaciones;
}

export interface ListaDescripcionResponse {
  readonly ListaDescripcionResult?: Descripciones;
}

export interface ListaEmpresas {
  readonly Autentica?: Autenticacion;
  readonly IdReferencia?: string;
}

export interface ListaEmpresasResponse {
  readonly ListaEmpresasResult?: Empresas;
}

export interface ListaLugaresOperativos {
  readonly Autentica?: Autenticacion;
  readonly IdReferencia?: string;
}

export interface ListaLugaresOperativosResponse {
  readonly ListaLugaresOperativosResult?: LugaresOperativos;
}

export interface ListaPaisesAduanas {
  readonly Autentica?: Autenticacion;
  readonly IdReferencia?: string;
}

export interface ListaPaisesAduanasResponse {
  readonly ListaPaisesAduanasResult?: PaisesAduanas;
}

export interface ListaTablasReferencia {
  readonly Autentica?: Autenticacion;
}

export interface ListaTablasReferenciaResponse {
  readonly ListaTablasReferenciaResult?: TablasReferencia;
}

export interface ListaTablasReferenciaServicio {
  readonly Autentica?: Autenticacion;
  readonly IdServicio?: string;
}

export interface ListaTablasReferenciaServicioResponse {
  readonly ListaTablasReferenciaServicioResult?: TablasReferencia;
}

export interface ListaVigencias {
  readonly Autentica?: Autenticacion;
  readonly IdReferencia?: string;
}

export interface ListaVigenciasResponse {
  readonly ListaVigenciasResult?: Vigencias;
}

export interface LugarOperativo {
  readonly Codigo?: string;
  readonly Descripcion?: string;
  readonly VigenciaDesde?: string;
  readonly VigenciaHasta?: string;
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
}

export interface LugaresOperativos {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly IdReferencia?: string;
  readonly LugaresOperativos?: ArrayOfLugarOperativo;
}

export interface Opcion {
  readonly Codigo?: string;
  readonly Descripcion?: string;
  readonly VigenciaDesde?: string;
  readonly VigenciaHasta?: string;
  readonly Opcion?: string;
}

export interface Opciones {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly IdReferencia?: string;
  readonly Opciones?: ArrayOfOpcion;
}

export interface PaisAduana {
  readonly Codigo?: string;
  readonly Descripcion?: string;
  readonly VigenciaDesde?: string;
  readonly VigenciaHasta?: string;
  readonly Pais?: string;
  readonly Aduana?: string;
}

export interface PaisesAduanas {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly IdReferencia?: string;
  readonly PaisesAduanas?: ArrayOfPaisAduana;
}

export interface TablaReferencia {
  readonly IdTabRef?: string;
  readonly TabRefDesc?: string;
  readonly WebMethod?: string;
}

export interface TablasReferencia {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly TablasReferencia?: ArrayOfTablaReferencia;
}

export interface Vigencia {
  readonly Codigo?: string;
  readonly Descripcion?: string;
  readonly VigenciaDesde?: string;
  readonly VigenciaHasta?: string;
}

export interface VigenciaIndicador {
  readonly Codigo?: string;
  readonly Descripcion?: string;
  readonly VigenciaDesde?: string;
  readonly VigenciaHasta?: string;
  readonly Indicador?: string;
}

export interface Vigencias {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly IdReferencia?: string;
  readonly Vigencias?: ArrayOfVigencia;
}

export interface VigenciasIndicador {
  readonly CodError: number;
  readonly InfoAdicional?: string;
  readonly VigenciasIndicador?: ArrayOfVigenciaIndicador;
}

export interface WsDummyResponse {
  readonly appserver?: string;
  readonly dbserver?: string;
  readonly authserver?: string;
}

/** Aduana: tablas de referencia. */
export interface Service_wGesTabRef {
  /** Emite tabla del tipo codigo/descripcion. */
  readonly ListaDescripcion: Query<
    Omit<ListaDescripcion, 'Autentica'> & { readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ListaDescripcionResponse
  >;
  /** Emite tabla del tipo codigo/descripcion/vigencia. */
  readonly ListaVigencias: Query<
    Omit<ListaVigencias, 'Autentica'> & { readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ListaVigenciasResponse
  >;
  /** Emite tabla del tipo codigo/descripcion/vigencia. Solo en testing. */
  readonly DocumentosVigentes: Query<
    { readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    DocumentosVigentesResponse
  >;
  /** Emite tabla del tipo codigo/descripcion/vigencia/pais o aduana. */
  readonly ListaPaisesAduanas: Query<
    Omit<ListaPaisesAduanas, 'Autentica'> & { readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ListaPaisesAduanasResponse
  >;
  /** Emite tabla del tipo cuit/razon social. */
  readonly ListaEmpresas: Query<
    Omit<ListaEmpresas, 'Autentica'> & { readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ListaEmpresasResponse
  >;
  /** Emite tabla del tipo codigo/descripcion/Opcion/vigencia. */
  readonly ListaArancel: Query<
    Omit<ListaArancel, 'Autentica'> & { readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ListaArancelResponse
  >;
  /** Emite tabla del tipo codigo/descripcion/vigencia/aduana/lugar operativo. */
  readonly ListaLugaresOperativos: Query<
    Omit<ListaLugaresOperativos, 'Autentica'> & { readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ListaLugaresOperativosResponse
  >;
  /** Emite tabla del tipo: Tabla de Referencia, Descripcion Tabla Referencia, WebMethod que se debe utilizar para obtener los datos de dicha tabla. */
  readonly ListaTablasReferencia: Query<
    { readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ListaTablasReferenciaResponse
  >;
  /** Para un Id de Servicio, emite tabla del tipo: Tabla de Referencia, Descripcion Tabla Referencia, WebMethod que se debe utilizar para obtener los datos de dicha tabla. */
  readonly ListaTablasReferenciaServicio: Query<
    Omit<ListaTablasReferenciaServicio, 'Autentica'> & {
      readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ListaTablasReferenciaServicioResponse
  >;
  /** Emite tabla del tipo codigo/descripcion/codificacion. */
  readonly ListaDescripcionDecodificacion: Query<
    Omit<ListaDescripcionDecodificacion, 'Autentica'> & {
      readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    ListaDescripcionDecodificacionResponse
  >;
  /** Emite tabla del tipo codigo/descripcion/vigencia/indicador/formato. Solo en testing. */
  readonly ListaDatoComplementario: Query<
    Omit<ListaDatoComplementario, 'Autentica'> & { readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ListaDatoComplementarioResponse
  >;
  /** Retorna la fecha de última actualización de la tabla consultada. */
  readonly ConsultarFechaUltAct: Query<
    Omit<ConsultarFechaUltAct, 'Autentica'> & { readonly Autentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    ConsultarFechaUltActResponse
  >;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly Dummy: Query<Dummy, DummyResponse>;
}
