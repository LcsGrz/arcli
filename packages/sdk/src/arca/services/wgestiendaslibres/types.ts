// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArmarPack {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argArmarPackParams?: ArmarPackParams;
}

export interface ArmarPackParams {
  readonly aduana?: string;
  readonly lugarOperativo?: string;
  readonly NCM?: string;
  readonly codProducto?: string;
  readonly descProducto?: string;
  readonly origen?: string;
  readonly cantidad: number;
  readonly valorUnitarioDol: number;
  readonly transaccion?: string;
  readonly listaItems?: ArrayOfItemPack;
}

export interface ArmarPackResponse {
  readonly ArmarPackResult?: ArmarPackRta;
}

export interface ArmarPackRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly idMovimiento?: string;
}

export interface ArrayOfDetalleDIFE {
  readonly DetalleDIFE?: readonly DetalleDIFE[];
}

export interface ArrayOfDetalleJustificacion {
  readonly DetalleJustificacion?: readonly DetalleJustificacion[];
}

export interface ArrayOfDetalleJustificacionDIFE {
  readonly DetalleJustificacionDIFE?: readonly DetalleJustificacionDIFE[];
}

export interface ArrayOfDetalleMovimiento {
  readonly DetalleMovimiento?: readonly DetalleMovimiento[];
}

export interface ArrayOfDetalleMovimientoMercaderia {
  readonly DetalleMovimientoMercaderia?: readonly DetalleMovimientoMercaderia[];
}

export interface ArrayOfItemPack {
  readonly ItemPack?: readonly ItemPack[];
}

export interface ArrayOfMensaje {
  readonly DetalleError?: readonly Mensaje[];
}

export interface ArrayOfMercaderiaDestruida {
  readonly MercaderiaDestruida?: readonly MercaderiaDestruida[];
}

export interface ArrayOfMercaderiaDevuelta {
  readonly MercaderiaDevuelta?: readonly MercaderiaDevuelta[];
}

export interface ArrayOfMercaderiaIngresada {
  readonly MercaderiaIngresada?: readonly MercaderiaIngresada[];
}

export interface ArrayOfMercaderiaNotaDebitoCredito {
  readonly MercaderiaNotaDebitoCredito?: readonly MercaderiaNotaDebitoCredito[];
}

export interface ArrayOfMercaderiaRETL {
  readonly MercaderiaRETL?: readonly MercaderiaRETL[];
}

export interface ArrayOfMercaderiaVendida {
  readonly MercaderiaVendida?: readonly MercaderiaVendida[];
}

export interface ArrayOfMovimientoMercaderia {
  readonly MovimientoMercaderia?: readonly MovimientoMercaderia[];
}

export interface ArrayOfStockMercaderia {
  readonly StockMercaderia?: readonly StockMercaderia[];
}

export interface ArrayOfString {
  readonly string?: readonly string[];
}

export interface CambiarCodigoProducto {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argCambiarCodigoProductoParams?: CambiarCodigoProductoParams;
}

export interface CambiarCodigoProductoParams {
  readonly NCMAnterior?: string;
  readonly codProductoAnterior?: string;
  readonly NCMNueva?: string;
  readonly codProductoNuevo?: string;
  readonly descProducto?: string;
  readonly transaccion?: string;
}

export interface CambiarCodigoProductoResponse {
  readonly CambiarCodigoProductoResult?: CambiarCodigoProductoRta;
}

export interface CambiarCodigoProductoRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly idMovimiento?: string;
}

export interface ConsultarDIFE {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argConsultarDIFEParams?: ConsultarDIFEParams;
}

export interface ConsultarDIFEParams {
  readonly idDIFE?: string;
  readonly idMovimiento?: string;
  readonly tipoComprobante?: string;
  readonly nroComprobante?: string;
  readonly codEstado?: string;
  readonly fechaDesde: string;
  readonly fechaHasta: string;
}

export interface ConsultarDIFEResponse {
  readonly ConsultarDIFEResult?: ConsultarDIFERta;
}

export interface ConsultarDIFERta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly ListaDIFE?: ArrayOfDetalleDIFE;
}

export interface ConsultarMovimientos {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argConsultarMovimientosParams?: ConsultarMovimientosParams;
}

export interface ConsultarMovimientosParams {
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly FechaDesde: string;
  readonly FechaHasta: string;
}

