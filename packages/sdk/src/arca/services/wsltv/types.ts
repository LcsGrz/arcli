// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface AcopioDetalle {
  readonly codigo?: string;
  readonly direccion?: string;
  readonly localidad?: string;
  readonly codigoPostal?: string;
}

export interface AjustarLiquidacionRequest {
  readonly auth: Auth;
  readonly solicitud: AjustarLiquidacionSolicitud;
}

export interface AjustarLiquidacionResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface AjustarLiquidacionSolicitud {
  readonly liquidacionAjuste: LiquidacionAjusteSolicitud;
  readonly precioClase: readonly PrecioClaseAjusteSolicitud[];
  readonly retencion?: readonly RetencionSolicitud[];
  readonly tributo?: readonly TributoSolicitud[];
}

export interface Auth {
  readonly token: string;
  readonly sign: string;
  readonly cuit: number;
}

export interface BonificacionDetalle {
  readonly porcentaje: number;
  readonly importe: number;
}

export interface CabeceraLiquidacion {
  readonly tipoComprobante?: string;
  readonly fechaLiquidacion?: string;
  readonly fechaVencimiento?: string;
  readonly puntoVenta?: number;
  readonly domicilioPuntoVenta?: string;
  readonly codDepositoAcopio?: number;
  readonly domicilioDepositoAcopio?: string;
  readonly nroComprobante?: number;
  readonly cae?: number;
  readonly tipoAjuste?: string;
}

export interface ClaseLiquidacionDetalle {
  readonly codClase?: number;
  readonly cantidadFardos?: number;
  readonly pesoFardosKg?: number;
  readonly precioXKgFardo?: number;
  readonly importe?: number;
}

export interface CodigoDescripcion {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface ComprobanteAAjustar {
  readonly tipoComprobante: '150' | '151';
  readonly puntoVenta: number;
  readonly nroComprobante: number;
}

export interface CondicionVenta {
  readonly codigo: number;
  readonly descripcion?: string;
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
}

export interface ConsultarDepositosAcopioRequest {
  readonly auth: Auth;
}

export interface ConsultarDepositosAcopioResponse {
  readonly respuesta: ConsultarDepositosAcopioRespuesta;
}

export interface ConsultarDepositosAcopioRespuesta {
  readonly acopio?: readonly AcopioDetalle[];
  readonly errores?: Errores;
}

export interface ConsultarLiquidacionXCAERequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarLiquidacionXCAESolicitud;
}

export interface ConsultarLiquidacionXCAEResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface ConsultarLiquidacionXCAESolicitud {
  readonly cae: number;
  readonly pdf: boolean;
}

export interface ConsultarLiquidacionXNroComprobanteRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarLiquidacionXNroComprobanteSolicitud;
}

export interface ConsultarLiquidacionXNroComprobanteResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface ConsultarLiquidacionXNroComprobanteSolicitud {
  readonly puntoVenta: number;
  readonly tipoComprobante: '150' | '151';
  readonly nroComprobante: number;
  readonly pdf: boolean;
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
}

export interface ConsultarPuntosVentasRequest {
  readonly auth: Auth;
}

export interface ConsultarPuntosVentasResponse {
  readonly respuesta: ConsultarPuntosVentasRespuesta;
}

export interface ConsultarPuntosVentasRespuesta {
  readonly puntoVenta?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
}

export interface ConsultarRetencionesTabacalerasRequest {
  readonly auth: Auth;
}

export interface ConsultarRetencionesTabacalerasResponse {
  readonly respuesta: ConsultarRetencionesTabacalerasRespuesta;
}

export interface ConsultarRetencionesTabacalerasRespuesta {
  readonly retencion?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
}

export interface ConsultarTotalesDeClasesPorComprobantesParaAjustarRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarTotalesDeClasesPorComprobantesParaAjustarSolicitud;
}

export interface ConsultarTotalesDeClasesPorComprobantesParaAjustarResponse {
  readonly respuesta: ConsultarTotalesDeClasesPorComprobantesParaAjustarRespuesta;
}

