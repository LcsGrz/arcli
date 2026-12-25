// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface AnularRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
}

export interface AnularRemitoResponseType {
  readonly anularRemitoReturn: AnularRemitoReturnType;
}

export interface AnularRemitoReturnType {
  readonly codRemito: number;
  readonly resultado: 'A' | 'O' | 'R';
  readonly evento?: CodigoDescripcionType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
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

export interface ArrayInfoEstadosRemitoType {
  readonly estados: readonly InfoEstadoRemitoType[];
}

export interface ArrayMercaderiasType {
  readonly mercaderia: readonly MercaderiaType[];
}

export interface ArrayRecepcionMercaderiaType {
  readonly recepcionMercaderia: readonly RecepcionMercaderiaType[];
}

export interface ArrayReceptoresType {
  readonly receptores: readonly ReceptoresType[];
}

export interface ArrayRemitosConsultaType {
  readonly remitosConsulta: readonly RemitoConsultaType[];
}

export interface AuthRequestType {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface AutorizarRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
  readonly estado: 'A' | 'D';
}

export interface AutorizarRemitoResponseType {
  readonly autorizarRemitoReturn: AutorizarRemitoReturnType;
}

export interface AutorizarRemitoReturnType {
  readonly codRemito: number;
  readonly resultado: 'A' | 'O' | 'R';
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface CodigoDescripcionStringType {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface CodigoDescripcionType {
  readonly codigo: number;
  readonly descripcion: string;
}

export interface ConsultarCategoriasEmisorRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarCategoriasEmisorResponseType {
  readonly consultarCategoriasEmisorReturn: ConsultarCategoriasEmisorReturnType;
}

export interface ConsultarCategoriasEmisorReturnType {
  readonly arrayCategoriasEmisor?: ArrayCodigosDescripcionesStringType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarCategoriasReceptorRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarCategoriasReceptorResponseType {
  readonly consultarCategoriasReceptorReturn: ConsultarCategoriasReceptorReturnType;
}

export interface ConsultarCategoriasReceptorReturnType {
  readonly arrayCategoriasReceptor?: ArrayCodigosDescripcionesStringType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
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

export interface ConsultarEstadosRemitoResponseType {
  readonly estadosRemitosReturn: ConsultarEstadosRemitoReturnType;
}

export interface ConsultarEstadosRemitoReturnType {
  readonly codRemito?: number;
  readonly arrayEstados?: ArrayInfoEstadosRemitoType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarGruposCarneRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarGruposCarneResponseType {
  readonly consultarGruposCarneReturn: ConsultarGruposCarneReturnType;
}

export interface ConsultarGruposCarneReturnType {
  readonly arrayGruposCarne?: ArrayCodigosDescripcionesStringType;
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

export interface ConsultarRemitoImporteRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito?: number;
  readonly idReq?: number;
  readonly cuitEmisor?: number;
  readonly tipoComprobante?: number;
  readonly puntoEmision?: number;
  readonly nroComprobante?: number;
}

export interface ConsultarRemitoImporteResponseType {
  readonly consultarRemitoImporteReturn: ConsultarRemitoImporteReturnType;
}

export interface ConsultarRemitoImporteReturnType {
  readonly idReq?: number;
  readonly remito?: RemitoImporteType;
  readonly qr?: string;
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito?: number;
  readonly idReq?: number;
  readonly cuitEmisor?: number;
  readonly tipoComprobante?: number;
  readonly puntoEmision?: number;
  readonly nroComprobante?: number;
}

export interface ConsultarRemitoResponseType {
  readonly consultarRemitoReturn: ConsultarRemitoReturnType;
}

export interface ConsultarRemitoReturnType {
  readonly idReq?: number;
  readonly remito?: RemitoType;
  readonly qr?: string;
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarRemitosAutorizadorRequestType {
  readonly authRequest: AuthRequestType;
  readonly rolAutorizador: 'TIT' | 'DEP';
  readonly estadoAutorizacion: 'PE' | 'AU' | 'RE';
  readonly rangoFechas?: RangoFechasType;
  readonly cuitEmisor?: number;
  readonly nroPagina?: number;
}

export interface ConsultarRemitosEmisorRequestType {
  readonly authRequest: AuthRequestType;
  readonly rangoFechas: RangoFechasType;
  readonly puntoEmision: number;
  readonly tipoComprobante?: number;
  readonly estado?: string;
  readonly nroPagina?: number;
}

export interface ConsultarRemitosReceptorRequestType {
  readonly authRequest: AuthRequestType;
  readonly estadoRecepcion: 'ACE' | 'ACP' | 'NAC' | 'PEN';
  readonly cuitEmisor?: number;
  readonly rangoFechas?: RangoFechasType;
  readonly nroPagina?: number;
}

export interface ConsultarRemitosResponseType {
  readonly consultarRemitosReturn: ConsultarRemitosReturnType;
}

export interface ConsultarRemitosReturnType {
  readonly arrayRemitos?: ArrayRemitosConsultaType;
  readonly nroPagina?: number;
  readonly hayMas?: 'S' | 'N';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposCarneRequestType {
  readonly authRequest: AuthRequestType;
  readonly codGrupoCarne: string;
}

export interface ConsultarTiposCarneResponseType {
  readonly consultarTiposCarneReturn: ConsultarTiposCarneReturnType;
}

export interface ConsultarTiposCarneReturnType {
  readonly arrayTiposCarne?: ArrayCodigosDescripcionesStringType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposComprobanteRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposComprobanteResponseType {
  readonly consultarTiposComprobanteReturn: ConsultarTiposComprobanteReturnType;
}

export interface ConsultarTiposComprobanteReturnType {
  readonly arrayTiposComprobante?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposContingenciaRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposContingenciaResponseType {
  readonly consultarTiposContingenciaReturn: ConsultarTiposContingenciaReturnType;
}

export interface ConsultarTiposContingenciaReturnType {
  readonly arrayTiposContingencia?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposEstadoRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarTiposEstadoResponseType {
  readonly consultarTiposEstadoReturn?: ConsultarTiposEstadoReturnType;
}

export interface ConsultarTiposEstadoReturnType {
  readonly arrayTiposEstado?: ArrayCodigosDescripcionesStringType;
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
  readonly tipoContingencia: number;
  readonly observacion?: string;
}

export interface DatosEmisionType {
  readonly nroRemito: number;
  readonly codAutorizacion: number;
  readonly fechaEmision: string;
  readonly fechaVencimiento: string;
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

export interface GenerarRemitoImporteRequestType {
  readonly authRequest: AuthRequestType;
  readonly idReq: number;
  readonly remito: RemitoImporteType;
}

export interface GenerarRemitoImporteResponseType {
  readonly generarRemitoReturn: RemitoReturnType;
}

export interface GenerarRemitoRecNoCategImporteRequestType {
  readonly authRequest: AuthRequestType;
  readonly idReq: number;
  readonly remito: RemitoNoCategImporteType;
}

export interface GenerarRemitoRecNoCategImporteResponseType {
  readonly generarRemitoReturn: RemitoReturnType;
}

export interface GenerarRemitoRecNoCategRequestType {
  readonly authRequest: AuthRequestType;
  readonly idReq: number;
  readonly remito: RemitoNoCategType;
}

export interface GenerarRemitoRecNoCategResponseType {
  readonly generarRemitoReturn: RemitoReturnType;
}

export interface GenerarRemitoRequestType {
  readonly authRequest: AuthRequestType;
  readonly idReq: number;
  readonly remito: RemitoType;
}

export interface GenerarRemitoResponseType {
  readonly generarRemitoReturn: RemitoReturnType;
}

export interface InfoEstadoRemitoType {
  readonly estado: string;
  readonly fecha: string;
  readonly cuitUsuario: number;
  readonly descUsuario: string;
}

export interface InformarContingenciaRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
  readonly contingencia: ContingenciaType;
}

export interface InformarContingenciaResponseType {
  readonly informarContingenciaReturn: InformarContingenciaReturnType;
}

export interface InformarContingenciaReturnType {
  readonly codRemito: number;
  readonly resultado: 'A' | 'O' | 'R';
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface MercaderiaType {
  readonly orden: number;
  readonly codTipoProd: string;
  readonly tropa?: number;
  readonly kilos?: number;
  readonly unidades?: number;
  readonly kilosRec?: number;
  readonly unidadesRec?: number;
}

export interface ModificarViajeRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
  readonly cuitTransportista: number;
  readonly cuitConductor?: number;
  readonly vehiculo: VehiculoType;
}

export interface ModificarViajeResponseType {
  readonly modificarViajeReturn: ModificarViajeReturnType;
}

export interface ModificarViajeReturnType {
  readonly codRemito: number;
  readonly resultado: 'A' | 'O' | 'R';
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface RangoFechasType {
  readonly fechaDesde: string;
  readonly fechaHasta: string;
}

export interface RecepcionMercaderiaType {
  readonly orden: number;
  readonly kilos: number;
  readonly unidades: number;
}

export interface ReceptoresType {
  readonly cuitReceptor: number;
}

export interface RegistrarRecepcionRequestType {
  readonly authRequest: AuthRequestType;
  readonly codRemito: number;
  readonly estado: 'ACE' | 'ACP' | 'NAC' | 'PEN';
  readonly arrayRecepcionMercaderia?: ArrayRecepcionMercaderiaType;
  readonly categoriaReceptor: number;
}

export interface RegistrarRecepcionResponseType {
  readonly registrarRecepcionReturn: RegistrarRecepcionReturnType;
}

export interface RegistrarRecepcionReturnType {
  readonly codRemito: number;
  readonly resultado: 'A' | 'O' | 'R';
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface RemitoConsultaType {
  readonly cuitEmisor: number;
  readonly codRemito: number;
  readonly puntoEmision: number;
  readonly tipoComprobante: number;
  readonly nroRemito?: number;
  readonly idReq?: number;
  readonly estadoActual: string;
  readonly fechaOper?: string;
}

export interface RemitoImporteType {
  readonly codRemito?: number;
  readonly tipoComprobante: number;
  readonly tipoMovimiento: 'ENV' | 'REP' | 'RED' | 'PLA';
  readonly categoriaEmisor?: number;
  readonly puntoEmision?: number;
  readonly cuitTitularMercaderia?: number;
  readonly cuitDepositario?: number;
  readonly tipoReceptor?: 'MI' | 'EM';
  readonly categoriaReceptor?: number;
  readonly cuitReceptor?: number;
  readonly codDomOrigen?: number;
  readonly codDomDestino?: number;
  readonly viaje?: ViajeType;
  readonly arrayMercaderias: ArrayMercaderiasType;
  readonly estado?: string;
  readonly datosEmision?: DatosEmisionType;
  readonly codRemRedestinado?: number;
  readonly arrayContingencias?: ArrayContingenciasType;
  readonly importeCot?: string;
}

export interface RemitoNoCategImporteType {
  readonly tipoMovimiento: 'ENV' | 'REP' | 'RED' | 'PLA';
  readonly categoriaEmisor?: number;
  readonly puntoEmision?: number;
  readonly cuitTitularMercaderia?: number;
  readonly cuitDepositario?: number;
  readonly codDomOrigen?: number;
  readonly tipoReceptor?: 'MI' | 'EM';
  readonly categoriaReceptor?: number;
  readonly documentoReceptor: number;
  readonly denomReceptor: string;
  readonly domDestinoCalle: string;
  readonly domDestinoNumero: string;
  readonly domDestinoCp: string;
  readonly domDestinoLoc: string;
  readonly domDestinoIdPcia: number;
  readonly viaje?: ViajeType;
  readonly arrayMercaderias: ArrayMercaderiasType;
  readonly codRemRedestinado?: number;
  readonly importeCot?: string;
}

export interface RemitoNoCategType {
  readonly tipoMovimiento: 'ENV' | 'REP' | 'RED' | 'PLA';
  readonly categoriaEmisor?: number;
  readonly puntoEmision?: number;
  readonly cuitTitularMercaderia?: number;
  readonly cuitDepositario?: number;
  readonly codDomOrigen?: number;
  readonly tipoReceptor?: 'MI' | 'EM';
  readonly categoriaReceptor?: number;
  readonly documentoReceptor: number;
  readonly denomReceptor: string;
  readonly domDestinoCalle: string;
  readonly domDestinoNumero: string;
  readonly domDestinoCp: string;
  readonly domDestinoLoc: string;
  readonly domDestinoIdPcia: number;
  readonly viaje?: ViajeType;
  readonly arrayMercaderias: ArrayMercaderiasType;
  readonly codRemRedestinado?: number;
}

export interface RemitoReturnType {
  readonly codRemito?: number;
  readonly tipoComprobante?: number;
  readonly puntoEmision?: number;
  readonly datosEmision?: DatosEmisionType;
  readonly estado?: string;
  readonly qr?: string;
  readonly resultado: 'A' | 'O' | 'R';
  readonly evento?: CodigoDescripcionType;
  readonly arrayResultadoReceptoresValidos?: ArrayCodigosDescripcionesType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface RemitoType {
  readonly codRemito?: number;
  readonly tipoComprobante: number;
  readonly tipoMovimiento: 'ENV' | 'REP' | 'RED' | 'PLA';
  readonly categoriaEmisor?: number;
  readonly puntoEmision?: number;
  readonly cuitTitularMercaderia?: number;
  readonly cuitDepositario?: number;
  readonly tipoReceptor?: 'MI' | 'EM';
  readonly categoriaReceptor?: number;
  readonly cuitReceptor?: number;
  readonly codDomOrigen?: number;
  readonly codDomDestino?: number;
  readonly viaje?: ViajeType;
  readonly arrayMercaderias: ArrayMercaderiasType;
  readonly estado?: string;
  readonly datosEmision?: DatosEmisionType;
  readonly codRemRedestinado?: number;
  readonly arrayContingencias?: ArrayContingenciasType;
}

export interface VehiculoType {
  readonly dominioVehiculo: string;
  readonly dominioAcoplado?: string;
}

export interface ViajeType {
  readonly cuitTransportista?: number;
  readonly cuitConductor?: number;
  readonly fechaInicioViaje: string;
  readonly distanciaKm: number;
  readonly vehiculo?: VehiculoType;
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

/** Remito electrónico cárnico. */
export interface Service_wsremcarne {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponseType>;
  readonly generarRemito: Write<Omit<GenerarRemitoRequestType, 'authRequest'>, GenerarRemitoResponseType>;
  readonly autorizarRemito: Write<Omit<AutorizarRemitoRequestType, 'authRequest'>, AutorizarRemitoResponseType>;
  readonly anularRemito: Write<Omit<AnularRemitoRequestType, 'authRequest'>, AnularRemitoResponseType>;
  readonly emitirRemito: Write<Omit<EmitirRemitoRequestType, 'authRequest'>, EmitirRemitoResponseType>;
  readonly registrarRecepcion: Write<
    Omit<RegistrarRecepcionRequestType, 'authRequest'>,
    RegistrarRecepcionResponseType
  >;
  readonly modificarViaje: Write<Omit<ModificarViajeRequestType, 'authRequest'>, ModificarViajeResponseType>;
  readonly informarContingencia: Write<
    Omit<InformarContingenciaRequestType, 'authRequest'>,
    InformarContingenciaResponseType
  >;
  readonly consultarUltimoRemitoEmitido: Query<
    Omit<ConsultarUltimoRemitoEmitidoRequestType, 'authRequest'>,
    ConsultarUltimoRemitoEmitidoResponseType
  >;
  readonly consultarRemito: Query<Omit<ConsultarRemitoRequestType, 'authRequest'>, ConsultarRemitoResponseType>;
  readonly consultarTiposComprobante: Query<Readonly<Record<string, never>>, ConsultarTiposComprobanteResponseType>;
  readonly consultarTiposEstado: Query<Readonly<Record<string, never>>, ConsultarTiposEstadoResponseType>;
  readonly consultarTiposCategoriaReceptor: Query<
    Readonly<Record<string, never>>,
    ConsultarCategoriasReceptorResponseType
  >;
  readonly consultarTiposCategoriaEmisor: Query<Readonly<Record<string, never>>, ConsultarCategoriasEmisorResponseType>;
  readonly consultarTiposContingencia: Query<Readonly<Record<string, never>>, ConsultarTiposContingenciaResponseType>;
  readonly consultarCodigosDomicilio: Query<
    Omit<ConsultarCodigosDomicilioRequestType, 'authRequest'>,
    ConsultarCodigosDomicilioResponseType
  >;
  readonly consultarPuntosEmision: Query<Readonly<Record<string, never>>, ConsultarPuntosEmisionResponseType>;
  readonly consultarTiposCarne: Query<
    Omit<ConsultarTiposCarneRequestType, 'authRequest'>,
    ConsultarTiposCarneResponseType
  >;
  readonly consultarGruposCarne: Query<Readonly<Record<string, never>>, ConsultarGruposCarneResponseType>;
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
  readonly generarRemitoRecNoCateg: Write<
    Omit<GenerarRemitoRecNoCategRequestType, 'authRequest'>,
    GenerarRemitoRecNoCategResponseType
  >;
  readonly consultarProvincias: Query<Readonly<Record<string, never>>, ConsultarProvinciasResponseType>;
  readonly generarRemitoRecNoCategImporte: Write<
    Omit<GenerarRemitoRecNoCategImporteRequestType, 'authRequest'>,
    GenerarRemitoRecNoCategImporteResponseType
  >;
  readonly generarRemitoImporte: Write<
    Omit<GenerarRemitoImporteRequestType, 'authRequest'>,
    GenerarRemitoImporteResponseType
  >;
  readonly consultarRemitoImporte: Query<
    Omit<ConsultarRemitoImporteRequestType, 'authRequest'>,
    ConsultarRemitoImporteResponseType
  >;
  readonly consultarReceptoresValidos: Query<
    Omit<consultarReceptoresValidosRequestType, 'authRequest'>,
    consultarReceptoresValidosResponseType
  >;
}
