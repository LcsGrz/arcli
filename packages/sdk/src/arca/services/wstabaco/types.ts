// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayCantidadesPorDepositoType {
  readonly cantPorDeposito: readonly CantidadPorDepositoType[];
}

export interface ArrayCatasUsadosType {
  readonly datosCataUsado: readonly DatosCataUsadoType[];
}

export interface ArrayCathesElaboradosType {
  readonly datosTabacoElaborado: readonly DatosTabacoElaboradoType[];
}

export interface ArrayCathesGeneradosType {
  readonly datosCathes: readonly CathesGeneradosType[];
}

export interface ArrayCathesProductosType {
  readonly datosCatheProducto: readonly DatosCatheProductoType[];
}

export interface ArrayCathesType {
  readonly cathe: readonly number[];
}

export interface ArrayCathesUsadosType {
  readonly datosCatheUsado: readonly DatosCatheUsadoType[];
}

export interface ArrayCodigoDescripcionType {
  readonly codigoDescripcion: readonly CodigoDescripcionType[];
}

export interface ArrayConsultaCathesType {
  readonly datosCathe: readonly DatosConsultaCatheType[];
}

export interface ArrayDatosTabacoImportadoType {
  readonly datosTabacoImportado: readonly DatosTabacoImportadoType[];
}

export interface ArrayEstadoCathesType {
  readonly estadoCathe: readonly CatheADesnaturalizarType[];
}

export interface ArrayExistenciasCataType {
  readonly datosCata: readonly DatosCataType[];
}

export interface ArrayParametrosProductivosType {
  readonly parametros: readonly ParametrosProductivosType[];
}

export interface ArraySolicDesnatPendientesType {
  readonly datosSolicitud: readonly DatosSolicDesnatPendienteType[];
}

export interface ArraySolicDesnatProcesadasType {
  readonly datosSolicitud: readonly DatosSolicDesnatProcesadaType[];
}

export interface ArraySolicitudesCambioTitularType {
  readonly datosSolicitud: readonly DatosSolicCambioTitularType[];
}

