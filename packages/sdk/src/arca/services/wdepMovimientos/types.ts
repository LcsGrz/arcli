// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayOfIZPContenedor {
  readonly IZPContenedor?: readonly IZPContenedor[];
}

export interface ArrayOfIZPLineaMercaderia {
  readonly IZPLineaMercaderia?: readonly IZPLineaMercaderia[];
}

export interface ArrayOfSZPContenedor {
  readonly SZPContenedor?: readonly SZPContenedor[];
}

export interface ArrayOfSZPLineaMercaderia {
  readonly SZPLineaMercaderia?: readonly SZPLineaMercaderia[];
}

export interface ArrayOfSZPTitulo {
  readonly SZPTitulo?: readonly SZPTitulo[];
}

export interface ArrayOfWdepBaseContenedor {
  readonly Contenedor?: readonly wdepBaseContenedor[];
}

export interface ArrayOfWdepBaseContenedorDeclaracion {
  readonly DeclaracionContenedor?: readonly wdepBaseContenedorDeclaracion[];
}

export interface ArrayOfWdepBaseContenedorDeclaracionTitulo {
  readonly TituloContenedor?: readonly wdepBaseContenedorDeclaracionTitulo[];
}

export interface ArrayOfWdepBaseDeclaracion {
  readonly Declaracion?: readonly wdepBaseDeclaracion[];
}

export interface ArrayOfWdepBaseLineaMercaderia {
  readonly LineaMercaderia?: readonly wdepBaseLineaMercaderia[];
}

export interface ArrayOfWdepBaseTitulo {
  readonly Titulo?: readonly wdepBaseTitulo[];
}

export interface ArrayOfWdepHojaRuta {
  readonly wdepHojaRuta?: readonly wdepHojaRuta[];
}

export interface ArrayOfWdepListaTitulosPorContenedorItemDecla {
  readonly Declaracion?: readonly wdepListaTitulosPorContenedorItemDecla[];
}

