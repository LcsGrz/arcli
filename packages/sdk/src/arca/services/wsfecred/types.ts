// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface AceptarFECredRequestType {
  readonly authRequest: AuthRequestType;
  readonly idCtaCte: IdCtaCteType;
  readonly arrayConfirmarNotasDC?: ArrayConfirmarNotasType;
  readonly arrayFormasCancelacion?: ArrayCodigosDescripcionesType;
  readonly arrayRetenciones?: ArrayRetencionesType;
  readonly arrayAjustesOperacion?: ArrayAjustesOperacionType;
  readonly tipoCancelacion?: 'PAR' | 'TOT';
  readonly importeCancelado?: number;
  readonly importeTotalRetPesos?: number;
  readonly importeEmbargoPesos?: number;
  readonly saldoAceptado: number;
  readonly codMoneda: string;
  readonly cotizacionMonedaUlt: number;
  readonly informaCBU?: 'S' | 'N';
  readonly CBUComprador?: string;
}

export interface AjusteOperacionType {
  readonly codigo: number;
  readonly importe: number;
}

export interface ArrayAjustesOperacionType {
  readonly ajuste: readonly AjusteOperacionType[];
}

export interface ArrayCodigosDescripcionesStringType {
  readonly codigoDescripcionString: readonly CodigoDescripcionStringType[];
}

export interface ArrayCodigosDescripcionesType {
  readonly codigoDescripcion: readonly CodigoDescripcionType[];
}

export interface ArrayComprobantesType {
  readonly comprobante: readonly ComprobanteType[];
}

export interface ArrayConfirmarNotasType {
  readonly confirmarNota: readonly ConfirmarNotaDCType[];
}

export interface ArrayCuentasEnAgenteType {
  readonly cuentaEnAgente: readonly CuentaEnAgenteType[];
}

export interface ArrayFacturasAgtDptoCltvType {
  readonly facturaInformada: readonly FacturaInformadaAgtDptoCltvType[];
}

export interface ArrayHistorialEstadosComprobanteType {
  readonly estadoHistorico: readonly EstadoCmpType[];
}

export interface ArrayHistorialEstadosCtaCteType {
  readonly estadoHistorico: readonly EstadoCtaCteType[];
}

export interface ArrayIdsComprobantesType {
  readonly idsComprobantes: readonly IdComprobanteType[];
}

export interface ArrayInfosCtaCteType {
  readonly infoCtaCte: readonly InfoCtaCteType[];
}

export interface ArrayItemsType {
  readonly item: readonly ItemType[];
}

export interface ArrayMotivosRechazoType {
  readonly motivoRechazo: readonly MotivoRechazoType[];
}

export interface ArrayOtrosTributosType {
  readonly otroTributo: readonly OtroTributoType[];
}

export interface ArrayRetencionesType {
  readonly retencion: readonly RetencionType[];
}

export interface ArraySubtotalesIVAType {
  readonly subtotalIVA: readonly SubtotalIVAType[];
}

export interface ArrayTexto250SimpleType {
  readonly texto: readonly string[];
}

export interface ArrayTiposRetencionesType {
  readonly tipoRetencion: readonly TipoRetencionType[];
}

