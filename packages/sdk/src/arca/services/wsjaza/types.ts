// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayCajasConsolidadasMesasVivasType {
  readonly cajaConsolidadaMesasVivas?: readonly CajaConsolidadaMesasVivasType[];
}

export interface ArrayCodigosDescripcionesStringType {
  readonly codigoDescripcionString: readonly CodigoDescripcionStringType[];
}

export interface ArrayCodigosDescripcionesType {
  readonly codigoDescripcion: readonly CodigoDescripcionType[];
}

export interface ArrayDetallesMaquinasElectronicasType {
  readonly detalleMaquinaElectronica?: readonly DetalleMaquinaElectronicaType[];
}

export interface ArrayDetallesPartidasBingoType {
  readonly detallePartidaBingo?: readonly DetallePartidaBingoType[];
}

export interface ArrayErroresMEType {
  readonly errorME?: readonly ErrorMEType[];
}

export interface ArrayIdsFechasMaquinasElectronicasType {
  readonly idFechaMaquina?: readonly IdFechaMaquinaElectronicaType[];
}

export interface ArrayIdsMaquinasElectronicasType {
  readonly idMaquina?: readonly string[];
}

export interface ArrayLotesMEType {
  readonly loteME?: readonly LoteMEType[];
}

export interface ArrayMEType {
  readonly me: readonly METype[];
}