export interface ConsultarMovimientosResponse {
  readonly ConsultarMovimientosResult?: ConsultarMovimientosRta;
}

export interface ConsultarMovimientosRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly ListaMovimientosMercaderia?: ArrayOfMovimientoMercaderia;
}

export interface ConsultarPack {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argConsultarPackParams?: ConsultarPackParams;
}

export interface ConsultarPackParams {
  readonly CodProducto?: string;
}

export interface ConsultarPackResponse {
  readonly ConsultarPackResult?: ConsultarPackRta;
}

export interface ConsultarPackRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly NCM?: string;
  readonly CodProducto?: string;
  readonly Origen?: string;
  readonly ListaItems?: ArrayOfItemPack;
}

export interface ConsultarStock {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argConsultarStockParams?: ConsultarStockParams;
}

export interface ConsultarStockParams {
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly NCM?: string;
  readonly CodProducto?: string;
  readonly Origen?: string;
}

export interface ConsultarStockResponse {
  readonly ConsultarStockResult?: ConsultarStockRta;
}

export interface ConsultarStockRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly ListaStockMercaderia?: ArrayOfStockMercaderia;
}

export interface DesarmarPack {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argDesarmarPackParams?: DesarmarPackParams;
}

export interface DesarmarPackParams {
  readonly aduana?: string;
  readonly lugarOperativo?: string;
  readonly NCM?: string;
  readonly codProducto?: string;
  readonly origen?: string;
  readonly cantidad: number;
  readonly transaccion?: string;
}

export interface DesarmarPackResponse {
  readonly DesarmarPackResult?: DesarmarPackRta;
}

export interface DesarmarPackRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly idMovimiento?: string;
}

export interface DestruirMercaderia {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argDestruirMercaderiaParams?: DestruirMercaderiaParams;
}

export interface DestruirMercaderiaParams {
  readonly aduana?: string;
  readonly lugarOperativo?: string;
  readonly idComprobante?: string;
  readonly listaMercaderiaDestruida?: ArrayOfMercaderiaDestruida;
  readonly transaccion?: string;
}

export interface DestruirMercaderiaResponse {
  readonly DestruirMercaderiaResult?: DestruirMercaderiaRta;
}

export interface DestruirMercaderiaRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly idMovimiento?: string;
}

export interface DetalleDIFE {
  readonly idDIFE?: string;
  readonly aduana?: string;
  readonly lugarOperativo?: string;
  readonly NCM?: string;
  readonly codProducto?: string;
  readonly descProducto?: string;
  readonly origen?: string;
  readonly cantidad: number;
  readonly tipoComprobante?: string;
  readonly nroComprobante?: string;
  readonly fecha: string;
  readonly fechaVenc: string;
  readonly codEstado?: string;
  readonly motRechazo?: string;
  readonly idLMAN?: string;
  readonly fechaCobroLMAN: string;
  readonly montoLMAN: number;
  readonly dispEximicionPagoLMAN?: string;
  readonly observacionesRegularizacion?: string;
  readonly idMovimiento?: string;
  readonly listaJustificacion?: ArrayOfDetalleJustificacionDIFE;
}

export interface DetalleJustificacion {
  readonly codJustificacion?: string;
  readonly textoJustificacion?: string;
  readonly aduanaJustificacion?: string;
  readonly lugarOperativoJustificacion?: string;
  readonly NCMJustificacion?: string;
  readonly codProductoJustificacion?: string;
  readonly descProductoJustificacion?: string;
  readonly origenJustificacion?: string;
  readonly cantidadJustificacion: number;
}

export interface DetalleJustificacionDIFE {
  readonly codJustificacion?: string;
  readonly textoJustificacion?: string;
  readonly fecJustificacion: string;
  readonly aduanaJustificacion?: string;
  readonly lugarOperativoJustificacion?: string;
  readonly NCMJustificacion?: string;
  readonly codProductoJustificacion?: string;
  readonly descProductoJustificacion?: string;
  readonly origenJustificacion?: string;
  readonly cantidadJustificacion: number;
}

export interface DetalleMovimiento {
  readonly CodMovimiento?: string;
  readonly FechaMovimiento: string;
  readonly AduanaOrigen?: string;
  readonly LugarOperativoOrigen?: string;
  readonly AduanaDestino?: string;
  readonly LugarOperativoDestino?: string;
  readonly IdComprobante?: string;
  readonly EstadoMovimiento?: string;
  readonly listaDetalleMovimientoMercaderia?: ArrayOfDetalleMovimientoMercaderia;
}