export interface ConsultarTotalesDeClasesPorComprobantesParaAjustarRespuesta {
  readonly detalleTotalClase?: readonly TotalesPorPrecioClaseRespuesta[];
  readonly errores?: Errores;
}

export interface ConsultarTotalesDeClasesPorComprobantesParaAjustarSolicitud {
  readonly comprobante: readonly ComprobanteAAjustar[];
}

export interface ConsultarTributosRequest {
  readonly auth: Auth;
}

export interface ConsultarTributosResponse {
  readonly respuesta: ConsultarTributosRespuesta;
}

export interface ConsultarTributosRespuesta {
  readonly tributo?: readonly TributoRespuesta[];
  readonly errores?: Errores;
}

export interface ConsultarUltCompXPtoVtaRespuesta {
  readonly nroComprobante?: number;
  readonly errores?: Errores;
}

export interface ConsultarUltCompXPtoVtaSolicitud {
  readonly puntoVenta: number;
  readonly tipoComprobante: '150' | '151';
}

export interface ConsultarUltimoComprobanteXPuntoVentaRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarUltCompXPtoVtaSolicitud;
}

export interface ConsultarUltimoComprobanteXPuntoVentaResponse {
  readonly respuesta: ConsultarUltCompXPtoVtaRespuesta;
}

export interface ConsultarVariedadesClasesTabacoRequest {
  readonly auth: Auth;
}

export interface ConsultarVariedadesClasesTabacoResponse {
  readonly respuesta: ConsultarVariedadesClasesTabacoRespuesta;
}

export interface ConsultarVariedadesClasesTabacoRespuesta {
  readonly variedad?: readonly VariedadTabaco[];
  readonly errores?: Errores;
}

export interface DatosOperacionDetalle {
  readonly tipoCompra?: string;
  readonly variedadTabaco?: string;
  readonly puerta?: string;
  readonly nroTarjeta?: string;
  readonly horas?: string;
  readonly control?: string;
  readonly nroInterno?: string;
  readonly codProvinciaOrigenTabaco?: number;
  readonly condicionVenta?: readonly CondicionVenta[];
}

export interface DetalleOperacionLiquidacion {
  readonly romaneo?: readonly RomaneoDetalleLiquidacion[];
  readonly claseAjuste?: readonly ClaseLiquidacionDetalle[];
  readonly cantidadTotalFardos?: number;
  readonly pesoTotalFardosKg?: number;
}

export interface DummyResponse {
  readonly respuesta: DummyRespuesta;
}

export interface DummyRespuesta {
  readonly appserver?: string;
  readonly authserver?: string;
  readonly dbserver?: string;
}

export interface EmisorDetalle {
  readonly cuit?: number;
  readonly razonSocial?: string;
  readonly situacionIVA?: string;
  readonly domicilio?: string;
  readonly nombreLocalidad?: string;
  readonly codProvincia?: number;
  readonly iibb?: string;
  readonly fechaInicioActividad?: string;
}

export interface Errores {
  readonly error?: readonly CodigoDescripcion[];
}

export interface FardoSolicitud {
  readonly codTrazabilidad: string;
  readonly claseTabaco: number;
  readonly peso: number;
}

export interface FleteDetalle {
  readonly descripcion: string;
  readonly importe: number;
}

export interface GenerarAjusteFisicoRequest {
  readonly auth: Auth;
  readonly solicitud: GenerarAjusteFisicoSolicitud;
}

export interface GenerarAjusteFisicoResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface GenerarAjusteFisicoSolicitud {
  readonly tipoComprobante: '150' | '151';
  readonly puntoVenta: number;
  readonly nroComprobante: number;
  readonly fechaLiquidacion: string;
  readonly fechaInicioActividad: string;
  readonly comprobanteAAjustar: ComprobanteAAjustar;
}

