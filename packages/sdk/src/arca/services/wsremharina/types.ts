// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface AnularRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
  readonly observacion?: string;
}

export interface ArrayCodigosDescripcionesStringType {
  readonly codigoDescripcionString: readonly CodigoDescripcionStringType[];
}

export interface ArrayCodigosDescripcionesType {
  readonly codigoDescripcion: readonly CodigoDescripcionType[];
}

export interface ArrayContingenciasType {
  readonly contingencia: readonly ContingenciaType[];
}

export interface ArrayIdStringType {
  readonly identificador: readonly string[];
}

export interface ArrayInfoEstadosRemitoType {
  readonly estados: readonly InfoEstadoRemitoType[];
}

export interface ArrayLeyendasType {
  readonly leyenda: readonly LeyendaType[];
}

export interface ArrayMercaderiaKgType {
  readonly recepcionMercaderia: readonly MercaderiaKgType[];
}

export interface ArrayMercaderiaType {
  readonly mercaderia: readonly MercaderiaType[];
}

export interface ArrayPaisesType {
  readonly pais: readonly PaisType[];
}

export interface ArrayReceptoresType {
  readonly receptores: readonly ReceptoresType[];
}

export interface ArrayRemitosInfoType {
  readonly infoRemito: readonly InfoRemitoType[];
}

export interface AuthRequestType {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface AutomotorType {
  readonly dominioVehiculo: string;
  readonly arrayDominioAcoplado?: ArrayIdStringType;
}

export interface AutorizarRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
  readonly estado: 'A' | 'D';
}