export interface DetalleMovimientoMercaderia {
  readonly Origen?: string;
  readonly NCM?: string;
  readonly CodProducto?: string;
  readonly NCMAnterior?: string;
  readonly CodProductoAnterior?: string;
  readonly DescProducto?: string;
  readonly Cantidad: number;
  readonly ValorUnitarioDol: number;
}

export interface DevolverMercaderia {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argDevolverMercaderiaParams?: DevolverMercaderiaParams;
}

export interface DevolverMercaderiaParams {
  readonly aduana?: string;
  readonly lugarOperativo?: string;
  readonly origen?: string;
  readonly idComprobante?: string;
  readonly idActa?: string;
  readonly listaMercaderiaDevuelta?: ArrayOfMercaderiaDevuelta;
  readonly transaccion?: string;
}

export interface DevolverMercaderiaResponse {
  readonly DevolverMercaderiaResult?: DevolverMercaderiaRta;
}

export interface DevolverMercaderiaRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly idMovimiento?: string;
}

export type Dummy = Readonly<Record<string, never>>;

export interface DummyResponse {
  readonly DummyResult?: ResultadoEjecucionDummy;
}

export interface GetMovimiento {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argConsultarMovimientosParams?: GetMovimientoParams;
}

export interface GetMovimientoParams {
  readonly Aduana?: string;
  readonly LugarOperativo?: string;
  readonly IdMovimiento?: string;
}

export interface GetMovimientoResponse {
  readonly GetMovimientoResult?: GetMovimientoRta;
}

export interface GetMovimientoRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly ListaDetalleMov?: ArrayOfDetalleMovimiento;
}

export interface IngresarMercaderia {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argIngresarMercaderiaParams?: IngresarMercaderiaParams;
}

export interface IngresarMercaderiaParams {
  readonly aduana?: string;
  readonly lugarOperativo?: string;
  readonly idComprobante?: string;
  readonly origen?: string;
  readonly comprobanteAsociado?: string;
  readonly transaccion?: string;
  readonly ListaMercaderiaIngresada?: ArrayOfMercaderiaIngresada;
}

export interface IngresarMercaderiaResponse {
  readonly IngresarMercaderiaResult?: IngresarMercaderiaRta;
}

export interface IngresarMercaderiaRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly id?: string;
  readonly idMovimiento?: string;
}

export interface ItemPack {
  readonly NCMItem?: string;
  readonly codProductoItem?: string;
  readonly origenItem?: string;
  readonly cantidadItem: number;
}

export interface Mensaje {
  readonly Codigo: number | null;
  readonly Descripcion?: string;
  readonly DescripcionDetallada?: string;
  readonly TextoAclaratorio?: string;
  readonly DescripcionAdicional?: string;
  readonly Parametros?: ArrayOfString;
}

export interface MercaderiaDestruida {
  readonly NCM?: string;
  readonly codProducto?: string;
  readonly descProducto?: string;
  readonly origen?: string;
  readonly cantidad: number;
}

export interface MercaderiaDevuelta {
  readonly NCM?: string;
  readonly codProducto?: string;
  readonly descProducto?: string;
  readonly cantidad: number;
}

export interface MercaderiaIngresada {
  readonly NCM?: string;
  readonly codProducto?: string;
  readonly descProducto?: string;
  readonly cantidad: number;
  readonly valorUnitarioDol: number;
}

export interface MercaderiaNotaDebitoCredito {
  readonly NCM?: string;
  readonly codProducto?: string;
  readonly descProducto?: string;
  readonly origen?: string;
  readonly cantidad: number;
  readonly valorUnitarioDol: number;
}

export interface MercaderiaRETL {
  readonly NCM?: string;
  readonly codProducto?: string;
  readonly descProducto?: string;
  readonly origen?: string;
  readonly cantidad: number;
}

export interface MercaderiaVendida {
  readonly NCM?: string;
  readonly codProducto?: string;
  readonly descProducto?: string;
  readonly origen?: string;
  readonly cantidad: number;
  readonly valorUnitarioDol: number;
}

export interface MovimientoMercaderia {
  readonly CodMovimiento?: string;
  readonly fechaMovimiento: string;
  readonly idMovimiento?: string;
}