export interface GenerarLiquidacionRequest {
  readonly auth: Auth;
  readonly solicitud: GenerarLiquidacionSolicitud;
}

export interface GenerarLiquidacionResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface GenerarLiquidacionSolicitud {
  readonly liquidacion: LiquidacionSolicitud;
  readonly receptor: ReceptorSolicitud;
  readonly romaneo: readonly RomaneoSolicitud[];
  readonly precioClase: readonly PrecioClaseSolicitud[];
  readonly retencion?: readonly RetencionSolicitud[];
  readonly tributo?: readonly TributoSolicitud[];
  readonly flete?: FleteDetalle;
  readonly bonificacion?: BonificacionDetalle;
}

export interface LiquidacionAjusteSolicitud {
  readonly tipoComprobante: '150' | '151';
  readonly nroComprobante: number;
  readonly fechaAjusteLiquidacion: string;
  readonly puntoVenta: number;
  readonly iibbEmisor?: string;
  readonly codDepositoAcopio: number;
  readonly tipoAjuste: 'C' | 'D';
  readonly comprobanteAAjustar: readonly ComprobanteAAjustar[];
  readonly cuitReceptor: number;
  readonly iibbReceptor?: string;
  readonly fechaInicioActividad: string;
}

export interface LiquidacionDetalle {
  readonly cabecera?: CabeceraLiquidacion;
  readonly emisor?: EmisorDetalle;
  readonly receptor?: ReceptorDetalle;
  readonly titularCompra?: TitularCompraType;
  readonly datosOperacion?: DatosOperacionDetalle;
  readonly detalleOperacion?: DetalleOperacionLiquidacion;
  readonly retencion?: readonly RetencionDetalle[];
  readonly tributo?: readonly TributoDetalle[];
  readonly totalesOperacion?: TotalesOperacion;
  readonly flete?: FleteDetalle;
  readonly bonificacion?: BonificacionDetalle;
  readonly caeAjustado?: readonly number[];
  readonly pdf?: string;
}

export interface LiquidacionDetalleRespuesta {
  readonly liquidacion?: LiquidacionDetalle;
  readonly errores?: Errores;
}

export interface LiquidacionSolicitud {
  readonly tipoComprobante: '150' | '151';
  readonly nroComprobante: number;
  readonly puntoVenta: number;
  readonly iibbEmisor?: string;
  readonly codDepositoAcopio: number;
  readonly fechaLiquidacion: string;
  readonly tipoCompra: 'CPS' | 'CPT' | 'CPST';
  readonly titularCompra?: TitularCompraType;
  readonly condicionVenta: readonly CondicionVenta[];
  readonly variedadTabaco: string;
  readonly codProvinciaOrigenTabaco: number;
  readonly puerta?: string;
  readonly nroTarjeta?: string;
  readonly horas?: string;
  readonly control?: string;
  readonly nroInterno?: string;
  readonly fechaInicioActividad: string;
}

export interface PrecioClaseAjusteSolicitud {
  readonly claseTabaco: number;
  readonly totalKilos: number;
  readonly totalFardos: number;
  readonly precio: number;
}

export interface PrecioClaseSolicitud {
  readonly claseTabaco: number;
  readonly precio: number;
}

export interface ReceptorDetalle {
  readonly cuit?: number;
  readonly razonSocial?: string;
  readonly situacionIVA?: string;
  readonly domicilio?: string;
  readonly nombreLocalidad?: string;
  readonly codProvincia?: number;
  readonly iibb?: string;
  readonly nroSocio?: string;
  readonly nroFET?: string;
}

export interface ReceptorSolicitud {
  readonly cuit: number;
  readonly iibb?: string;
  readonly nroSocio?: string;
  readonly nroFET?: string;
}

export interface RetencionDetalle {
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly importe?: number;
}

export interface RetencionSolicitud {
  readonly codRetencion: number;
  readonly descripcion?: string;
  readonly importe: number;
}