export interface AuthType {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface CantidadPorDepositoType {
  readonly deposito: number;
  readonly cantidad: number;
}

export interface CatheADesnaturalizarType {
  readonly cathe: number;
  readonly estado: 'P' | 'S' | 'N';
}

export interface CathesGeneradosType {
  readonly cathe: number;
  readonly deposito: number;
}

export interface CodigoDescripcionType {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface ConfirmarCambioTitularSinMovFisicoRequestType {
  readonly auth: AuthType;
  readonly idSolicitud: number;
  readonly confirma: 'S' | 'N';
}

export interface ConfirmarCambioTitularSinMovFisicoResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarCathesRequestType {
  readonly auth: AuthType;
  readonly deposito?: number;
  readonly nroDespachoImp?: string;
  readonly fechaDesde?: string;
  readonly fechaHasta?: string;
}

export interface ConsultarCathesResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arrayCathes?: ArrayConsultaCathesType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarElaboracionProductosRequestType {
  readonly auth: AuthType;
  readonly deposito: number;
  readonly fecha: string;
}

export interface ConsultarElaboracionProductosResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly deposito?: number;
  readonly fechaElaboracion?: string;
  readonly fechaInformacion?: string;
  readonly arrayCathes?: ArrayCathesProductosType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarExistenciaInicialCataRequestType {
  readonly auth: AuthType;
  readonly deposito: number;
}

export interface ConsultarExistenciaInicialCataResponseType {
  readonly arrayExistenciasCata?: ArrayExistenciasCataType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarParametrosProductivosResponseType {
  readonly arrayParametros?: ArrayParametrosProductivosType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarRangoFechasRequestType {
  readonly auth: AuthType;
  readonly fechaDesde?: string;
  readonly fechaHasta?: string;
}

export interface ConsultarRequestType {
  readonly auth: AuthType;
}

export interface ConsultarSolicDesnatPendientesResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arraySolicitudes?: ArraySolicDesnatPendientesType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarSolicDesnatProcesadasResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arraySolicitudes?: ArraySolicDesnatProcesadasType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarSolicitudCambioTitularResponseType {
  readonly idSolicitud: number;
  readonly cuitInformante?: number;
  readonly cuitVendedor?: number;
  readonly cuitComprador?: number;
  readonly fechaCambio?: string;
  readonly modoFactura?: 'P' | 'E';
  readonly tipoComprobante?: string;
  readonly puntoVenta?: number;
  readonly numeroComprobante?: number;
  readonly importeNetoGravado?: number;
  readonly importeTotal?: number;
  readonly arrayCathes?: ArrayCathesType;
  readonly estado?: string;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarSolicitudCambioTitularResquestType {
  readonly auth: AuthType;
  readonly idSolicitud: number;
}

export interface ConsultarSolicitudDesnaturalizacionRequestType {
  readonly auth: AuthType;
  readonly idSolicitud: number;
}

export interface ConsultarSolicitudDesnaturalizacionResponseType {
  readonly idSolicitud?: number;
  readonly deposito?: number;
  readonly fechaDesnat?: string;
  readonly motivo?: string;
  readonly arrayCathesDesnat?: ArrayEstadoCathesType;
  readonly resultadoSolicitud?: string;
  readonly fechaResultado?: string;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarSolicitudesCambioTitularResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arraySolicitudes?: ArraySolicitudesCambioTitularType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarTiposComprobanteResponseType {
  readonly arrayTiposComprobante: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarTiposEstadoCatheResponseType {
  readonly arrayTiposEstado: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarTiposEstadoSolicitudCambioTitularResponseType {
  readonly arrayTiposEstados: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarTiposMercaderiaResponseType {
  readonly arrayTiposMercaderia: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ConsultarTiposProductoElaboradoResponseType {
  readonly arrayTiposProductoElaborado: ArrayCodigoDescripcionType;
  readonly eventos: ArrayCodigoDescripcionType;
}

export interface ConsultarTiposResultadoDesnaturalizacionResponseType {
  readonly arrayTiposResultado: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface DatosCataType {
  readonly cata: number;
  readonly deposito: number;
  readonly kilos: number;
}

export interface DatosCataUsadoType {
  readonly cata: number;
  readonly kilosNetos: number;
}

export interface DatosCatheProductoType {
  readonly cathe: number;
  readonly tipoProducto: number;
  readonly descripcionOtroProducto?: string;
}

export interface DatosCatheUsadoType {
  readonly cathe: number;
  readonly kilosNetos: number;
}

export interface DatosConsultaCatheType {
  readonly cathe: number;
  readonly deposito: number;
  readonly nroDespachoImp?: string;
}

export interface DatosSolicCambioTitularType {
  readonly idSolicitud: number;
  readonly cuitInformante: number;
  readonly cuitComprador: number;
  readonly cuitVendedor: number;
  readonly fechaCambio: string;
  readonly tipoComprobante: string;
  readonly puntoVenta: number;
  readonly numeroComprobante: number;
  readonly estado: string;
}

export interface DatosSolicDesnatPendienteType {
  readonly idSolicitud: number;
  readonly deposito: number;
  readonly fechaDesnat: string;
  readonly motivo: string;
}

export interface DatosSolicDesnatProcesadaType {
  readonly idSolicitud: number;
  readonly deposito: number;
  readonly fechaDesnat: string;
  readonly motivo: string;
  readonly resultado: string;
  readonly fechaResultado: string;
}

export interface DatosTabacoElaboradoType {
  readonly cathe: number;
  readonly cuitTitular: number;
  readonly kilosBrutos: number;
  readonly kilosNetos: number;
}

export interface DatosTabacoImportadoType {
  readonly cathe: number;
  readonly tipoMercaderia: number;
  readonly fechaIngreso: string;
  readonly cuitTitular: number;
  readonly kilosBrutos: number;
  readonly kilosNetos: number;
}

export interface DummyResponseType {
  readonly return: DummyReturnType;
}

export interface DummyReturnType {
  readonly appserver: string;
  readonly authserver: string;
  readonly dbserver: string;
}

export interface InformarElaboracionProductosRequestType {
  readonly auth: AuthType;
  readonly deposito: number;
  readonly fechaElaboracion: string;
  readonly rectificativa: number;
  readonly arrayCathes: ArrayCathesProductosType;
}

export interface InformarElaboracionProductosResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface InformarExistenciaInicialCataRequestType {
  readonly auth: AuthType;
  readonly arrayExistenciasCata: ArrayExistenciasCataType;
}

export interface InformarExistenciaInicialCataResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface InformarParametrosProductivosRequestType {
  readonly auth: AuthType;
  readonly arrayParametros: ArrayParametrosProductivosType;
  readonly operacion: 'A' | 'M';
}

export interface InformarParametrosProductivosResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface ParametrosProductivosType {
  readonly deposito: number;
  readonly kilos: number;
  readonly cantidad: number;
}

export interface SolicitarCambioTitularSinMovFisicoRequestType {
  readonly auth: AuthType;
  readonly cuitComprador: number;
  readonly cuitVendedor: number;
  readonly fechaCambio: string;
  readonly modoFactura: 'P' | 'E';
  readonly tipoComprobante: string;
  readonly puntoVenta: number;
  readonly numeroComprobante: number;
  readonly importeNetoGravado: number;
  readonly importeTotal: number;
  readonly arrayCathes: ArrayCathesType;
}

export interface SolicitarCambioTitularSinMovFisicoResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly idSolicitud?: number;
  readonly estado?: string;
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface SolicitarCathesTabacoElaboradoRequestType {
  readonly auth: AuthType;
  readonly inicial?: 'S' | 'N';
  readonly deposito: number;
  readonly cantidad: number;
}

export interface SolicitarCathesTabacoElaboradoResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arrayCathes?: ArrayCathesType;
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface SolicitarCathesTabacoImportadoRequestType {
  readonly auth: AuthType;
  readonly inicial?: 'S' | 'N';
  readonly nroDespachoImp: string;
  readonly cuitDespachante: number;
  readonly cantBultos: number;
  readonly arrayCantSolicitadas: ArrayCantidadesPorDepositoType;
}

export interface SolicitarCathesTabacoImportadoResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly arrayCathes?: ArrayCathesGeneradosType;
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface SolicitarDesnaturalizacionRequestType {
  readonly auth: AuthType;
  readonly deposito: number;
  readonly fecha: string;
  readonly motivo: string;
  readonly arrayCathes: ArrayCathesType;
}

export interface SolicitarDesnaturalizacionResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly idSolicitud?: number;
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface VincularCathesTabacoElaboradoRequestType {
  readonly auth: AuthType;
  readonly recupero: 'S' | 'N';
  readonly tipoMercaderia: number;
  readonly fechaElaboracion?: string;
  readonly nroOrdenProduccion?: string;
  readonly arrayCathesElaborados: ArrayCathesElaboradosType;
  readonly arrayCathesUsados?: ArrayCathesUsadosType;
  readonly arrayCatasUsados?: ArrayCatasUsadosType;
}

export interface VincularCathesTabacoElaboradoResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

export interface VincularCathesTabacoImportadoRequestType {
  readonly auth: AuthType;
  readonly arrayCathesImp: ArrayDatosTabacoImportadoType;
}

export interface VincularCathesTabacoImportadoResponseType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly observaciones?: ArrayCodigoDescripcionType;
  readonly errores?: ArrayCodigoDescripcionType;
  readonly eventos?: ArrayCodigoDescripcionType;
}

/** Régimen tabacalero. */
export interface Service_wstabaco {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponseType>;
  readonly consultarTiposComprobante: Query<Readonly<Record<string, never>>, ConsultarTiposComprobanteResponseType>;
  readonly consultarTiposMercaderia: Query<Readonly<Record<string, never>>, ConsultarTiposMercaderiaResponseType>;
  readonly consultarTiposProductoElaborado: Query<
    Readonly<Record<string, never>>,
    ConsultarTiposProductoElaboradoResponseType
  >;
  readonly informarParametrosProductivos: Write<
    Omit<InformarParametrosProductivosRequestType, 'auth'>,
    InformarParametrosProductivosResponseType
  >;
  readonly informarExistenciaInicialCata: Write<
    Omit<InformarExistenciaInicialCataRequestType, 'auth'>,
    InformarExistenciaInicialCataResponseType
  >;
  readonly solicitarCathesTabacoElaborado: Write<
    Omit<SolicitarCathesTabacoElaboradoRequestType, 'auth'>,
    SolicitarCathesTabacoElaboradoResponseType
  >;
  readonly solicitarCathesTabacoImportado: Write<
    Omit<SolicitarCathesTabacoImportadoRequestType, 'auth'>,
    SolicitarCathesTabacoImportadoResponseType
  >;
  readonly vincularCathesTabacoElaborado: Write<
    Omit<VincularCathesTabacoElaboradoRequestType, 'auth'>,
    VincularCathesTabacoElaboradoResponseType
  >;
  readonly vincularCathesTabacoImportado: Write<
    Omit<VincularCathesTabacoImportadoRequestType, 'auth'>,
    VincularCathesTabacoImportadoResponseType
  >;
  readonly informarElaboracionProductos: Write<
    Omit<InformarElaboracionProductosRequestType, 'auth'>,
    InformarElaboracionProductosResponseType
  >;
  readonly solicitarDesnaturalizacion: Write<
    Omit<SolicitarDesnaturalizacionRequestType, 'auth'>,
    SolicitarDesnaturalizacionResponseType
  >;
  readonly consultarSolicitudDesnaturalizacion: Query<
    Omit<ConsultarSolicitudDesnaturalizacionRequestType, 'auth'>,
    ConsultarSolicitudDesnaturalizacionResponseType
  >;
  readonly solicitarCambioTitularSinMovFisico: Write<
    Omit<SolicitarCambioTitularSinMovFisicoRequestType, 'auth'>,
    SolicitarCambioTitularSinMovFisicoResponseType
  >;
  readonly confirmarCambioTitularSinMovFisico: Write<
    Omit<ConfirmarCambioTitularSinMovFisicoRequestType, 'auth'>,
    ConfirmarCambioTitularSinMovFisicoResponseType
  >;
  readonly consultarSolicitudCambioTitular: Query<
    Omit<ConsultarSolicitudCambioTitularResquestType, 'auth'>,
    ConsultarSolicitudCambioTitularResponseType
  >;
  readonly consultarSolicCambioTitularPendientes: Query<
    Omit<ConsultarRangoFechasRequestType, 'auth'>,
    ConsultarSolicitudesCambioTitularResponseType
  >;
  readonly consultarSolicCambioTitularAprobadas: Query<
    Omit<ConsultarRangoFechasRequestType, 'auth'>,
    ConsultarSolicitudesCambioTitularResponseType
  >;
  readonly consultarSolicCambioTitularRechazadas: Query<
    Omit<ConsultarRangoFechasRequestType, 'auth'>,
    ConsultarSolicitudesCambioTitularResponseType
  >;
  readonly consultarParametrosProductivos: Query<
    Readonly<Record<string, never>>,
    ConsultarParametrosProductivosResponseType
  >;
  readonly consultarExistenciaInicialCata: Query<
    Omit<ConsultarExistenciaInicialCataRequestType, 'auth'>,
    ConsultarExistenciaInicialCataResponseType
  >;
  readonly consultarTiposEstadoSolicitudCambioTitular: Query<
    Readonly<Record<string, never>>,
    ConsultarTiposEstadoSolicitudCambioTitularResponseType
  >;
  readonly consultarTiposEstadoCathe: Query<Readonly<Record<string, never>>, ConsultarTiposEstadoCatheResponseType>;
  readonly consultarTiposResultadoDesnaturalizacion: Query<
    Readonly<Record<string, never>>,
    ConsultarTiposResultadoDesnaturalizacionResponseType
  >;
  readonly consultarSolicDesnatPendientes: Query<
    Omit<ConsultarRangoFechasRequestType, 'auth'>,
    ConsultarSolicDesnatPendientesResponseType
  >;
  readonly consultarSolicDesnatProcesadas: Query<
    Omit<ConsultarRangoFechasRequestType, 'auth'>,
    ConsultarSolicDesnatProcesadasResponseType
  >;
  readonly consultarElaboracionProductos: Query<
    Omit<ConsultarElaboracionProductosRequestType, 'auth'>,
    ConsultarElaboracionProductosResponseType
  >;
  readonly consultarCathesSolicitados: Query<Omit<ConsultarCathesRequestType, 'auth'>, ConsultarCathesResponseType>;
  readonly consultarCathesVinculados: Query<Omit<ConsultarCathesRequestType, 'auth'>, ConsultarCathesResponseType>;
}