export interface RegistrarJustificacionDIFE {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argRegistrarJustificacionDIFEParams?: RegistrarJustificacionDIFEParams;
}

export interface RegistrarJustificacionDIFEParams {
  readonly idDIFE?: string;
  readonly listaJustificacion?: ArrayOfDetalleJustificacion;
  readonly transaccion?: string;
}

export interface RegistrarJustificacionDIFEResponse {
  readonly RegistrarJustificacionDIFEResult?: RegistrarJustificacionDIFERta;
}

export interface RegistrarJustificacionDIFERta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly idMovimiento?: string;
}

export interface RegistrarNotaDebitoCredito {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argRegistrarNotaDebitoCreditoParams?: RegistrarNotaDebitoCreditoParams;
}

export interface RegistrarNotaDebitoCreditoParams {
  readonly aduana?: string;
  readonly lugarOperativo?: string;
  readonly aduanaDestino?: string;
  readonly lugarOperativoDestino?: string;
  readonly tipoComprobante?: string;
  readonly nroComprobante?: string;
  readonly fechaComprobante: string;
  readonly tipoComprobanteAsociado?: string;
  readonly nroComprobanteAsociado?: string;
  readonly tipoLocal?: string;
  readonly indContingencia?: string;
  readonly transaccion?: string;
  readonly listaMercaderiaNotaDebitoCredito?: ArrayOfMercaderiaNotaDebitoCredito;
}

export interface RegistrarNotaDebitoCreditoResponse {
  readonly RegistrarNotaDebitoCreditoResult?: RegistrarNotaDebitoCreditoRta;
}

export interface RegistrarNotaDebitoCreditoRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly idMovimiento?: string;
}

export interface ResultadoEjecucionDummy {
  readonly AppServer?: string;
  readonly DbServer?: string;
  readonly AuthServer?: string;
}

export interface SalidaParticular {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argSalidaParticularParams?: SalidaParticularParams;
}

export interface SalidaParticularParams {
  readonly aduana?: string;
  readonly lugarOperativo?: string;
  readonly idDeclaracion?: string;
  readonly precinto?: string;
  readonly contenedor?: string;
  readonly nombrePortador?: string;
  readonly tipoDocPortador?: string;
  readonly nroDocPortador?: string;
  readonly transaccion?: string;
}

export interface SalidaParticularResponse {
  readonly SalidaParticularResult?: SalidaParticularRta;
}

export interface SalidaParticularRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly nroSalida?: string;
}

export interface StockMercaderia {
  readonly NCM?: string;
  readonly CodProducto?: string;
  readonly Origen?: string;
  readonly Cantidad: number;
  readonly EsPack?: string;
}

export interface TrasladarMercaderia {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argTrasladarMercaderiaParams?: TrasladarMercaderiaParams;
}

export interface TrasladarMercaderiaParams {
  readonly aduanaOrigen?: string;
  readonly lugarOperativoOrigen?: string;
  readonly aduanaDestino?: string;
  readonly lugarOperativoDestino?: string;
  readonly valorTotalMercaderia: number;
  readonly nroPoliza?: string;
  readonly nroCarro?: string;
  readonly tipoTraslado?: string;
  readonly transaccion?: string;
  readonly listaMercaderiaRETL?: ArrayOfMercaderiaRETL;
}

export interface TrasladarMercaderiaResponse {
  readonly TrasladarMercaderiaResult?: TrasladarMercaderiaRta;
}

export interface TrasladarMercaderiaRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly IdRETL?: string;
  readonly idMovimiento?: string;
}

export interface VentaMercaderia {
  readonly argWSAutenticacionEmpresa?: WSAutenticacionEmpresa;
  readonly argVentaMercaderiaParams?: VentaMercaderiaParams;
}

export interface VentaMercaderiaParams {
  readonly aduana?: string;
  readonly lugarOperativo?: string;
  readonly tipoLocal?: string;
  readonly docIdentidad?: string;
  readonly nacionalidad?: string;
  readonly edad: number;
  readonly tipoComprobante?: string;
  readonly nroComprobante?: string;
  readonly indContingencia?: string;
  readonly nroVuelo?: string;
  readonly listaMercaderiaVendida?: ArrayOfMercaderiaVendida;
  readonly transaccion?: string;
}

