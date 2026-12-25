// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface AjusteRespuesta {
  readonly tipoAjuste?: number;
  readonly esDevolucionMercaderia?: boolean;
}

export interface Auth {
  readonly token: string;
  readonly sign: string;
  readonly cuitRepresentada: number;
}

export interface AutorizacionLiquidacionRespuesta {
  readonly cae?: number;
  readonly fechaVencimientoCae?: string;
  readonly fechaProcesoAFIP?: string;
}

export interface CodigoDescripcion {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface Comprobante {
  readonly puntoVenta: number;
  readonly tipoComprobante: number;
  readonly nroComprobante: number;
}

export interface CondicionVentaRespuesta {
  readonly codigo?: number;
  readonly detalle?: string;
}

export interface CondicionVentaSolicitud {
  readonly codigo: number;
  readonly detalle?: string;
}

export interface ConsultarCondicionesVentaRequest {
  readonly auth: Auth;
}

export interface ConsultarCondicionesVentaResponse {
  readonly respuesta: ConsultarCondicionesVentaRespuesta;
}

export interface ConsultarCondicionesVentaRespuesta {
  readonly condicionVenta?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarLiquidacionPorNroComprobanteRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarLiquidacionPorNroComprobanteSolicitud;
}

export interface ConsultarLiquidacionPorNroComprobanteResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface ConsultarLiquidacionPorNroComprobanteSolicitud {
  readonly comprobante: Comprobante;
}

export interface ConsultarLocalidadesPorProvinciaRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarLocalidadesPorProvinciaSolicitud;
}

export interface ConsultarLocalidadesPorProvinciaResponse {
  readonly respuesta: ConsultarLocalidadesPorProvinciaRespuesta;
}

