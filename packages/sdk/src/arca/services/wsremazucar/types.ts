// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayCodigosDescripcionesStringType {
  readonly codigoDescripcionString: readonly CodigoDescripcionStringType[];
}

export interface ArrayCodigosDescripcionesType {
  readonly codigoDescripcion?: readonly CodigoDescripcionType[];
}

export interface ArrayContingenciasType {
  readonly contingencia: readonly ContingenciaType[];
}

export interface ArrayHistorialRemitoType {
  readonly historialAcciones?: readonly HistorialRemitoType[];
}

export interface ArrayItemsRemitoType {
  readonly remito: readonly RemitoItemReturnType[];
}

export interface ArrayMercaderiaAltaType {
  readonly mercaderia: readonly MercaderiaAltaType[];
}

export interface ArrayMercaderiaContingencia {
  readonly mercaderia: readonly MercaderiaOrdenCantidadType[];
}

export interface ArrayMercaderiaRecibidaType {
  readonly mercaderia: readonly MercaderiaOrdenCantidadType[];
}

export interface ArrayMercaderiasType {
  readonly mercaderia: readonly MercaderiaType[];
}

export interface ArrayPaisesType {
  readonly pais: readonly PaisType[];
}

export interface AuthRequestType {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface AutomotorType {
  readonly codPaisTransportista: number;
  readonly transporteNacional?: TransporteNacionalComplexType;
  readonly transporteExtranjero?: TransporteExtranjeroComplexType;
  readonly dominioVehiculo: string;
  readonly dominioAcoplado?: string;
}

export interface AutorizarRemitoReturnType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface AutorizarRemitoTitularRequestType {
  readonly authRequest: AuthRequestType;
  readonly autorizarRemitoTitular: AutorizarRemitoTitularType;
}

export interface AutorizarRemitoTitularResponseType {
  readonly autorizarRemitoReturn: AutorizarRemitoReturnType;
}

export interface AutorizarRemitoTitularType {
  readonly codigoRemito: number;
  readonly autorizar: 'S' | 'N';
}

export interface CodigoDescripcionStringType {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface CodigoDescripcionType {
  readonly codigo: number;
  readonly descripcion: string;
}

export interface ConductorExtranjeroRequestType {
  readonly cedulaConductor: string;
  readonly nombreConductor: string;
  readonly apellidoConductor: string;
}

export interface ConductorNacionalRequestType {
  readonly cuitConductor: number;
}

export interface ConductorRequestType {
  readonly conductorNacional?: ConductorNacionalRequestType;
  readonly conductorExtranjero?: ConductorExtranjeroRequestType;
}

export interface ConfirmarExportacionMercaderiaRequestType {
  readonly authRequest: AuthRequestType;
  readonly codigoRemito: number;
  readonly arrayMercaderiaRecibida?: ArrayMercaderiaRecibidaType;
  readonly aceptaRecepcion: 'S' | 'N';
  readonly numeroDespacho?: string;
  readonly observacion?: string;
}

export interface ConfirmarRecepcionMercaderiaRequestType {
  readonly authRequest: AuthRequestType;
  readonly codigoRemito: number;
  readonly arrayMercaderiaRecibida?: ArrayMercaderiaRecibidaType;
  readonly aceptaRecepcion: 'S' | 'N';
  readonly observacion?: string;
}

export interface ConfirmarRecepcionMercaderiaResponseType {
  readonly confirmarRecepcionMercaderiaReturn: ConfirmarRecepcionMercaderiaReturnType;
}

export interface ConfirmarRecepcionMercaderiaReturnType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConstarEstadosRemitoResponseType {
  readonly consultarEstadosRemitoReturn: ConsultarEstadosRemitoReturnType;
}

export interface ConsultaRemitosEmisorResponseType {
  readonly consultarRemitosEmisorReturn: ConsultarRemitosReturnType;
}

export interface ConsultarCodigoDescripcionRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarCodigoDescripcionResponseType {
  readonly codigoDescripcionReturn: ConsultarCodigoDescripcionReturnType;
}

export interface ConsultarCodigoDescripcionResponseType2 {
  readonly codigoDescripcionReturn: ConsultarCodigoDescripcionReturnType2;
}

export interface ConsultarCodigoDescripcionReturnType {
  readonly arrayCodigoDescripcion?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
}

export interface ConsultarCodigoDescripcionReturnType2 {
  readonly arrayCodigoDescripcion?: ArrayCodigosDescripcionesStringType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
}

export interface ConsultarCodigosDomicilioRequestType {
  readonly authRequest: AuthRequestType;
  readonly cuitTitularDomicilio: number;
}

export interface ConsultarCodigosDomicilioResponseType {
  readonly consultarCodigosDomicilioReturn: ConsultarCodigosDomicilioReturnType;
}

export interface ConsultarCodigosDomicilioReturnType {
  readonly arrayDomicilios?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarCodigosPaisRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarEstadosRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
}

export interface ConsultarEstadosRemitoReturnType {
  readonly arrayEstadosRemito: ArrayHistorialRemitoType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
}

export interface ConsultarPaisesResponseType {
  readonly consultarCodigosPaisReturn: ConsultarPaisesReturnType;
}

export interface ConsultarPaisesReturnType {
  readonly arrayPaises?: ArrayPaisesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarPuntosEmisionRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarPuntosEmisionResponseType {
  readonly consultarPuntosEmisionReturn: ConsultarPuntosEmisionReturnType;
}

export interface ConsultarPuntosEmisionReturnType {
  readonly arrayPuntosEmision?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito?: number;
  readonly idReqCliente?: number;
  readonly tipoComprobante?: number;
  readonly puntoEmision?: number;
  readonly nroComprobante?: number;
  readonly cuitEmisor?: number;
}

export interface ConsultarRemitoResponseType {
  readonly consultarRemitoReturn: ConsultarRemitoReturnType;
}

export interface ConsultarRemitoReturnType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly remito?: RemitoOutputType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarRemitosEmisorRequestType {
  readonly authRequest: AuthRequestType;
  readonly fechaDesde: string;
  readonly fechaHasta: string;
  readonly estado?: string;
  readonly cuitTitular?: number;
  readonly cuitReceptor?: number;
  readonly tipoComprobante?: number;
  readonly numeroPagina?: number;
}

export interface ConsultarRemitosReceptorRequestType {
  readonly authRequest: AuthRequestType;
  readonly fechaDesde: string;
  readonly fechaHasta: string;
  readonly estado?: 'EMI' | 'ACE' | 'ACP' | 'NAC' | 'CON' | 'NCO';
  readonly cuitEmisor?: number;
  readonly tipoComprobante?: number;
  readonly numeroPagina?: number;
}

export interface ConsultarRemitosReceptorResponseType {
  readonly consultarRemitosReceptorReturn: ConsultarRemitosReturnType;
}

export interface ConsultarRemitosReturnType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
  readonly arrayRemitos?: ArrayItemsRemitoType;
  readonly numeroPagina: number;
  readonly maxPaginas: number;
  readonly maxRegistros: number;
}

export interface ConsultarRemitosTitularRequestType {
  readonly authRequest: AuthRequestType;
  readonly fechaDesde: string;
  readonly fechaHasta: string;
  readonly estado?: string;
  readonly cuitEmisor?: number;
  readonly cuitReceptor?: number;
  readonly tipoComprobante?: number;
  readonly numeroPagina?: number;
}

export interface ConsultarRemitosTitularResponseType {
  readonly consultarRemitosTitularReturn: ConsultarRemitosReturnType;
}

export interface ConsultarTiposComprobanteRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposComprobanteResponseType {
  readonly consultarTiposComprobanteReturn: ConsultarTiposComprobanteReturnType;
}

export interface ConsultarTiposComprobanteReturnType {
  readonly arrayTiposComprobante?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposContingenciaRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposEstadoRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposEstadoResponseType {
  readonly consultarTiposEstadoReturn?: ConsultarTiposEstadoReturnType;
}

export interface ConsultarTiposEstadoReturnType {
  readonly arrayTiposEstado?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ContingenciaType {
  readonly tipoContingencia: number;
  readonly arrayMercaderiaPerdida?: readonly MercaderiaOrdenCantidadType[];
  readonly observaciones: string;
}

export interface ConvalidaRechazoReceptorType {
  readonly codigoRemito: number;
  readonly convalida: 'S' | 'N';
  readonly observaciones?: string;
}

export interface ConvalidarEmisorRequestType {
  readonly authRequest: AuthRequestType;
  readonly convalidaRechazoReceptor: ConvalidaRechazoReceptorType;
}

export interface ConvalidarEmisorResponseType {
  readonly convalidarEmisorReturn: ConvalidarEmisorReturnType;
}

export interface ConvalidarEmisorReturnType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface CorregirConvalidacionEmisorRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
}

export interface DummyResponseType {
  readonly dummyReturn: DummyReturnType;
}

export interface DummyReturnType {
  readonly appserver: string;
  readonly authserver: string;
  readonly dbserver: string;
}

export interface EmitirRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly emitirRemito: EmitirRemitoType;
}

export interface EmitirRemitoResponseType {
  readonly emitirRemitoReturn: RemitoReturnType;
}

export interface EmitirRemitoType {
  readonly codigoRemito: number;
  readonly transporte?: TransporteType;
  readonly fechaInicioViaje?: string;
}

export interface FerroviarioType {
  readonly redOperativa: string;
  readonly cuitOperador: number;
  readonly numeroLocomotora: string;
}

export interface GenerarRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly idReqCliente: number;
  readonly remito: RemitoBaseType;
}

export interface GenerarRemitoResponseType {
  readonly generarRemitoReturn: RemitoReturnType;
}

export interface HistorialRemitoType {
  readonly fecha: string;
  readonly estado: string;
  readonly activo: 'S' | 'N';
}

export interface InformarContingenciaRequest {
  readonly authRequest: AuthRequestType;
  readonly informarContingencia: InformarContingenciaType;
}

export interface InformarContingenciaResponseType {
  readonly informarContingenciaReturn: InformarContingenciaReturnType;
}

export interface InformarContingenciaReturnType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface InformarContingenciaType {
  readonly codigoRemito: number;
  readonly tipoContingencia: number;
  readonly arrayMercaderiaPerdida?: ArrayMercaderiaContingencia;
  readonly observaciones: string;
}

export interface MercaderiaAltaType {
  readonly orden: number;
  readonly anioZafra: number;
  readonly cantidad: number;
  readonly tipoProducto: string;
  readonly unidadMedida: string;
  readonly tipoEmbalaje: string;
}

export interface MercaderiaOrdenCantidadType {
  readonly orden: number;
  readonly cantidad: number;
}

export interface MercaderiaType {
  readonly orden?: number;
  readonly anioZafra: number;
  readonly cantidadEnviada: number;
  readonly cantidadRecibida?: number;
  readonly cantidadPerdida?: number;
  readonly tipoProducto: string;
  readonly unidadMedida: string;
  readonly tipoEmbalaje: string;
}

export interface ModificarConductorRequestType {
  readonly authRequest: AuthRequestType;
  readonly modificarConductor: ModificarConductorType;
}

export interface ModificarConductorResponseType {
  readonly modificarConductorReturn: ModificarConductorReturnType;
}

export interface ModificarConductorReturnType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ModificarConductorType {
  readonly codRemito: number;
  readonly conductor: ConductorRequestType;
  readonly dominioVehiculo?: string;
  readonly dominioAcoplado?: string;
}

export interface PaisType {
  readonly codigo: number;
  readonly cuit: number;
  readonly nombre: string;
  readonly tipoSujeto: string;
}

export interface ReceptorComplexType {
  readonly cuitPaisReceptor: number;
  readonly receptorNacional?: ReceptorNacionalComplexType;
  readonly receptorExtranjero?: ReceptorExtranjeroComplexType;
}

export interface ReceptorExtranjeroComplexType {
  readonly denominacionReceptor: string;
  readonly domicilioReceptor: string;
  readonly cuitDespachante: number;
  readonly codigoAduana: string;
  readonly numeroFactura?: string;
}

export interface ReceptorNacionalComplexType {
  readonly cuitReceptor: number;
  readonly codDomReceptor?: number;
}

export interface RemitoAutorizacionType {
  readonly nroComprobante?: number;
  readonly idTipoComprobante: number;
  readonly codigoAutorizacion?: number;
  readonly fechaEmision?: string;
  readonly fechaVencimiento: string;
}

export interface RemitoBaseType {
  readonly esEntregaMostrador?: 'S' | 'N';
  readonly puntoEmision: number;
  readonly cuitTitularMercaderia?: number;
  readonly tipoTitularMercaderia: 1 | 2 | 3;
  readonly numeroMaquila?: number;
  readonly cuitAutorizadoRetirar?: number;
  readonly receptor: ReceptorComplexType;
  readonly viaje?: ViajeType;
  readonly arrayMercaderias: ArrayMercaderiaAltaType;
  readonly importeCot?: string;
  readonly comentarios?: string;
}

export interface RemitoDatosAutorizacionType {
  readonly codigoRemito?: number;
  readonly nroComprobante?: number;
  readonly idTipoComprobante: number;
  readonly codigoAutorizacion?: number;
  readonly fechaEmision?: string;
  readonly fechaVencimiento: string;
  readonly estado: string;
}

export interface RemitoItemReturnType {
  readonly codigoRemito: number;
  readonly estadoRemito: string;
  readonly puntoEmision: number;
  readonly cuitReceptor?: number;
  readonly cuitTitularMercaderia?: number;
  readonly idTipoComprobante: number;
}

export interface RemitoOutputType {
  readonly codRemito: number;
  readonly idRequest?: number;
  readonly estado: string;
  readonly cuitEmisor: number;
  readonly esEntregaMostrador?: 'S' | 'N';
  readonly puntoEmision: number;
  readonly cuitTitularMercaderia?: number;
  readonly tipoTitularMercaderia: 1 | 2 | 3;
  readonly numeroMaquila?: number;
  readonly cuitProductorContrato?: number;
  readonly cuitAutorizadoRetirar?: number;
  readonly receptor: ReceptorComplexType;
  readonly viaje?: ViajeType;
  readonly arrayMercaderias: ArrayMercaderiasType;
  readonly arrayContingencias?: ArrayContingenciasType;
  readonly datosAutorizacion?: RemitoAutorizacionType;
  readonly importeCot?: string;
  readonly comentarios?: string;
}

export interface RemitoReturnType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly remitoDatosAutorizacion?: RemitoDatosAutorizacionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface TramoComplexType {
  readonly ferroviario?: FerroviarioType;
  readonly automotor?: AutomotorType;
  readonly ducto?: 'S';
}

export interface TransporteExtranjeroComplexType {
  readonly denomTransportista: string;
  readonly idImpositivo: string;
  readonly cedulaConductor: string;
  readonly nombreConductor: string;
  readonly apellidoConductor: string;
}

export interface TransporteNacionalComplexType {
  readonly cuitTransportista: number;
  readonly cuitConductor: number;
}

export interface TransporteType {
  readonly conductor: ConductorRequestType;
  readonly dominioVehiculo: string;
  readonly dominioAcoplado?: string;
}

export interface ViajeType {
  readonly fechaInicioViaje: string;
  readonly kmDistancia?: number;
  readonly tramo: readonly TramoComplexType[];
}

/** Remito electrónico de azúcar. */
export interface Service_wsremazucar {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponseType>;
  /** Metodo que permite generar un remito. */
  readonly generarRemito: Write<Omit<GenerarRemitoRequestType, 'authRequest'>, GenerarRemitoResponseType>;
  /** Metodo que permite emitir un remito a partir del codigo de remit */
  readonly emitirRemito: Write<Omit<EmitirRemitoRequestType, 'authRequest'>, EmitirRemitoResponseType>;
  /** Metodo que permite autorizar o denegar un remito (cuando corresponde autorizacion) por parte del titular/receptor/etc. Cuando se autoriza el remito, y hay cambio de titularidad, informar el nuevo titular en cuitTitularMercaderia */
  readonly autorizarRemitoTitular: Write<
    Omit<AutorizarRemitoTitularRequestType, 'authRequest'>,
    AutorizarRemitoTitularResponseType
  >;
  /** Metodo que permite registrar la recepción de la mercaderia. Puede ser total o parcial */
  readonly confirmarRecepcionMercaderia: Write<
    Omit<ConfirmarRecepcionMercaderiaRequestType, 'authRequest'>,
    ConfirmarRecepcionMercaderiaResponseType
  >;
  /** Metodo que permite modificar un conductor asociado a un remito */
  readonly modificarConductor: Write<
    Omit<ModificarConductorRequestType, 'authRequest'>,
    ModificarConductorResponseType
  >;
  readonly informarContingencia: Write<
    Omit<InformarContingenciaRequest, 'authRequest'>,
    InformarContingenciaResponseType
  >;
  /** Metodo que permite consultar un remito mediante el Codigo de Remito */
  readonly consultarRemito: Query<Omit<ConsultarRemitoRequestType, 'authRequest'>, ConsultarRemitoResponseType>;
  readonly consultarTiposComprobante: Query<Readonly<Record<string, never>>, ConsultarTiposComprobanteResponseType>;
  /** Metodo que permite consultar los tipos de Embalajes dependiendo del tipo de remito a informar */
  readonly consultarTiposEmbalaje: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  /** Metodo que permite obtener los códigos der los domicilios correspondietnes a los depositos que tiene habilitados para operar el cuit informado en cuitTitularDeposit */
  readonly consultarCodigosDomicilio: Query<
    Omit<ConsultarCodigosDomicilioRequestType, 'authRequest'>,
    ConsultarCodigosDomicilioResponseType
  >;
  readonly consultarPaises: Query<Readonly<Record<string, never>>, ConsultarPaisesResponseType>;
  /** Metodo que permite consultar los puntos de Emision habilitados para el Cuit Emisor del tag de autorizacion */
  readonly consultarPuntosEmision: Query<Readonly<Record<string, never>>, ConsultarPuntosEmisionResponseType>;
  readonly consultarTiposEstado: Query<Readonly<Record<string, never>>, ConsultarTiposEstadoResponseType>;
  readonly convalidarEmisor: Write<Omit<ConvalidarEmisorRequestType, 'authRequest'>, ConvalidarEmisorResponseType>;
  readonly consultarUnidadesMedida: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  readonly consultarTiposMercaderia: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  readonly consultarRemitosEmisor: Query<
    Omit<ConsultarRemitosEmisorRequestType, 'authRequest'>,
    ConsultaRemitosEmisorResponseType
  >;
  readonly consultarRemitosTitular: Query<
    Omit<ConsultarRemitosTitularRequestType, 'authRequest'>,
    ConsultarRemitosTitularResponseType
  >;
  readonly consultarRemitosReceptor: Query<
    Omit<ConsultarRemitosReceptorRequestType, 'authRequest'>,
    ConsultarRemitosReceptorResponseType
  >;
  readonly consultarTiposContingencia: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  readonly consultarTiposTitular: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  readonly consultarEstadosRemito: Query<
    Omit<ConsultarEstadosRemitoRequestType, 'authRequest'>,
    ConstarEstadosRemitoResponseType
  >;
  readonly corregirConvalidacionEmisor: Write<
    Omit<CorregirConvalidacionEmisorRequestType, 'authRequest'>,
    ConvalidarEmisorResponseType
  >;
  readonly confirmarExportacionMercaderia: Write<
    Omit<ConfirmarExportacionMercaderiaRequestType, 'authRequest'>,
    ConfirmarRecepcionMercaderiaResponseType
  >;
  readonly consultarAduanas: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  readonly consultarRedesOperativasTrenes: Query<
    Readonly<Record<string, never>>,
    ConsultarCodigoDescripcionResponseType2
  >;
}