export interface VentaMercaderiaResponse {
  readonly VentaMercaderiaResult?: VentaMercaderiaRta;
}

export interface VentaMercaderiaRta {
  readonly ListaErrores?: ArrayOfMensaje;
  readonly Server?: string;
  readonly TimeStamp: string;
  readonly idMovimiento?: string;
}

export interface WSAutenticacionEmpresa {
  readonly Token?: string;
  readonly Sign?: string;
  readonly CuitEmpresaConectada: number;
  readonly TipoAgente?: string;
  readonly Rol?: string;
}

/** Aduana: tiendas libres. */
export interface Service_wgestiendaslibres {
  /** Registro del Ingreso de Mercaderia de origen Nacional o Extranjero */
  readonly IngresarMercaderia: Write<
    Omit<IngresarMercaderia, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    IngresarMercaderiaResponse
  >;
  /** Registro de una operacion de Venta de Mercaderia efectuada en Tiendas Libres */
  readonly VentaMercaderia: Write<
    Omit<VentaMercaderia, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    VentaMercaderiaResponse
  >;
  /** Registro del Traslado de Mercaderia entre Depositos del Permisionario RETL o VATR */
  readonly TrasladarMercaderia: Write<
    Omit<TrasladarMercaderia, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    TrasladarMercaderiaResponse
  >;
  /** Registro de la Destruccion de Mercaderia afectada a su comercializacion en Tiendas Libres */
  readonly DestruirMercaderia: Write<
    Omit<DestruirMercaderia, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    DestruirMercaderiaResponse
  >;
  /** Registro de la Devolucion de Mercaderia al Proveedor */
  readonly DevolverMercaderia: Write<
    Omit<DevolverMercaderia, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    DevolverMercaderiaResponse
  >;
  /** Registro del las Notas de Credito o Debito que se generan a partir de una Venta previa en Tiendas Libres */
  readonly RegistrarNotaDebitoCredito: Write<
    Omit<RegistrarNotaDebitoCredito, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    RegistrarNotaDebitoCreditoResponse
  >;
  /** Registro del Armado de Packs de productos para su comercializacion en Tiendas Libres */
  readonly ArmarPack: Write<
    Omit<ArmarPack, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    ArmarPackResponse
  >;
  /** Registro de la accion de Desarmar Packs de mercaderias no vendidos */
  readonly DesarmarPack: Write<
    Omit<DesarmarPack, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    DesarmarPackResponse
  >;
  /** Registro del cambio de un Código de Producto y/o Posicion Arancelaria */
  readonly CambiarCodigoProducto: Write<
    Omit<CambiarCodigoProducto, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    CambiarCodigoProductoResponse
  >;
  /** Registro de justificaciones por las DIFE emitidas por ventas de productos con stock en negativo */
  readonly RegistrarJustificacionDIFE: Write<
    Omit<RegistrarJustificacionDIFE, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    RegistrarJustificacionDIFEResponse
  >;
  /** Consulta del Stock registrado para un Deposito */
  readonly ConsultarStock: Query<
    Omit<ConsultarStock, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    ConsultarStockResponse
  >;
  /** Consulta de los Movimientos de Mercaderia registrados en un periodo determinado */
  readonly ConsultarMovimientos: Query<
    Omit<ConsultarMovimientos, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    ConsultarMovimientosResponse
  >;
  /** Consulta del Detalle de un Movimiento de Mercaderia en particular */
  readonly GetMovimiento: Query<
    Omit<GetMovimiento, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    GetMovimientoResponse
  >;
  /** Consulta de la Mercaderia individual que conforman un Pack de productos */
  readonly ConsultarPack: Query<
    Omit<ConsultarPack, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    ConsultarPackResponse
  >;
  /** Consulta de DIFE generadas por ventas de productos con stock en negativo */
  readonly ConsultarDIFE: Query<
    Omit<ConsultarDIFE, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    ConsultarDIFEResponse
  >;
  /** Salida y Control de Salida de Oficio */
  readonly SalidaParticular: Write<
    Omit<SalidaParticular, 'argWSAutenticacionEmpresa'> & {
      readonly argWSAutenticacionEmpresa: Omit<WSAutenticacionEmpresa, 'CuitEmpresaConectada' | 'Sign' | 'Token'>;
    },
    SalidaParticularResponse
  >;
  readonly Dummy: Query<Dummy, DummyResponse>;
}