export interface AuthRequestType {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface CodigoDescripcionStringType {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface CodigoDescripcionType {
  readonly codigo: number;
  readonly descripcion: string;
}

export interface ComprobanteType {
  readonly cuitEmisor: number;
  readonly razonSocialEmi: string;
  readonly codTipoCmp: number;
  readonly ptovta: number;
  readonly nroCmp: number;
  readonly cuitReceptor: number;
  readonly razonSocialRecep: string;
  readonly tipoCodAuto: 'A' | 'E';
  readonly codAutorizacion: number;
  readonly fechaEmision: string;
  readonly fechaPuestaDispo?: string;
  readonly fechaVenPago?: string;
  readonly fechaVenAcep?: string;
  readonly importeTotal: number;
  readonly codMoneda: string;
  readonly cotizacionMoneda: number;
  readonly CBUEmisor?: string;
  readonly AliasEmisor?: string;
  readonly esAnulacion?: 'S' | 'N';
  readonly esPostAceptacion?: 'S' | 'N';
  readonly idComprobanteAsociado?: IdComprobanteType;
  readonly referenciasComerciales?: ArrayTexto250SimpleType;
  readonly arraySubtotalesIVA?: ArraySubtotalesIVAType;
  readonly arrayOtrosTributos?: ArrayOtrosTributosType;
  readonly arrayItems?: ArrayItemsType;
  readonly datosGenerales?: string;
  readonly datosComerciales?: string;
  readonly leyendaComercial?: string;
  readonly codCtaCte: number;
  readonly estado: EstadoCmpType;
  readonly tipoAcep?: 'Tacita' | 'Expresa';
  readonly fechaHoraAcep?: string;
  readonly arrayMotivosRechazo?: ArrayMotivosRechazoType;
  readonly opcionTransferencia?: 'SCA' | 'ADC';
  readonly infoTransferencia?: InfoTransferenciaType;
}

export interface ConfirmarNotaDCType {
  readonly acepta: 'S' | 'N';
  readonly idNota: IdComprobanteType;
}

export interface ConsultarCmpReturnType {
  readonly arrayComprobantes?: ArrayComprobantesType;
  readonly nroPagina?: number;
  readonly hayMas?: 'S' | 'N';
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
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
}

export interface ConsultarComprobanteRequestType {
  readonly authRequest: AuthRequestType;
  readonly rolCUITRepresentada: 'Emisor' | 'Receptor';
  readonly CUITContraparte?: number;
  readonly codTipoCmp?: number;
  readonly estadoCmp?: 'PendienteRecepcion' | 'Recepcionado' | 'Aceptado' | 'Rechazado' | 'InformadaAgDpto';
  readonly fecha?: FiltroFechaType;
  readonly codCtaCte?: number;
  readonly estadoCtaCte?: 'Modificable' | 'Aceptada' | 'Rechazada' | 'CanceladaTotal' | 'InformadaAgDpto';
  readonly nroPagina?: number;
}

export interface ConsultarComprobantesResponseType {
  readonly consultarCmpReturn: ConsultarCmpReturnType;
}

export interface ConsultarCtaCteRequestType {
  readonly authRequest: AuthRequestType;
  readonly idCtaCte: IdCtaCteType;
}

export interface ConsultarCtaCteResponseType {
  readonly consultarCtaCteReturn: ConsultarCtaCteReturnType;
}

export interface ConsultarCtaCteReturnType {
  readonly ctaCte?: CuentaCorrienteType;
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarCtasCtesRequestType {
  readonly authRequest: AuthRequestType;
  readonly rolCUITRepresentada: 'Emisor' | 'Receptor';
  readonly CUITContraparte?: number;
  readonly fecha?: FiltroFechaType;
  readonly estadoCtaCte?: 'Modificable' | 'Aceptada' | 'Rechazada' | 'CanceladaTotal' | 'InformadaAgDpto';
  readonly nroPagina?: number;
  readonly opcionTransferencia?: 'SCA' | 'ADC';
}

export interface ConsultarCtasCtesResponseType {
  readonly consultarCtasCtesReturn: ConsultarCtasCtesReturnType;
}

export interface ConsultarCtasCtesReturnType {
  readonly arrayInfosCtaCte?: ArrayInfosCtaCteType;
  readonly nroPagina?: number;
  readonly hayMas?: 'S' | 'N';
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarCuentasEnAgtDptoCltvRequestType {
  readonly authRequest: AuthRequestType;
}

export interface ConsultarCuentasEnAgtDptoCltvReturnType {
  readonly arrayCuentasEnAgente?: ArrayCuentasEnAgenteType;
  readonly arrayObservacion?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarFacturasAgtDptoCltvRequestType {
  readonly authRequest: AuthRequestType;
  readonly idCtaCte?: IdCtaCteType;
  readonly filtroFecha?: FiltroFechaType;
}

export interface ConsultarFacturasAgtDptoCltvResponseType {
  readonly consultarFacturasAgtDptoCltvReturn: ConsultarFacturasAgtDptoCltvReturnType;
}

export interface ConsultarFacturasAgtDptoCltvReturnType {
  readonly arrayFacturasAgtDptoCltv?: ArrayFacturasAgtDptoCltvType;
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarHistorialEstadosComprobanteRequestType {
  readonly authRequest: AuthRequestType;
  readonly idComprobante: IdComprobanteType;
}

export interface ConsultarHistorialEstadosComprobanteResponseType {
  readonly consultarHistorialEstadosComprobanteReturn: ConsultarHistorialEstadosComprobanteReturnType;
}

export interface ConsultarHistorialEstadosComprobanteReturnType {
  readonly idComprobante: IdComprobanteType;
  readonly arrayHistorialEstados: ArrayHistorialEstadosComprobanteType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarHistorialEstadosCtaCteRequestType {
  readonly authRequest: AuthRequestType;
  readonly idCtaCte: IdCtaCteType;
}

export interface ConsultarMontoObligadoRecepcionRequestType {
  readonly authRequest: AuthRequestType;
  readonly cuitConsultada: number;
  readonly fechaEmision: string;
}

export interface ConsultarMontoObligadoRecepcionResponseType {
  readonly consultarMontoObligadoRecepcionReturn: ConsultarMontoObligadoRecepcionReturnType;
}

export interface ConsultarMontoObligadoRecepcionReturnType {
  readonly obligado?: 'S' | 'N';
  readonly montoDesde?: number;
  readonly arrayObservacion?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface ConsultarTiposRetencionesResponseType {
  readonly consultarTiposRetencionesReturn: ConsultarTiposRetencionesReturnType;
}

export interface ConsultarTiposRetencionesReturnType {
  readonly arrayTiposRetenciones?: ArrayTiposRetencionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface CuentaCorrienteType {
  readonly codCtaCte: number;
  readonly estadoCtaCte: EstadoCtaCteType;
  readonly factura: ComprobanteType;
  readonly arrayNotasDCAsociadas?: ArrayComprobantesType;
  readonly arrayFormasCancelacion?: ArrayCodigosDescripcionesType;
  readonly arrayRetenciones?: ArrayRetencionesType;
  readonly arrayAjustesOperacion?: ArrayAjustesOperacionType;
  readonly importeInicial: number;
  readonly importeTotalNotasDC?: number;
  readonly importeCancelado?: number;
  readonly importeTotalRetPesos?: number;
  readonly importeEmbargoPesos?: number;
  readonly saldoAceptado?: number;
  readonly saldo: number;
  readonly codMoneda: string;
  readonly cotizacionMonedaUlt: number;
}

export interface CuentaEnAgenteType {
  readonly cuitAgente: number;
  readonly razonSocialAgente?: string;
  readonly idCuenta: string;
  readonly denominacion?: string;
}

export interface DummyResponseType {
  readonly dummyReturn: DummyReturnType;
}

export interface DummyReturnType {
  readonly appserver: string;
  readonly authserver: string;
  readonly dbserver: string;
}

export interface EstadoCmpType {
  readonly estado: 'PendienteRecepcion' | 'Recepcionado' | 'Aceptado' | 'Rechazado' | 'InformadaAgDpto';
  readonly fechaHoraEstado: string;
}

export interface EstadoCtaCteType {
  readonly estado: 'Modificable' | 'Aceptada' | 'Rechazada' | 'CanceladaTotal' | 'InformadaAgDpto';
  readonly fechaHoraEstado: string;
}

export interface FacturaInformadaAgtDptoCltvType {
  readonly idFactura: IdComprobanteType;
  readonly infoAgtDptoCltv: InfoAgtDptoCltvType;
}

export interface FiltroFechaType {
  readonly tipo: 'Emision' | 'PuestaDispo' | 'VenPago' | 'VenAcep' | 'Acep' | 'InfoAgDptoCltv';
  readonly desde: string;
  readonly hasta: string;
}

export interface IdComprobanteType {
  readonly CUITEmisor: number;
  readonly codTipoCmp: number;
  readonly ptoVta: number;
  readonly nroCmp: number;
}

export interface IdCtaCteType {
  readonly codCtaCte?: number;
  readonly idFactura?: IdComprobanteType;
}

export interface InfoAgtDptoCltvType {
  readonly fechaInfo: string;
  readonly ctaAgente: CuentaEnAgenteType;
  readonly recibida: 'S' | 'N';
  readonly fechaLectura?: string;
  readonly fechaRecep?: string;
  readonly aceptada?: 'S' | 'N';
  readonly motivoRechazo?: string;
  readonly idPagoAgtDptoCltv?: string;
  readonly CBUAgtDptoCltv?: string;
}

export interface InfoCtaCteType {
  readonly codCtaCte: number;
  readonly estadoCtaCte: EstadoCtaCteType;
  readonly idFacturaCredito: IdComprobanteType;
  readonly importeTotalFC: number;
  readonly saldo: number;
  readonly saldoAceptado?: number;
  readonly codMoneda: string;
  readonly opcionTransferencia: 'SCA' | 'ADC';
}

export interface InfoSCAType {
  readonly fechaAceptacionFactura: string;
  readonly informaCBUReceptor: 'S' | 'N';
  readonly CBUReceptor?: string;
  readonly CBUValidada?: 'S' | 'N';
  readonly fechaLecturaSCA?: string;
}

export interface InfoTransferenciaType {
  readonly infoAgtDptoCltv?: InfoAgtDptoCltvType;
  readonly infoSCA?: InfoSCAType;
}

export interface InformarCancelacionTotalFECredRequestType {
  readonly authRequest: AuthRequestType;
  readonly idCtaCte: IdCtaCteType;
  readonly arrayFormasCancelacion: ArrayCodigosDescripcionesType;
  readonly importeCancelacion: number;
}

export interface InformarFacturaAgtDptoCltvRequestType {
  readonly authRequest: AuthRequestType;
  readonly idCtaCte: IdCtaCteType;
  readonly ctaAgente: CuentaEnAgenteType;
}

export interface ItemType {
  readonly orden: number;
  readonly unidadesMtx?: number;
  readonly codigoMtx?: string;
  readonly codigo?: string;
  readonly descripcion: string;
  readonly codNomMercosur?: string;
  readonly cantidad?: number;
  readonly codigoUnidadMedida?: number;
  readonly precioUnitario?: number;
  readonly importeBonificacion?: number;
  readonly codigoCondicionIVA: number;
  readonly importeIVA?: number;
  readonly importeItem: number;
}

export interface ModificarOpcionTransferenciaRequestType {
  readonly authRequest: AuthRequestType;
  readonly idCtaCte: IdCtaCteType;
  readonly opcionTransferencia: 'SCA' | 'ADC';
}

export interface MotivoRechazoType {
  readonly codMotivo: number;
  readonly descMotivo: string;
  readonly justificacion: string;
}

export interface ObtenerRemitosRequestType {
  readonly authRequest: AuthRequestType;
  readonly idComprobante: IdComprobanteType;
}

export interface ObtenerRemitosResponseType {
  readonly obtenerRemitosReturn: ObtenerRemitosReturnType;
}

export interface ObtenerRemitosReturnType {
  readonly arrayIdsRemitos?: ArrayIdsComprobantesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface OperacionFECredResponseType {
  readonly operacionFECredReturn: OperacionFECredReturnType;
}

export interface OperacionFECredReturnType {
  readonly resultado: 'A' | 'O' | 'R';
  readonly idCtaCte: IdCtaCteType;
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface OtroTributoType {
  readonly codigo: number;
  readonly detalle?: string;
  readonly baseImponible: number;
  readonly importe: number;
}

export interface RechazarFECredRequestType {
  readonly authRequest: AuthRequestType;
  readonly idCtaCte: IdCtaCteType;
  readonly arrayMotivosRechazo: ArrayMotivosRechazoType;
}

export interface RechazarNotaDCRequestType {
  readonly authRequest: AuthRequestType;
  readonly idComprobante: IdComprobanteType;
  readonly arrayMotivosRechazo: ArrayMotivosRechazoType;
}

export interface RechazarNotaDCResponseType {
  readonly rechazarNotaDCReturn: RechazarNotaDCReturnType;
}

export interface RechazarNotaDCReturnType {
  readonly idComprobante: IdComprobanteType;
  readonly resultado: 'A' | 'O' | 'R';
  readonly evento?: CodigoDescripcionType;
  readonly arrayObservaciones?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface RetencionType {
  readonly codTipo: number;
  readonly importe: number;
  readonly porcentaje: number;
  readonly descMotivo?: string;
}

export interface SubtotalIVAType {
  readonly codigo: number;
  readonly baseImponible: number;
  readonly importe: number;
}

export interface TipoRetencionType {
  readonly codigoJurisdiccion: number;
  readonly descripcionJurisdiccion: string;
  readonly porcentajeRetencion: number;
}

export interface consultarCuentasEnAgtDptoCltvResponseType {
  readonly consultarCuentasEnAgtDptoCltvReturn: ConsultarCuentasEnAgtDptoCltvReturnType;
}

export interface consultarHistorialEstadosCtaCteResponseType {
  readonly consultarHistorialEstadosCtaCteReturn: consultarHistorialEstadosCtaCteReturnType;
}

export interface consultarHistorialEstadosCtaCteReturnType {
  readonly idCtaCte: IdCtaCteType;
  readonly arrayHistorialEstados: ArrayHistorialEstadosCtaCteType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

export interface consultarObligadoRecepcionRequestType {
  readonly authRequest: AuthRequestType;
  readonly cuitConsultada: number;
}

export interface consultarObligadoRecepcionResponseType {
  readonly consultarObligadoRecepcionReturn: consultarObligadoRecepcionReturnType;
}

export interface consultarObligadoRecepcionReturnType {
  readonly respuesta?: 'S' | 'N';
  readonly desde?: string;
  readonly arrayObservacion?: ArrayCodigosDescripcionesType;
  readonly arrayErrores?: ArrayCodigosDescripcionesType;
  readonly arrayErroresFormato?: ArrayCodigosDescripcionesStringType;
}

/** Registro de Facturas de Crédito Electrónicas. */
export interface Service_wsfecred {
  /** Metodo dummy. */
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponseType>;
  /** Método que permite obtener información sobre los comprobates Emitidos y Recibidos. */
  readonly consultarComprobantes: Query<
    Omit<ConsultarComprobanteRequestType, 'authRequest'>,
    ConsultarComprobantesResponseType
  >;
  /** Método que permite al Comprador rechazar Notas de Débito / Crédito individualmente para desafectarlas del cálculo del saldo de la Cta. Cte. vinculada. */
  readonly rechazarNotaDC: Write<Omit<RechazarNotaDCRequestType, 'authRequest'>, RechazarNotaDCResponseType>;
  /** Método que permite obtener las cuentas corrientes que fueron generadas a partir de la facturación, que coinciden con los parámetros de búsqueda. */
  readonly consultarCtasCtes: Query<Omit<ConsultarCtasCtesRequestType, 'authRequest'>, ConsultarCtasCtesResponseType>;
  /** Método que permite obtener el detalle y composición de una cuenta corriente. */
  readonly consultarCtaCte: Query<Omit<ConsultarCtaCteRequestType, 'authRequest'>, ConsultarCtaCteResponseType>;
  /** Método por el cual el Comprador informa que le ha cancelado (pagado) totalmente la deuda al vendedor, debiendo indicar la forma de pago.Solo puede cancelar las aceptadas dentros de los plazos establecidos */
  readonly informarCancelacionTotalFECred: Write<
    Omit<InformarCancelacionTotalFECredRequestType, 'authRequest'>,
    OperacionFECredResponseType
  >;
  /** Método que permite al Comprador Aceptar el saldo actual de la Cta. Cte. de una Factura de Crédito pudiendo indicar: pagos parciales, retenciones y/o embargos. */
  readonly aceptarFECred: Write<Omit<AceptarFECredRequestType, 'authRequest'>, OperacionFECredResponseType>;
  /** Método que permite al Comprador Rechazar la Cta. Cte. de una Factura de Crédito debiendo indicar el motivo del rechazo. */
  readonly rechazarFECred: Write<Omit<RechazarFECredRequestType, 'authRequest'>, OperacionFECredResponseType>;
  /** Método que permite al Vendedor solicitar la transeferencia (al Agente de Depósito Colectivo) de la factura de crédito con el saldo resultante de la cuenta corriente vinculada aceptada por el comprador, debiendo indicar la Cuenta del Agente de Deposito Colectivo. */
  readonly informarFacturaAgtDptoCltv: Write<
    Omit<InformarFacturaAgtDptoCltvRequestType, 'authRequest'>,
    OperacionFECredResponseType
  >;
  /** Método que permite obtener información sobre las transeferencias realizadas al Agente de Depósito Colectivo. */
  readonly consultarFacturasAgtDptoCltv: Query<
    Omit<ConsultarFacturasAgtDptoCltvRequestType, 'authRequest'>,
    ConsultarFacturasAgtDptoCltvResponseType
  >;
  /** Método que permite al Vendedor consultar sus cuentas en sus Agentes de Deposito Colectivo */
  readonly consultarCuentasEnAgtDptoCltv: Query<
    Readonly<Record<string, never>>,
    consultarCuentasEnAgtDptoCltvResponseType
  >;
  /** Método que permite a partir de una CUIT conocer su obligación respecto a la emisión o recepción de facturas de créditos */
  readonly consultarObligadoRecepcion: Query<
    Omit<consultarObligadoRecepcionRequestType, 'authRequest'>,
    consultarObligadoRecepcionResponseType
  >;
  /** Método que permite consultar los tipos de retenciones habilitadas con sus respectivos porcentajes. */
  readonly consultarTiposRetenciones: Query<Readonly<Record<string, never>>, ConsultarTiposRetencionesResponseType>;
  /** Método que permite listar los tipos de motivos de rechazo habilitados para una cta. cte. */
  readonly consultarTiposMotivosRechazo: Query<Readonly<Record<string, never>>, ConsultarCodigoDescripcionResponseType>;
  /** Método que permite listar los tipos de formas de pago habilitados para una factura de crédito. */
  readonly consultarTiposFormasCancelacion: Query<
    Readonly<Record<string, never>>,
    ConsultarCodigoDescripcionResponseType
  >;
  readonly obtenerRemitos: Query<Omit<ObtenerRemitosRequestType, 'authRequest'>, ObtenerRemitosResponseType>;
  readonly consultarHistorialEstadosComprobante: Query<
    Omit<ConsultarHistorialEstadosComprobanteRequestType, 'authRequest'>,
    ConsultarHistorialEstadosComprobanteResponseType
  >;
  readonly consultarHistorialEstadosCtaCte: Query<
    Omit<ConsultarHistorialEstadosCtaCteRequestType, 'authRequest'>,
    consultarHistorialEstadosCtaCteResponseType
  >;
  readonly consultarTiposAjustesOperacion: Query<
    Readonly<Record<string, never>>,
    ConsultarCodigoDescripcionResponseType
  >;
  readonly consultarMontoObligadoRecepcion: Query<
    Omit<ConsultarMontoObligadoRecepcionRequestType, 'authRequest'>,
    ConsultarMontoObligadoRecepcionResponseType
  >;
  readonly modificarOpcionTransferencia: Write<
    Omit<ModificarOpcionTransferenciaRequestType, 'authRequest'>,
    OperacionFECredResponseType
  >;
}