export interface RomaneoDetalleLiquidacion {
  readonly nroRomaneo?: number;
  readonly fechaRomaneo?: string;
  readonly detalleClase?: readonly ClaseLiquidacionDetalle[];
}

export interface RomaneoSolicitud {
  readonly nroRomaneo: number;
  readonly fechaRomaneo: string;
  readonly fardo: readonly FardoSolicitud[];
}

export interface TitularCompraType {
  readonly cuit: number;
  readonly porcentaje: number;
}

export interface TotalesOperacion {
  readonly importeFlete?: number;
  readonly importeBonificacion?: number;
  readonly importeNeto?: number;
  readonly alicuotaIVA?: number;
  readonly importeIVA?: number;
  readonly subtotal?: number;
  readonly totalRetenciones?: number;
  readonly totalTributos?: number;
  readonly total?: number;
}

export interface TotalesPorPrecioClaseRespuesta {
  readonly codClase?: string;
  readonly descripcionClase?: string;
  readonly totalFardos?: number;
  readonly totalKilos?: number;
  readonly precioXKilo?: number;
}

export interface TributoDetalle {
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly baseImponible?: number;
  readonly alicuota?: number;
  readonly importe?: number;
}

export interface TributoRespuesta {
  readonly codigo?: string;
  readonly descripcion?: string;
}

export interface TributoSolicitud {
  readonly codigoTributo: number;
  readonly descripcion?: string;
  readonly baseImponible: number;
  readonly alicuota: number;
  readonly importe: number;
}

export interface VariedadTabaco {
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly clase?: readonly CodigoDescripcion[];
}

/** Liquidación de tabaco verde. */
export interface Service_wsltv {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponse>;
  readonly consultarProvincias: Query<Readonly<Record<string, never>>, ConsultarProvinciasResponse>;
  readonly consultarPuntosVentas: Query<Readonly<Record<string, never>>, ConsultarPuntosVentasResponse>;
  readonly consultarCondicionesVenta: Query<Readonly<Record<string, never>>, ConsultarCondicionesVentaResponse>;
  readonly consultarDepositosAcopio: Query<Readonly<Record<string, never>>, ConsultarDepositosAcopioResponse>;
  readonly consultarUltimoComprobanteXPuntoVenta: Query<
    Omit<ConsultarUltimoComprobanteXPuntoVentaRequest, 'auth'>,
    ConsultarUltimoComprobanteXPuntoVentaResponse
  >;
  readonly consultarVariedadesClasesTabaco: Query<
    Readonly<Record<string, never>>,
    ConsultarVariedadesClasesTabacoResponse
  >;
  readonly consultarRetencionesTabacaleras: Query<
    Readonly<Record<string, never>>,
    ConsultarRetencionesTabacalerasResponse
  >;
  readonly consultarTributos: Query<Readonly<Record<string, never>>, ConsultarTributosResponse>;
  readonly consultarLiquidacionXCAE: Query<
    Omit<ConsultarLiquidacionXCAERequest, 'auth'>,
    ConsultarLiquidacionXCAEResponse
  >;
  readonly consultarLiquidacionXNroComprobante: Query<
    Omit<ConsultarLiquidacionXNroComprobanteRequest, 'auth'>,
    ConsultarLiquidacionXNroComprobanteResponse
  >;
  readonly generarLiquidacion: Write<Omit<GenerarLiquidacionRequest, 'auth'>, GenerarLiquidacionResponse>;
  readonly ajustarLiquidacion: Write<Omit<AjustarLiquidacionRequest, 'auth'>, AjustarLiquidacionResponse>;
  readonly consultarTotalesDeClasesPorComprobantesParaAjustar: Query<
    Omit<ConsultarTotalesDeClasesPorComprobantesParaAjustarRequest, 'auth'>,
    ConsultarTotalesDeClasesPorComprobantesParaAjustarResponse
  >;
  readonly generarAjusteFisico: Write<Omit<GenerarAjusteFisicoRequest, 'auth'>, GenerarAjusteFisicoResponse>;
}