export interface ConsultarLocalidadesPorProvinciaRespuesta {
  readonly localidad?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarLocalidadesPorProvinciaSolicitud {
  readonly codProvincia: number;
}

export interface ConsultarMediosPagoRequest {
  readonly auth: Auth;
}

export interface ConsultarMediosPagoResponse {
  readonly respuesta: ConsultarMediosPagoRespuesta;
}

export interface ConsultarMediosPagoRespuesta {
  readonly medioPago?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarOtrosConceptosRequest {
  readonly auth: Auth;
}

export interface ConsultarOtrosConceptosResponse {
  readonly respuesta: ConsultarOtrosConceptosRespuesta;
}

export interface ConsultarOtrosConceptosRespuesta {
  readonly concepto?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarProvinciasRequest {
  readonly auth: Auth;
}

export interface ConsultarProvinciasResponse {
  readonly respuesta: ConsultarProvinciasRespuesta;
}

export interface ConsultarProvinciasRespuesta {
  readonly provincia?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarPuntosVentaRequest {
  readonly auth: Auth;
}

export interface ConsultarPuntosVentaResponse {
  readonly respuesta: ConsultarPuntosVentaRespuesta;
}

export interface ConsultarPuntosVentaRespuesta {
  readonly puntoVenta?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarTiposComprobanteRequest {
  readonly auth: Auth;
}

export interface ConsultarTiposComprobanteResponse {
  readonly respuesta: ConsultarTiposComprobanteRespuesta;
}

export interface ConsultarTiposComprobanteRespuesta {
  readonly tipoComprobante?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarTributosRequest {
  readonly auth: Auth;
}

export interface ConsultarTributosResponse {
  readonly respuesta: ConsultarTributosRespuesta;
}

export interface ConsultarTributosRespuesta {
  readonly tributo?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarUltNroComprobantePorPtoVtaRespuesta {
  readonly nroComprobante: number;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarUltNroComprobantePorPtoVtaSolicitud {
  readonly puntoVenta: number;
  readonly tipoComprobante: number;
}

export interface ConsultarUltimoNroComprobantePorPtoVtaRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarUltNroComprobantePorPtoVtaSolicitud;
}

export interface ConsultarUltimoNroComprobantePorPtoVtaResponse {
  readonly respuesta: ConsultarUltNroComprobantePorPtoVtaRespuesta;
}

export interface DatosGeneralesRespuesta {
  readonly fechaComprobante?: string;
  readonly condicionVenta?: readonly CondicionVentaRespuesta[];
  readonly medioPago?: readonly MedioPagoRespuesta[];
}

export interface DatosGeneralesSolicitud {
  readonly fechaComprobante: string;
  readonly condicionVenta: readonly CondicionVentaSolicitud[];
  readonly medioPago: readonly MedioPagoSolicitud[];
}

export interface DetalleAjustePrecioSolicitud {
  readonly comprobanteAjustado: Comprobante;
  readonly nroOrdenItemAjustado: number;
  readonly diferenciaPrecio: number;
}

export interface DetalleAjusteRespuesta {
  readonly comprobanteAjustado?: Comprobante;
  readonly nroOrdenAjustado?: number;
}

export interface DetalleLiquidacionRespuesta {
  readonly nroOrden?: number;
  readonly producto?: number;
  readonly cantidad?: number;
  readonly unidadMedida?: number;
  readonly precioUnitario?: number;
  readonly importeSubtotal?: number;
  readonly alicuotaIVA?: number;
  readonly importeIVA?: number;
  readonly importeTotal?: number;
  readonly detalleAjuste?: DetalleAjusteRespuesta;
}

export interface DetalleLiquidacionSolicitud {
  readonly producto: number;
  readonly cantidad: number;
  readonly unidadMedida: number;
  readonly precioUnitario: number;
  readonly alicuotaIVA: 10.5 | 21;
}

export interface DummyResponse {
  readonly respuesta: DummyRespuesta;
}

export interface DummyRespuesta {
  readonly appserver?: string;
  readonly authserver?: string;
  readonly dbserver?: string;
}

export interface EmisorAjusteFisicoSolicitud {
  readonly comprobante: Comprobante;
  readonly comprobanteAjustado: Comprobante;
}

export interface EmisorAjustePrecioSolicitud {
  readonly comprobante: Comprobante;
  readonly tipoAjuste: number;
}

export interface EmisorRespuesta {
  readonly comprobante?: Comprobante;
  readonly fechaInicioActividades?: string;
  readonly razonSocial?: string;
  readonly iibb?: string;
  readonly leyenda?: string;
  readonly situacionIVA?: string;
  readonly domicilioPuntoVenta?: string;
}

export interface EmisorSolicitud {
  readonly comprobante: Comprobante;
  readonly fechaInicioActividades: string;
  readonly iibb?: string;
  readonly leyenda?: string;
}

export interface Errores {
  readonly error?: readonly CodigoDescripcion[];
}

export interface GenerarAjusteFisicoRequest {
  readonly auth: Auth;
  readonly solicitud: GenerarAjusteFisicoSolicitud;
}

export interface GenerarAjusteFisicoResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface GenerarAjusteFisicoSolicitud {
  readonly emisor: EmisorAjusteFisicoSolicitud;
  readonly fechaComprobante: string;
  readonly devolucionMercaderia: boolean;
}

export interface GenerarAjustePrecioRequest {
  readonly auth: Auth;
  readonly solicitud: GenerarAjustePrecioSolicitud;
}

export interface GenerarAjustePrecioResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface GenerarAjustePrecioSolicitud {
  readonly emisor: EmisorAjustePrecioSolicitud;
  readonly datosGenerales: DatosGeneralesSolicitud;
  readonly detalle: readonly DetalleAjustePrecioSolicitud[];
  readonly otroConcepto?: readonly OtroConceptoSolicitud[];
  readonly tributo?: readonly TributoSolicitud[];
}

export interface GenerarLiquidacionRequest {
  readonly auth: Auth;
  readonly solicitud: GenerarLiquidacionSolicitud;
}

export interface GenerarLiquidacionResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface GenerarLiquidacionSolicitud {
  readonly emisor: EmisorSolicitud;
  readonly receptor: ReceptorSolicitud;
  readonly datosGenerales: DatosGeneralesSolicitud;
  readonly remito: readonly RemitoLiquidacionSolicitud[];
  readonly detalle: readonly DetalleLiquidacionSolicitud[];
  readonly otroConcepto?: readonly OtroConceptoSolicitud[];
  readonly tributo?: readonly TributoSolicitud[];
}

export interface LiquidacionDetalleRespuesta {
  readonly autorizacion?: AutorizacionLiquidacionRespuesta;
  readonly ajuste?: AjusteRespuesta;
  readonly emisor?: EmisorRespuesta;
  readonly receptor?: ReceptorRespuesta;
  readonly datosGenerales?: DatosGeneralesRespuesta;
  readonly remito?: readonly RemitoLiquidacionRespuesta[];
  readonly detalle?: readonly DetalleLiquidacionRespuesta[];
  readonly otroConcepto?: readonly OtroConceptoRespuesta[];
  readonly tributo?: readonly TributoRespuesta[];
  readonly resumenTotales?: ResumenTotalesRespuesta;
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface MedioPagoRespuesta {
  readonly codigo?: number;
  readonly detalle?: string;
}

export interface MedioPagoSolicitud {
  readonly codigo: number;
  readonly detalle?: string;
}

export interface Metadata {
  readonly servidor?: string;
  readonly fechaHora?: string;
}

export interface OtroConceptoRespuesta {
  readonly codConcepto: number;
  readonly detalle?: string;
  readonly baseImponible?: number;
  readonly alicuota?: number;
  readonly alicuotaIVA: number;
  readonly importe?: number;
  readonly importeIVA?: number;
}

export interface OtroConceptoSolicitud {
  readonly codConcepto: number;
  readonly detalle?: string;
  readonly baseImponible?: number;
  readonly alicuota?: number;
  readonly alicuotaIVA: 10.5 | 21;
  readonly importe?: number;
}

export interface ReceptorRespuesta {
  readonly cuit?: number;
  readonly razonSocial?: string;
  readonly iibb?: string;
  readonly situacionIVA?: string;
  readonly domicilio?: string;
  readonly localidad?: number;
  readonly provincia?: number;
}

export interface ReceptorSolicitud {
  readonly cuit: number;
  readonly localidad: number;
  readonly provincia: number;
  readonly iibb?: string;
}

export interface RemitoLiquidacionRespuesta {
  readonly nroRemito?: string;
  readonly kilos?: number;
}

export interface RemitoLiquidacionSolicitud {
  readonly nroRemito: string;
  readonly kilos: number;
}

export interface ResumenTotalesRespuesta {
  readonly importeSubtotal?: number;
  readonly importeOtrosConceptos?: number;
  readonly importeNetoGravado?: number;
  readonly importeIVA?: number;
  readonly importeSubtotalGeneral?: number;
  readonly importeTributos?: number;
  readonly importeTotal?: number;
}

export interface TributoRespuesta {
  readonly codTributo?: number;
  readonly detalle?: string;
  readonly baseImponible?: number;
  readonly alicuota?: number;
  readonly importe?: number;
}

export interface TributoSolicitud {
  readonly codTributo: number;
  readonly detalle?: string;
  readonly baseImponible?: number;
  readonly alicuota?: number;
  readonly importe?: number;
}

/** Liquidación de caña de azúcar. */
export interface Service_wslca {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponse>;
  readonly consultarProvincias: Query<Readonly<Record<string, never>>, ConsultarProvinciasResponse>;
  readonly consultarLocalidadesPorProvincia: Query<
    Omit<ConsultarLocalidadesPorProvinciaRequest, 'auth'>,
    ConsultarLocalidadesPorProvinciaResponse
  >;
  readonly consultarPuntosVenta: Query<Readonly<Record<string, never>>, ConsultarPuntosVentaResponse>;
  readonly consultarUltimoNroComprobantePorPtoVta: Query<
    Omit<ConsultarUltimoNroComprobantePorPtoVtaRequest, 'auth'>,
    ConsultarUltimoNroComprobantePorPtoVtaResponse
  >;
  readonly consultarTiposComprobante: Query<Readonly<Record<string, never>>, ConsultarTiposComprobanteResponse>;
  readonly consultarCondicionesVenta: Query<Readonly<Record<string, never>>, ConsultarCondicionesVentaResponse>;
  readonly consultarMediosPago: Query<Readonly<Record<string, never>>, ConsultarMediosPagoResponse>;
  readonly consultarOtrosConceptos: Query<Readonly<Record<string, never>>, ConsultarOtrosConceptosResponse>;
  readonly consultarTributos: Query<Readonly<Record<string, never>>, ConsultarTributosResponse>;
  readonly generarLiquidacion: Write<Omit<GenerarLiquidacionRequest, 'auth'>, GenerarLiquidacionResponse>;
  readonly consultarLiquidacionPorNroComprobante: Query<
    Omit<ConsultarLiquidacionPorNroComprobanteRequest, 'auth'>,
    ConsultarLiquidacionPorNroComprobanteResponse
  >;
  readonly generarAjustePrecio: Write<Omit<GenerarAjustePrecioRequest, 'auth'>, GenerarAjustePrecioResponse>;
  readonly generarAjusteFisico: Write<Omit<GenerarAjusteFisicoRequest, 'auth'>, GenerarAjusteFisicoResponse>;
}
