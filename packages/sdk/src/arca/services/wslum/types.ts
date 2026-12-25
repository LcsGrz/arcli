// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface Auth {
  readonly token: string;
  readonly sign: string;
  readonly cuit: number;
}

export interface BalanceLitrosPorcentajesSolidosConsulta {
  readonly litrosRemitidos?: number;
  readonly litrosDecomisados?: number;
  readonly litrosNetosLiquidados?: number;
  readonly kgGrasa?: number;
  readonly kgProteina?: number;
  readonly kgSolidosUtiles?: number;
  readonly porcentajeGrasa?: number;
  readonly porcentajeProteina?: number;
  readonly porcentajeSolidosUtiles?: number;
  readonly porcentajeKgSolidosUtilesMI?: number;
  readonly porcentajeKgSolidosUtilesME?: number;
}

export interface BalanceLitrosPorcentajesSolidosSolicitud {
  readonly litrosRemitidos: number;
  readonly litrosDecomisados: number;
  readonly kgGrasa: number;
  readonly kgProteina: number;
}

export interface BonificacionPenalizacionConsulta {
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly detalle?: string;
  readonly resultado?: string;
  readonly porcentaje?: number;
  readonly importe?: number;
}

export interface BonificacionPenalizacionSolicitud {
  readonly codBonificacionPenalizacion: number;
  readonly detalle?: string;
  readonly resultado?: string;
  readonly porcentajeAAplicar?: number;
  readonly importe?: number;
}

export interface CodigoDescripcion {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface ConceptosBasicosMercadoConsulta {
  readonly kgProduccionGB?: number;
  readonly precioPorKgProduccionGB?: number;
  readonly importeProduccionGB?: number;
  readonly kgProduccionPR?: number;
  readonly precioPorKgProduccionPR?: number;
  readonly importeProduccionPR?: number;
}

export interface ConceptosBasicosMercadoSolicitud {
  readonly kgProduccionGB: number;
  readonly precioPorKgProduccionGB: number;
  readonly kgProduccionPR: number;
  readonly precioPorKgProduccionPR: number;
}

export interface CondicionVenta {
  readonly codigo: 0 | 1 | 2 | 3;
  readonly descripcion?: string;
}

export interface ConsultarBonificacionesPenalizacionesRequest {
  readonly auth: Auth;
}

export interface ConsultarBonificacionesPenalizacionesResponse {
  readonly respuesta: ConsultarBonificacionesPenalizacionesRespuesta;
}

export interface ConsultarBonificacionesPenalizacionesRespuesta {
  readonly tipo?: readonly TipoBonificacionPenalizacionRespuesta[];
  readonly errores?: Errores;
}

export interface ConsultarLiquidacionPorCaeRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarLiquidacionPorCaeSolicitud;
}

export interface ConsultarLiquidacionPorCaeResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface ConsultarLiquidacionPorCaeSolicitud {
  readonly cae: number;
  readonly pdf: boolean;
}

export interface ConsultarLiquidacionPorNroComprobanteRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarLiquidacionPorNroComprobanteSolicitud;
}

export interface ConsultarLiquidacionPorNroComprobanteResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface ConsultarLiquidacionPorNroComprobanteSolicitud {
  readonly cuitComprador: number;
  readonly puntoVenta: number;
  readonly tipoComprobante: 27 | 28 | 29 | 43 | 44 | 45 | 46 | 47 | 48;
  readonly nroComprobante: number;
  readonly pdf: boolean;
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
}

export interface ConsultarLocalidadesPorProvinciaSolicitud {
  readonly codProvincia: number;
}

export interface ConsultarOtrosImpuestosRequest {
  readonly auth: Auth;
}

export interface ConsultarOtrosImpuestosResponse {
  readonly respuesta: ConsultarOtrosImpuestosRespuesta;
}

export interface ConsultarOtrosImpuestosRespuesta {
  readonly otroImpuesto?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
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

export interface ConsultarPuntosVentaRequest {
  readonly auth: Auth;
}

export interface ConsultarPuntosVentaResponse {
  readonly respuesta: ConsultarPuntosVentaRespuesta;
}

export interface ConsultarPuntosVentaRespuesta {
  readonly puntoVenta?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
}

export interface ConsultarUltNroComprobantePorPtoVtaSolicitud {
  readonly puntoVenta: number;
  readonly tipoComprobante: 27 | 28 | 29 | 43 | 44 | 45 | 46 | 47 | 48;
}

export interface ConsultarUltimoNroComprobantePorPtoVtaRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarUltNroComprobantePorPtoVtaSolicitud;
}