export interface AuthRequestType {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface CajaConsolidadaBingosType {
  readonly efectivoApertura: number;
  readonly efectivoCierre: number;
  readonly totalVentas: number;
  readonly totalPagos: number;
  readonly diferenciaCaja: number;
}

export interface CajaConsolidadaMesasVivasType {
  readonly tipoMesa: number;
  readonly cantidadMesas: number;
  readonly efectivoApertura: number;
  readonly efectivoCierre: number;
  readonly importeEqFichasApertura: number;
  readonly importeEqFichasCierre: number;
  readonly totalRetiros: number;
  readonly totalReposiciones: number;
  readonly totalRetirosEqFichas: number;
  readonly totalReposicionesEqFichas: number;
  readonly totalVentas: number;
  readonly totalPagos: number;
  readonly diferenciaCaja: number;
  readonly totalEqTicketsFondPromOtorg: number;
  readonly totalEqTicketsFondPromRecup: number;
}

export interface CodigoDescripcionStringType {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface CodigoDescripcionType {
  readonly codigo: number;
  readonly descripcion: string;
}

export interface ConsultarIdsMEInformadasRequestType {
  readonly authRequest: AuthRequestType;
  readonly nroPuntoExplotacion: number;
  readonly fechaPresentacion?: string;
}

export interface ConsultarIdsMEInformadasResponseType {
  readonly consultarIdsMEInformadasReturn: ConsultarIdsMEInformadasReturnType;
}

export interface ConsultarIdsMEInformadasReturnType {
  readonly nroPuntoExplotacion?: number;
  readonly fechaPresentacion?: string;
  readonly arrayIdsMaquinasElectronicas?: ArrayIdsMaquinasElectronicasType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarIdsMEPendientesRequestType {
  readonly authRequest: AuthRequestType;
  readonly nroPuntoExplotacion: number;
}

export interface ConsultarIdsMEPendientesResponseType {
  readonly consultarIdsMEPendientesReturn: ConsultarIdsMEPendientesReturnType;
}

export interface ConsultarIdsMEPendientesReturnType {
  readonly nroPuntoExplotacion?: number;
  readonly arrayIdsFechasMaquinasElectronicas?: ArrayIdsFechasMaquinasElectronicasType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarLoteMEResponseType {
  readonly resultado: 'A' | 'I' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
  readonly arrayLotesME?: ArrayLotesMEType;
}

export interface ConsultarLoteMEType {
  readonly authRequest: AuthRequestType;
  readonly ptoExplotacion: number;
  readonly nroLoteDesde?: number;
  readonly nroLoteHasta?: number;
  readonly fechaDesde?: string;
  readonly fechaHasta?: string;
}

export interface ConsultarMEInformadaRequestType {
  readonly authRequest: AuthRequestType;
  readonly nroPuntoExplotacion: number;
  readonly fechaPresentacion: string;
  readonly idMaquina: string;
}

export interface ConsultarMEInformadaResponseType {
  readonly consultarMEInformadaReturn: ConsultarMEInformadaReturnType;
}

export interface ConsultarMEInformadaReturnType {
  readonly arrayDetalleMaquinasElectronicas?: ArrayDetallesMaquinasElectronicasType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarResumenDiaOtrosRequestType {
  readonly authRequest: AuthRequestType;
  readonly nroPuntoExplotacion: number;
  readonly fechaPresentacion: string;
}

export interface ConsultarResumenDiaOtrosResponseType {
  readonly consultarResumenDiaOtrosReturn: ConsultarResumenDiaOtrosReturnType;
}

export interface ConsultarResumenDiaOtrosReturnType {
  readonly arrayDetallePartidasBingo?: ArrayDetallesPartidasBingoType;
  readonly arrayCajasConsolidadaMesasVivas?: ArrayCajasConsolidadasMesasVivasType;
  readonly cajaConsolidadaBingos?: CajaConsolidadaBingosType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface DetalleMaquinaElectronicaType {
  readonly idMaquina: string;
  readonly secuencia: number;
  readonly fechaHoraSecuenciaInicio: string;
  readonly fechaHoraSecuenciaFin: string;
  readonly denomContabilidad: number;
  readonly contadoresInicial: GrupoContadoresMEType;
  readonly contadoresFinal: GrupoContadoresMEType;
}

export interface DetallePartidaBingoType {
  readonly nroPartida: number;
  readonly fechaHoraInicio: string;
  readonly valorCarton: number;
  readonly nroSerie?: number;
  readonly cantidadCartonesSerie: number;
  readonly cantidadCartonesVendidos: number;
  readonly nroPrimerCartonVendido: number;
  readonly nroUltimoCartonVendido: number;
  readonly totalPremiosPagados: number;
}

export interface DummyResponseType {
  readonly dummyReturn: DummyReturnType;
}

export interface DummyReturnType {
  readonly appserver: string;
  readonly authserver: string;
  readonly dbserver: string;
}

export interface ErrorLineaMEType {
  readonly codError: number;
  readonly descError?: string;
}

export interface ErrorMEType {
  readonly nroLinea: number;
  readonly erroresLinea: ErroresLineaMEType;
}

export interface ErroresLineaMEType {
  readonly errorLineaME: readonly ErrorLineaMEType[];
}

export interface GrupoContadoresMEType {
  readonly juegosJugados: number;
  readonly coinIn: number;
  readonly coinOut: number;
  readonly jackpot: number;
}

export interface IdFechaMaquinaElectronicaType {
  readonly idMaquina: string;
  readonly fecha: string;
}

export interface InformarLoteMERequestType {
  readonly authRequest: AuthRequestType;
  readonly ptoExplotacion: number;
  readonly arrayME: ArrayMEType;
}

export interface InformarLoteMEResponseType {
  readonly nroLote: number;
  readonly resultado: 'A' | 'I' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface InformarResumenDiaMERequestType {
  readonly authRequest: AuthRequestType;
  readonly nroPuntoExplotacion: number;
  readonly fechaPresentacion: string;
  readonly nroPresentacion: number;
  readonly detalleMaquinaElectronica: DetalleMaquinaElectronicaType;
}

export interface InformarResumenDiaMEResponseType {
  readonly informarResumenDiaMEReturn: InformarResumenDiaMEReturnType;
}

export interface InformarResumenDiaMEReturnType {
  readonly resultado: 'A' | 'I' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface InformarResumenDiaOtrosRequestType {
  readonly authRequest: AuthRequestType;
  readonly nroPuntoExplotacion: number;
  readonly fechaPresentacion: string;
  readonly nroPresentacion: number;
  readonly arrayDetallePartidasBingo?: ArrayDetallesPartidasBingoType;
  readonly arrayCajasConsolidadaMesasVivas?: ArrayCajasConsolidadasMesasVivasType;
  readonly cajaConsolidadaBingos?: CajaConsolidadaBingosType;
}

export interface InformarResumenDiaOtrosResponseType {
  readonly informarResumenDiaOtrosReturn: InformarResumenDiaOtrosReturnType;
}

export interface InformarResumenDiaOtrosReturnType {
  readonly resultado: 'A' | 'I' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface LoteMEType {
  readonly nroLote: number;
  readonly estado: 'ER' | 'RP' | 'PE' | 'TE' | 'OP' | 'CA';
  readonly fechaEnvio: string;
  readonly origen: 'WS' | 'OL';
  readonly observaciones?: string;
  readonly arrayErrores?: ArrayErroresMEType;
}

export interface METype {
  readonly oper: number;
  readonly uid: string;
  readonly codTipoMaquina?: number;
  readonly codMarca?: number;
  readonly descTipoMarca?: string;
  readonly codModelo?: number;
  readonly descModelo?: string;
  readonly codJuego?: number;
  readonly descJuego?: string;
  readonly nroSerie?: string;
  readonly software?: string;
  readonly multipuesto?: 'S' | 'N';
  readonly particOArrend?: 'S' | 'N';
  readonly cuitArrend?: number;
  readonly codTipoComision?: number;
  readonly porcComision?: number;
  readonly cannonComision?: number;
  readonly observComision?: string;
  readonly fecIniOp?: string;
  readonly codBaja?: number;
  readonly descBaja?: string;
  readonly fechaBaja?: string;
}

export interface RemoverResumenDiaMERequestType {
  readonly authRequest: AuthRequestType;
  readonly nroPuntoExplotacion: number;
  readonly fechaPresentacion: string;
  readonly idMaquina: string;
}

export interface RemoverResumenDiaMEResponseType {
  readonly removerResumenDiaMEReturn: RemoverResumenDiaMEReturnType;
}

export interface RemoverResumenDiaMEReturnType {
  readonly resultado: 'A' | 'I' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ResponderSolicitudMERequestType {
  readonly authRequest: AuthRequestType;
  readonly idSolicitud: number;
  readonly estado: 'OK' | 'BA' | 'ND';
  readonly detalleMaquinaElectronica?: DetalleMaquinaElectronicaType;
}

export interface ResponderSolicitudMEResponseType {
  readonly responderSolicitudMEReturn: ResponderSolicitudMEReturnType;
}

export interface ResponderSolicitudMEReturnType {
  readonly resultado: 'A' | 'I' | 'R';
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

/** Juegos de azar. */
export interface Service_wsjaza {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponseType>;
  readonly informarResumenDiaME: Write<
    Omit<InformarResumenDiaMERequestType, 'authRequest'>,
    InformarResumenDiaMEResponseType
  >;
  readonly informarResumenDiaOtros: Write<
    Omit<InformarResumenDiaOtrosRequestType, 'authRequest'>,
    InformarResumenDiaOtrosResponseType
  >;
  readonly consultarMEInformada: Query<
    Omit<ConsultarMEInformadaRequestType, 'authRequest'>,
    ConsultarMEInformadaResponseType
  >;
  readonly consultarIdsMEInformadas: Query<
    Omit<ConsultarIdsMEInformadasRequestType, 'authRequest'>,
    ConsultarIdsMEInformadasResponseType
  >;
  readonly consultarIdsMEPendientes: Query<
    Omit<ConsultarIdsMEPendientesRequestType, 'authRequest'>,
    ConsultarIdsMEPendientesResponseType
  >;
  readonly removerResumenDiaME: Write<
    Omit<RemoverResumenDiaMERequestType, 'authRequest'>,
    RemoverResumenDiaMEResponseType
  >;
  readonly responderSolicitudME: Write<
    Omit<ResponderSolicitudMERequestType, 'authRequest'>,
    ResponderSolicitudMEResponseType
  >;
  readonly consultarResumenDiaOtros: Query<
    Omit<ConsultarResumenDiaOtrosRequestType, 'authRequest'>,
    ConsultarResumenDiaOtrosResponseType
  >;
  readonly informarLoteME: Write<Omit<InformarLoteMERequestType, 'authRequest'>, InformarLoteMEResponseType>;
  readonly consultarLoteME: Query<Omit<ConsultarLoteMEType, 'authRequest'>, ConsultarLoteMEResponseType>;
}