export interface CodigoDescripcionStringType {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface CodigoDescripcionType {
  readonly codigo: number;
  readonly descripcion: string;
}

export interface ConsultarCodigoDescripcionRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarCodigoDescripcionResponseType {
  readonly codigoDescripcionReturn: ConsultarCodigoDescripcionReturnType;
}

export interface ConsultarCodigoDescripcionReturnType {
  readonly arrayCodigoDescripcion?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
}

export interface ConsultarCodigoDescripcionStringResponseType {
  readonly codigoDescripcionReturn: ConsultarCodigoDescripcionStringReturnType;
}

export interface ConsultarCodigoDescripcionStringReturnType {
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

export interface ConsultarEstadosRemitoResponseType {
  readonly estadosRemitoReturn: ConsultarEstadosRemitoReturnType;
}

export interface ConsultarEstadosRemitoReturnType {
  readonly codRemito?: number;
  readonly arrayEstados?: ArrayInfoEstadosRemitoType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarPaisesResponseType {
  readonly consultarCodigosPaisReturn: ConsultarPaisesReturnType;
}

export interface ConsultarPaisesReturnType {
  readonly arrayPaises?: ArrayPaisesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarProvinciasRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarProvinciasResponseType {
  readonly consultarProvinciasReturn: ConsultarProvinciasReturnType;
}

export interface ConsultarProvinciasReturnType {
  readonly arrayProvincias?: ArrayCodigosDescripcionesStringType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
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
  readonly remitoOutput?: RemitoOutputType;
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarRemitosAutorizadorRequestType {
  readonly authRequest: AuthRequestType;
  readonly rolAutorizador: 'TIT' | 'DEP';
  readonly estadoAutorizacion: 'PE' | 'AU' | 'RE';
  readonly rangoFecha?: RangoFechasType;
  readonly cuitEmisor?: number;
  readonly nroPagina?: number;
}

export interface ConsultarRemitosEmisorRequestType {
  readonly authRequest: AuthRequestType;
  readonly rangoFecha: RangoFechasType;
  readonly ptoEmision: number;
  readonly tipoComprobante?: number;
  readonly estado?: string;
  readonly nroPagina?: number;
}

export interface ConsultarRemitosReceptorRequestType {
  readonly authRequest: AuthRequestType;
  readonly estadoRecepcion: 'ACE' | 'ACP' | 'NAC' | 'PEN';
  readonly cuitEmisor?: number;
  readonly rangoFecha?: RangoFechasType;
  readonly nroPagina?: number;
}

export interface ConsultarRemitosResponseType {
  readonly consultarRemitosReturn: ConsultarRemitosReturnType;
}

export interface ConsultarRemitosReturnType {
  readonly arrayRemitos?: ArrayRemitosInfoType;
  readonly nroPagina?: number;
  readonly hayMas?: 'S' | 'N';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarUltimoRemitoEmitidoRequestType {
  readonly authRequest: AuthRequestType;
  readonly tipoComprobante: number;
  readonly puntoEmision: number;
}

export interface ConsultarUltimoRemitoEmitidoResponseType {
  readonly consultarUltimoRemitoReturn: ConsultarRemitoReturnType;
}

export interface ContingenciaType {
  readonly codTipoContingencia: number;
  readonly fecha: string;
  readonly arrayMercaderiaPerdida?: ArrayMercaderiaKgType;
  readonly observacion?: string;
}

export interface DatosAutAFIPType {
  readonly nroRemito: number;
  readonly codAutorizacion: number;
  readonly fechaEmision: string;
  readonly fechaVencimiento: string;
}

export interface DepositarioType {
  readonly tipoDepositario: 'E' | 'I' | 'D';
  readonly cuitDepositario?: number;
  readonly rucaEstDepositario?: number;
  readonly tipoDomOrigen?: 1 | 3;
  readonly codDomOrigen?: number;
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
  readonly codRemito: number;
  readonly viaje?: ViajeType;
}

export interface EmitirRemitoResponseType {
  readonly emitirRemitoReturn: RemitoReturnType;
}

export interface FerroviarioType {
  readonly arrayIdLocomotora: ArrayIdStringType;
  readonly arrayIdVagon: ArrayIdStringType;
}

export interface GenerarRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly idReqCliente: number;
  readonly remito: RemitoBaseType;
}

export interface GenerarRemitoResponseType {
  readonly generarRemitoReturn: RemitoReturnType;
}

export interface InfoEstadoRemitoType {
  readonly estado: string;
  readonly fecha: string;
  readonly cuitUsuario: number;
  readonly cuitDesc: string;
}

export interface InfoRemitoType {
  readonly cuitEmisor: number;
  readonly codRemito: number;
  readonly puntoEmision: number;
  readonly tipoCmp: number;
  readonly nroRemito?: number;
  readonly idReqCliente?: number;
  readonly estadoActual: string;
  readonly fechaOper?: string;
}

export interface InformarContingenciaRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
  readonly contingencia: ContingenciaType;
}

export interface LeyendaType {
  readonly codLeyenda: number;
  readonly descripcion: string;
  readonly grupo: 'EMI' | 'TIT' | 'DEP' | 'DES' | 'OPE' | 'TRA';
}

export interface MercaderiaKgType {
  readonly orden: number;
  readonly pesoNetoKG: number;
}

export interface MercaderiaType {
  readonly orden: number;
  readonly codTipo: number;
  readonly codComer?: string;
  readonly descComer?: string;
  readonly codTipoEmb: number;
  readonly cantidadEmb: number;
  readonly codTipoUnidad: number;
  readonly cantidadUnidad: number;
  readonly pesoNetoKg?: number;
  readonly pesoNetoRecKg?: number;
  readonly pesoNetoPerKg?: number;
  readonly pesoNetoRedKg?: number;
  readonly pesoNetoReiKg?: number;
}

export interface ModificarViajeRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
  readonly viaje: ViajeType;
}

export interface OperacionResponseType {
  readonly operacionReturn: OperacionReturnType;
}

export interface OperacionReturnType {
  readonly codRemito: number;
  readonly resultado: 'A' | 'O' | 'R';
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface PaisType {
  readonly codigo: number;
  readonly cuit: number;
  readonly nombre: string;
  readonly tipoSujeto: string;
}

export interface RangoFechasType {
  readonly fechaDesde: string;
  readonly fechaHasta: string;
}

export interface ReceptorComplexType {
  readonly cuitPaisReceptor: number;
  readonly receptorNacional?: ReceptorNacionalComplexType;
  readonly receptorNacionalNoCateg?: ReceptorNacionalNoCategComplexType;
  readonly receptorExtranjero?: ReceptorExtranjeroComplexType;
}

export interface ReceptorExtranjeroComplexType {
  readonly denominacionReceptor: string;
  readonly domicilioReceptor: string;
  readonly cuitDespachante: number;
  readonly codigoAduana: string;
}

export interface ReceptorNacionalComplexType {
  readonly cuitReceptor: number;
  readonly tipoDomReceptor: number;
  readonly codDomReceptor: number;
}

export interface ReceptorNacionalNoCategComplexType {
  readonly documento: number;
  readonly razonSocial: string;
  readonly domDestinoCalle: string;
  readonly domDestinoNumero: string;
  readonly domDestinoCp: string;
  readonly domDestinoLoc: string;
  readonly domDestinoIdPcia: number;
}

export interface ReceptoresType {
  readonly cuitReceptor: number;
}

export interface RegistrarExportacionRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
  readonly fecha: string;
  readonly aceptado: 'S' | 'N';
  readonly arrayRecepcionMercaderia?: ArrayMercaderiaKgType;
}

export interface RegistrarRecepcionRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
  readonly fecha: string;
  readonly aceptado: 'S' | 'N';
  readonly arrayRecepcionMercaderia?: ArrayMercaderiaKgType;
}

export interface RegistrarRedestinoRequestType {
  readonly authRequest: AuthRequestType;
  readonly idReqCliente: number;
  readonly codRemito: number;
  readonly cuitReceptor: number;
  readonly tipoDomReceptor: 1 | 3;
  readonly codDomReceptor: number;
  readonly arrayRedestinoMercaderia: ArrayMercaderiaKgType;
}

export interface RegistrarRedestinoResponseType {
  readonly registrarRedestinoReturn: RemitoReturnType;
}

export interface RegistrarReingresoRequestType {
  readonly authRequest: AuthRequestType;
  readonly idReqCliente: number;
  readonly codRemito: number;
}

export interface RemitoBaseType {
  readonly tipoMovimiento: 'ENV' | 'CAN' | 'RET' | 'RED' | 'REP';
  readonly tipoCmp?: number;
  readonly esEntregaMostrador?: 'S' | 'N';
  readonly esMercaderiaEnConsignacion?: 'S' | 'N';
  readonly tipoEmisor: 'U' | 'I' | 'M';
  readonly rucaEstEmisor?: number;
  readonly puntoEmision: number;
  readonly cuitTitular: number;
  readonly depositario: DepositarioType;
  readonly receptor?: ReceptorComplexType;
  readonly viaje?: ViajeType;
  readonly arrayMercaderia: ArrayMercaderiaType;
  readonly codRemRedestinar?: number;
  readonly reingresado?: string;
  readonly importeCot?: string;
  readonly observaciones?: string;
}

export interface RemitoOutputType {
  readonly codRemito: number;
  readonly idReqCliente?: number;
  readonly cuitEmisor: number;
  readonly remito: RemitoBaseType;
  readonly datosAutAFIP?: DatosAutAFIPType;
  readonly estadoRemito: string;
  readonly qr?: string;
  readonly arrayLeyendas?: ArrayLeyendasType;
  readonly arrayContingencias?: ArrayContingenciasType;
  readonly fechaAut?: string;
  readonly fechaRec?: string;
}

export interface RemitoReturnType {
  readonly remitoOutput?: RemitoOutputType;
  readonly resultado: 'A' | 'O' | 'R';
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface TransporteExtranjeroComplexType {
  readonly denomTransportista?: string;
  readonly cedulaConductor?: string;
  readonly nombreConductor?: string;
  readonly apellidoConductor?: string;
}

export interface TransporteNacionalComplexType {
  readonly cuitTransportista?: number;
  readonly cuitConductor?: number;
}

export interface TransportistaComplexType {
  readonly codPaisTransportista: number;
  readonly transporteNacional?: TransporteNacionalComplexType;
  readonly transporteExtranjero?: TransporteExtranjeroComplexType;
}

export interface VehiculoType {
  readonly ferroviario?: FerroviarioType;
  readonly automotor?: AutomotorType;
}

export interface ViajeType {
  readonly transportista: TransportistaComplexType;
  readonly fechaInicioViaje: string;
  readonly distanciaKm: number;
  readonly vehiculo: VehiculoType;
}

export interface consultarReceptoresValidosRequestType {
  readonly authRequest: AuthRequestType;
  readonly arrayReceptores: ArrayReceptoresType;
}

export interface consultarReceptoresValidosResponseType {
  readonly consultarReceptoresValidosReturn: consultarReceptoresValidosReturnType;
}

export interface consultarReceptoresValidosReturnType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

/** Remito electrónico de harinas de trigo. */
export interface Service_wsremharina {
  /** Metodo dummy. */
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponseType>;
  /** Metodo que permite generar un remito. */
  readonly generarRemito: Write<Omit<GenerarRemitoRequestType, 'authRequest'>, GenerarRemitoResponseType>;
  /** Metodo que permite autorizar o denegar un remito (cuando corresponde autorizacion) por parte del titular/depositari */
  readonly autorizarRemito: Write<Omit<AutorizarRemitoRequestType, 'authRequest'>, OperacionResponseType>;
  readonly anularRemito: Write<Omit<AnularRemitoRequestType, 'authRequest'>, OperacionResponseType>;
  /** Metodo que permite emitir un remito a partir del codigo de remit */
  readonly emitirRemito: Write<Omit<EmitirRemitoRequestType, 'authRequest'>, EmitirRemitoResponseType>;
  /** Metodo que permite registrar la recepción de la mercaderia. Puede ser total o parcial */
  readonly registrarRecepcion: Write<Omit<RegistrarRecepcionRequestType, 'authRequest'>, OperacionResponseType>;
  /** Metodo que permite modificar un conductor asociado a un remito */
  readonly modificarViaje: Write<Omit<ModificarViajeRequestType, 'authRequest'>, OperacionResponseType>;
  readonly informarContingencia: Write<Omit<InformarContingenciaRequestType, 'authRequest'>, OperacionResponseType>;
  /** Metodo que permite consultar el ultimo comprobante emitido.3 */
  readonly consultarUltimoRemitoEmitido: Query<
    Omit<ConsultarUltimoRemitoEmitidoRequestType, 'authRequest'>,
    ConsultarUltimoRemitoEmitidoResponseType
  >;
  /** Metodo que permite consultar un remito mediante el Codigo de Remito */
  readonly consultarRemito: Query<Omit<ConsultarRemitoRequestType, 'authRequest'>, ConsultarRemitoResponseType>;
  readonly consultarTiposComprobante: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  readonly consultarTiposEstado: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionStringResponseType>;
  /** Metodo que permite listar los tipos de contingencias habilitadas a informar sobre un remito. Las contingencias se pueden informar sin importar */
  readonly consultarTiposContingencia: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  /** Metodo que permite obtener los códigos der los domicilios correspondietnes a los depositos que tiene habilitados para operar el cuit informado en cuitTitularDeposit */
  readonly consultarCodigosDomicilio: Query<
    Omit<ConsultarCodigosDomicilioRequestType, 'authRequest'>,
    ConsultarCodigosDomicilioResponseType
  >;
  /** Metodo que permite consultar los puntos de Emision habilitados para el Cuit Emisor del tag de autorizacion */
  readonly consultarPuntosEmision: Query<Readonly<Record<string, never>>, ConsultarPuntosEmisionResponseType>;
  readonly consultarTiposMercaderia: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  readonly consultarUnidadesVenta: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  readonly consultarTiposEmbalaje: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  readonly consultarRemitosEmisor: Query<
    Omit<ConsultarRemitosEmisorRequestType, 'authRequest'>,
    ConsultarRemitosResponseType
  >;
  readonly consultarRemitosAutorizador: Query<
    Omit<ConsultarRemitosAutorizadorRequestType, 'authRequest'>,
    ConsultarRemitosResponseType
  >;
  readonly consultarRemitosReceptor: Query<
    Omit<ConsultarRemitosReceptorRequestType, 'authRequest'>,
    ConsultarRemitosResponseType
  >;
  readonly consultarEstadosRemito: Query<
    Omit<ConsultarRemitoRequestType, 'authRequest'>,
    ConsultarEstadosRemitoResponseType
  >;
  readonly registrarReingreso: Write<Omit<RegistrarReingresoRequestType, 'authRequest'>, OperacionResponseType>;
  readonly registrarRedestino: Write<
    Omit<RegistrarRedestinoRequestType, 'authRequest'>,
    RegistrarRedestinoResponseType
  >;
  readonly consultarPaises: Query<Readonly<Record<string, never>>, ConsultarPaisesResponseType>;
  readonly consultarAduanas: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  readonly consultarProvincias: Query<Readonly<Record<string, never>>, ConsultarProvinciasResponseType>;
  readonly registrarExportacion: Write<Omit<RegistrarExportacionRequestType, 'authRequest'>, OperacionResponseType>;
  readonly consultarReceptoresValidos: Query<
    Omit<consultarReceptoresValidosRequestType, 'authRequest'>,
    consultarReceptoresValidosResponseType
  >;
}