export interface ConsultarUltimoNroComprobantePorPtoVtaResponse {
  readonly respuesta: ConsultarUltimoNroComprobantePorPtoVtaRespuesta;
}

export interface ConsultarUltimoNroComprobantePorPtoVtaRespuesta {
  readonly nroComprobante: number;
  readonly errores?: Errores;
}

export interface DummyResponse {
  readonly respuesta: DummyRespuesta;
}

export interface DummyRespuesta {
  readonly appserver?: string;
  readonly authserver?: string;
  readonly dbserver?: string;
}

export interface EncabezadoLiquidacion {
  readonly cae?: number;
  readonly tipoComprobante?: string;
  readonly nroComprobante?: number;
  readonly fechaComprobante?: string;
  readonly periodo?: string;
  readonly fechaVencimiento?: string;
  readonly fecha?: string;
  readonly puntoVenta?: string;
  readonly iibbAdquirente?: string;
  readonly cuitComprador?: string;
  readonly razonSocialComprador?: string;
  readonly domicilioComprador?: string;
  readonly domicilioSede?: string;
  readonly inscripcionRegistroPublico?: string;
  readonly situacionIVAComprador?: string;
  readonly inicioActividadesComprador?: string;
  readonly condicionVenta?: readonly CondicionVenta[];
  readonly datosAdicionales?: string;
}

export interface Errores {
  readonly error?: readonly CodigoDescripcion[];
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
  readonly tambero: TamberoSolicitud;
  readonly tambo: Tambo;
  readonly balanceLitrosPorcentajesSolidos?: BalanceLitrosPorcentajesSolidosSolicitud;
  readonly conceptosBasicosMercadoInterno?: ConceptosBasicosMercadoSolicitud;
  readonly conceptosBasicosMercadoExterno?: ConceptosBasicosMercadoSolicitud;
  readonly bonificacionPenalizacion?: readonly BonificacionPenalizacionSolicitud[];
  readonly otroImpuesto?: readonly OtroImpuestoSolicitud[];
  readonly remito?: readonly number[];
}

export interface LiquidacionAjustadaSolicitud {
  readonly tipoAjuste: 'FISICO' | 'MONETARIO';
  readonly formularioPapel?: LiquidacionAjustePapelSolicitud;
  readonly caeAAjustar?: number;
}

export interface LiquidacionAjustePapelSolicitud {
  readonly cai: number;
  readonly fechaEmision: string;
  readonly tipoComprobante: 27 | 28 | 29 | 43 | 44 | 45 | 46 | 47 | 48;
  readonly nroComprobante: number;
  readonly puntoVenta: number;
}

export interface LiquidacionDetalle {
  readonly encabezado?: EncabezadoLiquidacion;
  readonly ajuste?: LiquidacionAjustadaSolicitud;
  readonly tambero?: TamberoDetalle;
  readonly tambo?: Tambo;
  readonly balanceLitrosPorcentajesSolidos?: BalanceLitrosPorcentajesSolidosConsulta;
  readonly conceptoBasicoMercadoInterno?: ConceptosBasicosMercadoConsulta;
  readonly conceptoBasicoMercadoExterno?: ConceptosBasicosMercadoConsulta;
  readonly bonificacionPenalizacion?: readonly BonificacionPenalizacionConsulta[];
  readonly otroImpuesto?: readonly OtroImpuestoConsulta[];
  readonly resumenKgRemitidos?: ResumenKgRemitidos;
  readonly resumenTotales?: ResumenTotalesLiquidacion;
  readonly remito?: readonly string[];
  readonly pdf?: string;
}

export interface LiquidacionDetalleRespuesta {
  readonly liquidacion?: LiquidacionDetalle;
  readonly errores?: Errores;
}

export interface LiquidacionSolicitud {
  readonly periodo: string;
  readonly fechaComprobante: string;
  readonly puntoVenta: number;
  readonly iibbAdquirente?: string;
  readonly tipoComprobante: 27 | 28 | 29 | 43 | 44 | 45 | 46 | 47 | 48;
  readonly nroComprobante: number;
  readonly domicilioSede?: string;
  readonly inscripcionRegistroPublico?: string;
  readonly datosAdicionales?: string;
  readonly alicuotaIVA?: number;
  readonly ajuste?: LiquidacionAjustadaSolicitud;
  readonly condicionVenta: readonly CondicionVenta[];
}