export interface ArrayOfWdepListaTitulosPorContenedorItemTit {
  readonly Titulo?: readonly wdepListaTitulosPorContenedorItemTit[];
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

export interface IZPContenedor {
  readonly IdContenedor?: string;
}

export interface IZPLineaMercaderia {
  readonly NroLinea: number;
  readonly CodEmbalaje?: string;
  readonly TipoEmbalaje?: string;
  readonly LocalizacionEnDeposito?: string;
  readonly CantidadIngresada: number;
  readonly PesoIngresado: number;
  readonly CantidadAveriada: number;
}

export interface Recibo {
  readonly CodErr: number;
  readonly DesError?: string;
  readonly DescAdicErr?: string;
}

export interface RtaWdepListaTitulosPorContenedor {
  readonly Recibo?: Recibo;
  readonly Contenedor?: wdepListaTitulosPorContenedor;
}

export interface RtaWdepListarRutas {
  readonly Recibo?: Recibo;
  readonly ListaRutas?: ArrayOfWdepHojaRuta;
}

export interface RtaWdepSalidas {
  readonly Recibo?: Recibo;
  readonly NroSalida?: string;
}

export interface SZPATA {
  readonly IdATA?: string;
  readonly CuitATA?: string;
}

export interface SZPConductor {
  readonly NombreConductor?: string;
  readonly TipoDocConductor?: string;
  readonly NroDocConductor?: string;
  readonly NroLicConductor?: string;
  readonly TelefonoContacto?: string;
}

export interface SZPContenedor {
  readonly IdContenedor?: string;
  readonly Precintos?: string;
  readonly IdDES?: string;
  readonly CondCtd?: string;
  readonly PesoEgresado: number;
}

export interface SZPLineaMercaderia {
  readonly NroLinea: number;
  readonly CodEmbalaje?: string;
  readonly TipoEmbalaje?: string;
  readonly CantidadEgresada: number;
  readonly PesoEgresado: number;
}

export interface SZPPortador {
  readonly NombrePortador?: string;
  readonly TipoDocPortador?: string;
  readonly NroDocPortador?: string;
}

export interface SZPSalida {
  readonly IdDeclaracion?: string;
  readonly Ruta?: string;
  readonly Custodio?: string;
  readonly CierreSalida?: string;
  readonly TipNumSal: SZPTipNumSal;
  readonly SalidaAnulada: SZPSalidaAnulada;
  readonly IdTemporalSinTransformacion?: string;
  readonly IdTemporalConTransformacion?: string;
  readonly NomMedioTransporte?: string;
  readonly LotDestinoTransito?: string;
  readonly ATA: SZPATA;
  readonly Transportista: SZPTransportista;
  readonly Transporte: SZPTransporte;
  readonly Precintos?: string;
  readonly Conductor: SZPConductor;
  readonly Portador: SZPPortador;
}

export interface SZPSalidaAnulada {
  readonly NroSalidaReemplazada?: string;
  readonly Observaciones?: string;
}

export interface SZPTipNumSal {
  readonly TipoSalida?: string;
  readonly NroSalida?: string;
}

export interface SZPTitulo {
  readonly IdTitulo?: string;
  readonly LineasMercaderia?: ArrayOfSZPLineaMercaderia;
  readonly Contenedores?: ArrayOfSZPContenedor;
}

export interface SZPTransporte {
  readonly MedioTransporte?: string;
  readonly PaisMedioTransporte?: string;
  readonly DominioCamion?: string;
  readonly IdPEMACamion?: string;
  readonly PaisAcoplado?: string;
  readonly DominioAcoplado?: string;
  readonly IdPEMAAcoplado?: string;
  readonly DominioOtro?: string;
}

export interface SZPTransportista {
  readonly NombreTransportista?: string;
  readonly PaisTransportista?: string;
  readonly CuitTransportista?: string;
}

export interface WdepIngresos {
  readonly argAutentica?: Autenticacion;
  readonly argwdepIngresos?: argIngresoEntrada;
}

export interface WdepIngresosResponse {
  readonly WdepIngresosResult?: Recibo;
}

export interface WdepListaTitulosPorContenedor {
  readonly argAutentica?: Autenticacion;
  readonly argwdepListaTitulosPorContenedor?: argListaTitulosPorContenedor;
}

export interface WdepListaTitulosPorContenedorResponse {
  readonly WdepListaTitulosPorContenedorResult?: RtaWdepListaTitulosPorContenedor;
}

export interface WdepListarRutas {
  readonly argAutentica?: Autenticacion;
  readonly argwdepListarRutas?: argListarRutas;
}

export interface WdepListarRutasResponse {
  readonly WdepListarRutasResult?: RtaWdepListarRutas;
}

export interface WdepSalidas {
  readonly argAutentica?: Autenticacion;
  readonly argwdepSalidas?: argSZPEntrada;
}

export interface WdepSalidasPorMT {
  readonly argAutentica?: Autenticacion;
  readonly argwdepSalidas?: argSZPEntradaMT;
}

export interface WdepSalidasPorMTResponse {
  readonly WdepSalidasPorMTResult?: RtaWdepSalidas;
}

export interface WdepSalidasResponse {
  readonly WdepSalidasResult?: RtaWdepSalidas;
}

export interface WsDummyResponse {
  readonly appserver?: string;
  readonly dbserver?: string;
  readonly authserver?: string;
}

export interface argIngresoEntrada {
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly AduanaDestino?: string;
  readonly LugarOperativoDestino?: string;
  readonly NroTransaccion: number;
  readonly Carga?: wdepIngresoEntrada;
}

export interface argListaTitulosPorContenedor {
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly IdContenedor?: string;
}

export interface argListarRutas {
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly AduanaDestino?: string;
  readonly LugarOperativoDestino?: string;
}

export interface argSZPEntrada {
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly AduanaDestino?: string;
  readonly LugarOperativoDestino?: string;
  readonly NroTransaccion: number;
  readonly Carga?: wdepSZPEntrada;
}

export interface argSZPEntradaMT {
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly AduanaDestino?: string;
  readonly LugarOperativoDestino?: string;
  readonly NroTransaccion: number;
  readonly Carga?: wdepSZPEntradaMT;
}

export interface wdepBaseAta {
  readonly CuitATA?: string;
}

export interface wdepBaseConductor {
  readonly NombreConductor?: string;
  readonly TipoDocConductor?: string;
  readonly NroDocConductor?: string;
  readonly NroLicConductor?: string;
  readonly TelefonoContacto?: string;
}

export interface wdepBaseContenedor {
  readonly IdContenedor?: string;
  readonly Precintos?: string;
  readonly PesoEgresado: number;
  readonly Declaraciones?: ArrayOfWdepBaseContenedorDeclaracion;
}

export interface wdepBaseContenedorDeclaracion {
  readonly IdDeclaracion?: string;
  readonly Titulos?: ArrayOfWdepBaseContenedorDeclaracionTitulo;
}

export interface wdepBaseContenedorDeclaracionTitulo {
  readonly IdTitulo?: string;
  readonly Peso: number;
}

export interface wdepBaseDeclaracion {
  readonly IdDeclaracion?: string;
  readonly Titulos?: ArrayOfWdepBaseTitulo;
}

export interface wdepBaseLineaMercaderia {
  readonly NroLinea: number;
  readonly CodEmbalaje?: string;
  readonly TipoEmbalaje?: string;
  readonly CantidadEgresada: number;
  readonly PesoEgresado: number;
}

export interface wdepBaseSalida {
  readonly Ruta?: string;
  readonly Custodio?: string;
  readonly TipNumSal?: wdepBaseTipNumSal;
  readonly SalidaAnulada?: wdepBaseSalidaAnulada;
  readonly ATA?: wdepBaseAta;
  readonly Transportista?: wdepBaseTransportista;
  readonly Transporte?: wdepBaseTransporte;
  readonly Precintos?: string;
  readonly Conductor?: wdepBaseConductor;
  readonly PesoEgresado: number;
}

export interface wdepBaseSalidaAnulada {
  readonly NroSalidaReemplazada?: string;
  readonly Observaciones?: string;
}

export interface wdepBaseTipNumSal {
  readonly TipoSalida?: string;
  readonly NroSalida?: string;
}

export interface wdepBaseTitulo {
  readonly IdTitulo?: string;
  readonly LineasMercaderia?: ArrayOfWdepBaseLineaMercaderia;
}

export interface wdepBaseTransporte {
  readonly PaisCamion?: string;
  readonly DominioCamion?: string;
  readonly PaisAcoplado?: string;
  readonly DominioAcoplado?: string;
}

export interface wdepBaseTransportista {
  readonly CuitTransportista?: string;
  readonly NombreTransportista?: string;
  readonly PaisTransportista?: string;
}

export interface wdepHojaRuta {
  readonly Codigo?: string;
  readonly Descripcion?: string;
  readonly HojaRuta?: string;
}

export interface wdepIngresoEntrada {
  readonly IdDeposito?: string;
  readonly NomMatMedio?: string;
  readonly IdDeclaracion?: string;
  readonly TituloTransporte?: string;
  readonly NroSalida?: string;
  readonly CierreIngreso?: string;
  readonly CantTotal: number;
  readonly PesoTotal: number;
  readonly ConocimientoEmbarque?: string;
  readonly LineasMercaderia?: ArrayOfIZPLineaMercaderia;
  readonly Contenedores?: ArrayOfIZPContenedor;
}

export interface wdepListaTitulosPorContenedor {
  readonly IdContenedor?: string;
  readonly Declaraciones?: ArrayOfWdepListaTitulosPorContenedorItemDecla;
}

export interface wdepListaTitulosPorContenedorItemDecla {
  readonly IdDeclaracion?: string;
  readonly Titulos?: ArrayOfWdepListaTitulosPorContenedorItemTit;
}

export interface wdepListaTitulosPorContenedorItemTit {
  readonly IdTitulo?: string;
}

export interface wdepSZPEntrada {
  readonly Salida: SZPSalida;
  readonly Titulos?: ArrayOfSZPTitulo;
}

export interface wdepSZPEntradaMT {
  readonly SalidaMT?: wdepBaseSalida;
  readonly CargaSuelta?: ArrayOfWdepBaseDeclaracion;
  readonly Contenedores?: ArrayOfWdepBaseContenedor;
}

/** Aduana: movimientos de depósitos. */
export interface Service_wdepMovimientos {
  /** Ingresos a deposito de importacion/exportacion. Ingreso a zona portuaria de exportacion. */
  readonly WdepIngresos: Write<
    Omit<WdepIngresos, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    WdepIngresosResponse
  >;
  /** Ingresos a deposito de importacion/exportacion. Ingreso a zona portuaria de exportacion. */
  readonly WdepSalidas: Write<
    Omit<WdepSalidas, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    WdepSalidasResponse
  >;
  /** Salida de deposito de importacion/exportacion por Medio de Transporte. */
  readonly WdepSalidasPorMT: Write<
    Omit<WdepSalidasPorMT, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    WdepSalidasPorMTResponse
  >;
  /** Lista de rutas. */
  readonly WdepListarRutas: Query<
    Omit<WdepListarRutas, 'argAutentica'> & { readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'> },
    WdepListarRutasResponse
  >;
  /** Lista de Titulos por Contedor. */
  readonly WdepListaTitulosPorContenedor: Query<
    Omit<WdepListaTitulosPorContenedor, 'argAutentica'> & {
      readonly argAutentica: Omit<Autenticacion, 'Cuit' | 'Sign' | 'Token'>;
    },
    WdepListaTitulosPorContenedorResponse
  >;
  /** Metodo dummy para verificacion de funcionamiento */
  readonly Dummy: Query<Dummy, DummyResponse>;
}