export interface OtroImpuestoConsulta {
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly alicuota?: number;
  readonly baseImponible?: number;
  readonly detalle?: string;
  readonly importe?: number;
}

export interface OtroImpuestoSolicitud {
  readonly tipo: number;
  readonly detalle?: string;
  readonly alicuota: number;
  readonly baseImponible: number;
}

export interface ResumenKgRemitidos {
  readonly porcentajeTotalBonificacionesPorCalidad?: number;
  readonly porcentajeTotalPenalizacionesPorCalidad?: number;
  readonly porcentajeTotalBonificacionesComerciales?: number;
  readonly porcentajeTotalDebitosComerciales?: number;
  readonly kgSolidosUtilesMI?: number;
  readonly precioPromedioPorKgMI?: number;
  readonly importeSolidosUtilesMI?: number;
  readonly kgSolidosUtilesME?: number;
  readonly precioPromedioPorKgME?: number;
  readonly importeSolidosUtilesME?: number;
  readonly precioPromedioPorKgLiquidacion?: number;
}

export interface ResumenTotalesLiquidacion {
  readonly totalBasico?: number;
  readonly totalBonificacionesCalidad?: number;
  readonly totalPenalizacionesCalidad?: number;
  readonly totalBonificacionesComerciales?: number;
  readonly totalDebitosComerciales?: number;
  readonly totalOtrosImpuestos?: number;
  readonly totalLiquidacion?: number;
  readonly alicuotaIVA?: number;
  readonly importeIVA?: number;
  readonly totalNetoLiquidacion?: number;
}

export interface SubTipoBonificacionPenalizacion {
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly valor?: string;
  readonly signo?: string;
}

export interface TamberoDetalle {
  readonly razonSocial?: string;
  readonly domicilioFiscal?: string;
  readonly localidad?: string;
  readonly codPostal?: string;
  readonly provincia?: string;
  readonly situacionIVA?: string;
  readonly cuit?: string;
  readonly iibb?: string;
}

export interface TamberoSolicitud {
  readonly cuit: number;
  readonly iibb?: string;
}

export interface Tambo {
  readonly nroTamboInterno: number;
  readonly nroTamboProvincial?: number;
  readonly nroRenspa: string;
  readonly ubicacionTambo: UbicacionTambo;
  readonly fechaVencCertTuberculosis: string;
  readonly fechaVencCertBrucelosis: string;
}

export interface TipoBonificacionPenalizacionRespuesta {
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly subtipo?: readonly SubTipoBonificacionPenalizacion[];
}

export interface UbicacionTambo {
  readonly latitud: number;
  readonly longitud: number;
  readonly domicilio: string;
  readonly codLocalidad: number;
  readonly codProvincia: number;
  readonly nombrePartidoDepto: string;
  readonly codigoPostal: number;
}

/** Liquidación mensual única de leche. */
export interface Service_wslum {
  readonly dummy: Query<Readonly<Record<string, never>>, DummyResponse>;
  readonly consultarProvincias: Query<Readonly<Record<string, never>>, ConsultarProvinciasResponse>;
  readonly consultarLocalidadesPorProvincia: Query<
    Omit<ConsultarLocalidadesPorProvinciaRequest, 'auth'>,
    ConsultarLocalidadesPorProvinciaResponse
  >;
  readonly generarLiquidacion: Write<Omit<GenerarLiquidacionRequest, 'auth'>, GenerarLiquidacionResponse>;
  readonly consultarPuntosVenta: Query<Readonly<Record<string, never>>, ConsultarPuntosVentaResponse>;
  readonly consultarBonificacionesPenalizaciones: Query<
    Readonly<Record<string, never>>,
    ConsultarBonificacionesPenalizacionesResponse
  >;
  readonly consultarOtrosImpuestos: Query<Readonly<Record<string, never>>, ConsultarOtrosImpuestosResponse>;
  readonly consultarLiquidacionPorCae: Query<
    Omit<ConsultarLiquidacionPorCaeRequest, 'auth'>,
    ConsultarLiquidacionPorCaeResponse
  >;
  readonly consultarLiquidacionPorNroComprobante: Query<
    Omit<ConsultarLiquidacionPorNroComprobanteRequest, 'auth'>,
    ConsultarLiquidacionPorNroComprobanteResponse
  >;
  readonly consultarUltimoNroComprobantePorPtoVta: Query<
    Omit<ConsultarUltimoNroComprobantePorPtoVtaRequest, 'auth'>,
    ConsultarUltimoNroComprobantePorPtoVtaResponse
  >;
}
