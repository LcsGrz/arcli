// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface AjusteAvicolaFisicoSolicitud {
  readonly cantidad: number;
  readonly cantidadCabezas?: number;
  readonly cantidadKgVivo?: number;
}

export interface AjusteAvicolaMonetarioSolicitud {
  readonly precioUnitario: number;
}

export interface AjusteFinancieroSolicitud {
  readonly gasto?: readonly GastoSolicitud[];
  readonly tributo?: readonly TributoSolicitud[];
}

export interface AjusteFisicoSolicitud {
  readonly cantidad: number;
  readonly cantidadCabezas?: number;
  readonly cantidadKgVivo?: number;
  readonly cantidadPorCorte?: number;
}

export interface AjusteMonetarioSolicitud {
  readonly precioUnitario: number;
  readonly precioRecupero?: number;
}

export interface AjusteRespuesta {
  readonly tipoAjuste?: string;
  readonly modoAjuste?: string;
  readonly comprobanteAjustado?: ComprobanteAAjustar;
}

export interface Auth {
  readonly token: string;
  readonly sign: string;
  readonly cuit: number;
}

export interface BonificacionPenalizacionAvicola {
  readonly codigo: number;
  readonly detalle?: string;
  readonly importe: number;
}

export interface CabeceraLiquidacionRespuesta {
  readonly codOperacion?: number;
  readonly cae?: number;
  readonly fechaVencimientoCae?: string;
  readonly nroCodigoBarras?: string;
  readonly fechaProcesoAFIP?: string;
}

export interface CodigoDescripcion {
  readonly codigo: string;
  readonly descripcion: string;
}

export interface ComprobanteAAjustar {
  readonly tipoComprobante: number;
  readonly puntoVenta: number;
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

export interface ConsultarCaracteresParticipanteRequest {
  readonly auth: Auth;
}

export interface ConsultarCaracteresParticipanteResponse {
  readonly respuesta: ConsultarCaracteresParticipanteRespuesta;
}

export interface ConsultarCaracteresParticipanteRespuesta {
  readonly caracter?: readonly CodigoDescripcion[];
  readonly caracterPorcino?: readonly CodigoDescripcion[];
  readonly caracterAvicola?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarCategoriasPorMotivoRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarCategoriasPorMotivoSolicitud;
}

export interface ConsultarCategoriasPorMotivoResponse {
  readonly respuesta: ConsultarCategoriasRespuesta;
}

export interface ConsultarCategoriasPorMotivoSolicitud {
  readonly especie: number;
  readonly motivo: number;
}

export interface ConsultarCategoriasRequest {
  readonly auth: Auth;
}

export interface ConsultarCategoriasResponse {
  readonly respuesta: ConsultarCategoriasRespuesta;
}

export interface ConsultarCategoriasRespuesta {
  readonly categoria?: readonly CodigoDescripcion[];
  readonly categoriaPorcina?: readonly CodigoDescripcion[];
  readonly categoriaAvicola?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarConceptosAvicolaRequest {
  readonly auth: Auth;
}

export interface ConsultarConceptosAvicolaResponse {
  readonly respuesta: ConsultarConceptosAvicolaRespuesta;
}

export interface ConsultarConceptosAvicolaRespuesta {
  readonly concepto?: readonly TipoConceptoAvicolaRespuesta[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarCortesRequest {
  readonly auth: Auth;
}

export interface ConsultarCortesResponse {
  readonly respuesta: ConsultarCortesRespuesta;
}

export interface ConsultarCortesRespuesta {
  readonly corte?: readonly CodigoDescripcion[];
  readonly cortePorcino?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarGastosRequest {
  readonly auth: Auth;
}

export interface ConsultarGastosResponse {
  readonly respuesta: ConsultarGastosRespuesta;
}

export interface ConsultarGastosRespuesta {
  readonly gasto?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarLiquidacionAvicolaPorNroCompRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarLiquidacionPorNroComprobanteSolicitud;
}

export interface ConsultarLiquidacionAvicolaPorNroCompResponse {
  readonly respuesta: LiquidacionAvicolaDetalleRespuesta;
}

export interface ConsultarLiquidacionPorNroComprobanteRequest {
  readonly auth: Auth;
  readonly solicitud: ConsultarLiquidacionPorNroComprobanteSolicitud;
}

export interface ConsultarLiquidacionPorNroComprobanteResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface ConsultarLiquidacionPorNroComprobanteSolicitud {
  readonly puntoVenta: number;
  readonly tipoComprobante: number;
  readonly nroComprobante: number;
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

export interface ConsultarMotivosRequest {
  readonly auth: Auth;
}

export interface ConsultarMotivosResponse {
  readonly respuesta: ConsultarMotivosRespuesta;
}

export interface ConsultarMotivosRespuesta {
  readonly motivo?: readonly CodigoDescripcion[];
  readonly motivoPorcino?: readonly CodigoDescripcion[];
  readonly motivoAvicola?: readonly CodigoDescripcion[];
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface ConsultarOperacionesRequest {
  readonly auth: Auth;
}

export interface ConsultarOperacionesResponse {
  readonly respuesta: ConsultarOperacionesRespuesta;
}

export interface ConsultarOperacionesRespuesta {
  readonly operacion?: readonly CodigoDescripcion[];
  readonly operacionPorcina?: readonly CodigoDescripcion[];
  readonly operacionAvicola?: readonly CodigoDescripcion[];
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

export interface ConsultarRazasRequest {
  readonly auth: Auth;
}

export interface ConsultarRazasResponse {
  readonly respuesta: ConsultarRazasRespuesta;
}

export interface ConsultarRazasRespuesta {
  readonly raza?: readonly CodigoDescripcion[];
  readonly razaPorcina?: readonly CodigoDescripcion[];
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

export interface ConsultarTiposLiquidacionRequest {
  readonly auth: Auth;
}

export interface ConsultarTiposLiquidacionResponse {
  readonly respuesta: ConsultarTiposLiquidacionRespuesta;
}

export interface ConsultarTiposLiquidacionRespuesta {
  readonly tipoLiquidacion?: readonly CodigoDescripcion[];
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
  readonly tributoPorcino?: readonly CodigoDescripcion[];
  readonly tributoAvicola?: readonly CodigoDescripcion[];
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

export interface DTEAvicolaRespuesta {
  readonly tipoDTE?: string;
  readonly nroDTE?: string;
}

export interface DTEAvicolaSolicitud {
  readonly tipoDTE: 'I' | 'E';
  readonly nroDTE: string;
}

export interface DTERespuesta {
  readonly nroDTE?: string;
  readonly nroRenspa?: string;
}

export interface DTESolicitud {
  readonly nroDTE: string;
  readonly nroRenspa?: string;
}

export interface DatosGranjaAvicola {
  readonly nroGranja: number;
  readonly denominacionGranja: string;
  readonly nroLoteCrianza?: number;
  readonly renspaGranja: string;
  readonly domicilioGranja: string;
  readonly partidoGranja: string;
  readonly codLocalidadGranja: number;
  readonly codProvinciaGranja: number;
  readonly codigoPostalGranja: number;
  readonly latitudGranja: number;
  readonly longitudGranja: number;
}

export interface DatosLiquidacionAvicolaRespuesta {
  readonly fechaComprobante?: string;
  readonly fechaOperacion?: string;
  readonly codMotivo?: number;
  readonly condicionVenta?: readonly CondicionVentaRespuesta[];
  readonly granja?: DatosGranjaAvicola;
}

export interface DatosLiquidacionAvicolaSolicitud {
  readonly fechaComprobante: string;
  readonly fechaOperacion: string;
  readonly codMotivo: number;
  readonly granja?: DatosGranjaAvicola;
  readonly condicionVenta: readonly CondicionVentaSolicitud[];
}

export interface DatosLiquidacionRespuesta {
  readonly fechaComprobante?: string;
  readonly fechaOperacion?: string;
  readonly lugarRealizacion?: string;
  readonly codMotivo?: number;
  readonly fechaRecepcion?: string;
  readonly fechaFaena?: string;
  readonly frigorifico?: FrigorificoRespuesta;
}

export interface DatosLiquidacionSolicitud {
  readonly fechaComprobante: string;
  readonly fechaOperacion: string;
  readonly lugarRealizacion?: string;
  readonly codMotivo: number;
  readonly fechaRecepcion?: string;
  readonly fechaFaena?: string;
  readonly frigorifico?: FrigorificoSolicitud;
}

export interface DummyResponse {
  readonly respuesta: DummyRespuesta;
}

export interface DummyRespuesta {
  readonly appserver?: string;
  readonly authserver?: string;
  readonly dbserver?: string;
}

export interface EmisorAjusteSolicitud {
  readonly puntoVenta: number;
  readonly nroComprobante: number;
  readonly comprobanteAAjustar: ComprobanteAAjustar;
}

export interface EmisorAvicolaRespuesta {
  readonly puntoVenta?: number;
  readonly tipoComprobante?: number;
  readonly nroComprobante?: number;
  readonly codCaracter?: number;
  readonly fechaInicioActividades?: string;
  readonly razonSocial?: string;
  readonly iibb?: string;
  readonly domicilioPuntoVenta?: string;
  readonly situacionIVA?: string;
  readonly nroRUCA?: number;
  readonly nroRenspa?: string;
}

export interface EmisorAvicolaSolicitud {
  readonly puntoVenta: number;
  readonly tipoComprobante: number;
  readonly nroComprobante: number;
  readonly codCaracter: number;
  readonly fechaInicioActividades: string;
  readonly iibb?: string;
  readonly nroRUCA?: number;
  readonly nroRenspa?: string;
}

export interface EmisorRespuesta {
  readonly puntoVenta?: number;
  readonly tipoComprobante?: number;
  readonly nroComprobante?: number;
  readonly codCaracter?: number;
  readonly fechaInicioActividades?: string;
  readonly razonSocial?: string;
  readonly iibb?: string;
  readonly domicilioPuntoVenta?: string;
  readonly situacionIVA?: string;
  readonly nroRUCA?: number;
  readonly nroRenspa?: string;
  readonly cuitAutorizado?: number;
  readonly nombreAutorizado?: string;
}

export interface EmisorSolicitud {
  readonly puntoVenta: number;
  readonly tipoComprobante: number;
  readonly nroComprobante: number;
  readonly codCaracter: number;
  readonly fechaInicioActividades: string;
  readonly iibb?: string;
  readonly nroRUCA?: number;
  readonly nroRenspa?: string;
  readonly cuitAutorizado?: number;
}

export interface Errores {
  readonly error?: readonly CodigoDescripcion[];
}

export interface FrigorificoRespuesta {
  readonly cuit?: number;
  readonly razonSocial?: string;
  readonly nroPlanta?: number;
}

export interface FrigorificoSolicitud {
  readonly cuit: number;
  readonly nroPlanta: number;
}

export interface GastoRespuesta {
  readonly codGasto?: number;
  readonly descripcion?: string;
  readonly baseImponible?: number;
  readonly alicuota?: number;
  readonly importe?: number;
  readonly alicuotaIVA?: number;
  readonly importeIVA?: number;
  readonly tipoIVANulo?: string;
}

export interface GastoSolicitud {
  readonly codGasto: number;
  readonly descripcion?: string;
  readonly baseImponible?: number;
  readonly alicuota?: number;
  readonly importe?: number;
  readonly alicuotaIVA?: 10.5 | 21;
  readonly tipoIVANulo?: 'NG' | 'EX' | 'NA' | 'TF';
}

export interface GenerarAjusteAvicolaRequest {
  readonly auth: Auth;
  readonly solicitud: GenerarAjusteAvicolaSolicitud;
}

export interface GenerarAjusteAvicolaResponse {
  readonly respuesta: LiquidacionAvicolaDetalleRespuesta;
}

export interface GenerarAjusteAvicolaSolicitud {
  readonly tipoAjuste: 'C' | 'D';
  readonly fechaComprobante: string;
  readonly emisor: EmisorAjusteSolicitud;
  readonly itemDetalleAjusteLiquidacion?: readonly ItemDetalleAjusteAvicolaSolicitud[];
  readonly bonificacionesPenalizaciones?: readonly BonificacionPenalizacionAvicola[];
  readonly ajusteFinanciero?: AjusteFinancieroSolicitud;
  readonly datosAdicionales?: string;
}

export interface GenerarAjusteRequest {
  readonly auth: Auth;
  readonly solicitud: GenerarAjusteSolicitud;
}

export interface GenerarAjusteResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface GenerarAjusteSolicitud {
  readonly tipoAjuste: 'C' | 'D';
  readonly fechaComprobante: string;
  readonly emisor: EmisorAjusteSolicitud;
  readonly itemDetalleAjusteLiquidacion?: readonly ItemDetalleAjusteSolicitud[];
  readonly ajusteFinanciero?: AjusteFinancieroSolicitud;
  readonly datosAdicionales?: string;
}

export interface GenerarLiquidacionAvicolaRequest {
  readonly auth: Auth;
  readonly solicitud: GenerarLiquidacionAvicolaSolicitud;
}

export interface GenerarLiquidacionAvicolaResponse {
  readonly respuesta: LiquidacionAvicolaDetalleRespuesta;
}

export interface GenerarLiquidacionAvicolaSolicitud {
  readonly codOperacion:
    1 | 2 | 3 | 4 | 5 | 6 | 101 | 102 | 103 | 104 | 105 | 106 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208;
  readonly emisor: EmisorAvicolaSolicitud;
  readonly receptor: ReceptorAvicolaSolicitud;
  readonly datosLiquidacion: DatosLiquidacionAvicolaSolicitud;
  readonly dte?: readonly DTEAvicolaSolicitud[];
  readonly remito?: readonly RemitoSolicitud[];
  readonly itemDetalleLiquidacion: readonly ItemDetalleLiquidacionAvicolaSolicitud[];
  readonly resultadoProductivo?: ResultadoProductivoAvicolaSolicitud;
  readonly bonificacionesPenalizaciones?: readonly BonificacionPenalizacionAvicola[];
  readonly gasto?: readonly GastoSolicitud[];
  readonly tributo?: readonly TributoSolicitud[];
  readonly datosAdicionales?: string;
}

export interface GenerarLiquidacionRequest {
  readonly auth: Auth;
  readonly solicitud: GenerarLiquidacionSolicitud;
}

export interface GenerarLiquidacionResponse {
  readonly respuesta: LiquidacionDetalleRespuesta;
}

export interface GenerarLiquidacionSolicitud {
  readonly codOperacion:
    1 | 2 | 3 | 4 | 5 | 6 | 101 | 102 | 103 | 104 | 105 | 106 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208;
  readonly emisor: EmisorSolicitud;
  readonly receptor: ReceptorSolicitud;
  readonly datosLiquidacion: DatosLiquidacionSolicitud;
  readonly guia?: readonly GuiaSolicitud[];
  readonly dte?: readonly DTESolicitud[];
  readonly remito?: readonly RemitoSolicitud[];
  readonly itemDetalleLiquidacion: readonly ItemDetalleLiquidacionSolicitud[];
  readonly gasto?: readonly GastoSolicitud[];
  readonly tributo?: readonly TributoSolicitud[];
  readonly datosAdicionales?: string;
}

export interface GuiaRespuesta {
  readonly nroGuia?: string;
}

export interface GuiaSolicitud {
  readonly nroGuia: string;
}

export interface ItemDetalleAjusteAvicolaSolicitud {
  readonly nroItemAjustar: number;
  readonly ajusteFisico?: AjusteAvicolaFisicoSolicitud;
  readonly ajusteMonetario?: AjusteAvicolaMonetarioSolicitud;
  readonly ajusteCompraAsociada?: readonly LiquidacionCompraAsociada[];
}

export interface ItemDetalleAjusteSolicitud {
  readonly nroItemAjustar: number;
  readonly ajusteFisico?: AjusteFisicoSolicitud;
  readonly ajusteMonetario?: AjusteMonetarioSolicitud;
  readonly ajusteCompraAsociada?: readonly LiquidacionCompraAsociada[];
}

export interface ItemDetalleLiquidacionAvicolaRespuesta {
  readonly nroItem?: number;
  readonly cuitCliente?: number;
  readonly codCategoria?: number;
  readonly cantidad?: number;
  readonly cantidadCabezas?: number;
  readonly tipoLiquidacion?: number;
  readonly precioUnitario?: number;
  readonly alicuotaIVA?: number;
  readonly cantidadKgVivo?: number;
  readonly cantidadKgCarne?: number;
  readonly tipoCarneAviar?: number;
  readonly rendimiento?: number;
  readonly importeBruto?: number;
  readonly importeIVA?: number;
  readonly importeTotal?: number;
  readonly liquidacionCompraAsociada?: readonly LiquidacionCompraAsociada[];
}

export interface ItemDetalleLiquidacionAvicolaSolicitud {
  readonly cuitCliente?: number;
  readonly tipoLiquidacion: number;
  readonly codCategoria?: number;
  readonly cantidad: number;
  readonly cantidadCabezas?: number;
  readonly cantidadKgVivo?: number;
  readonly tipoCarneAviar?: number;
  readonly precioUnitario: number;
  readonly alicuotaIVA?: 10.5 | 21;
  readonly liquidacionCompraAsociada?: readonly LiquidacionCompraAsociada[];
}

export interface ItemDetalleLiquidacionRespuesta {
  readonly nroItem?: number;
  readonly cuitCliente?: number;
  readonly codCategoria?: number;
  readonly cantidad?: number;
  readonly cantidadCabezas?: number;
  readonly raza?: Raza;
  readonly tipoLiquidacion?: number;
  readonly precioUnitario?: number;
  readonly alicuotaIVA?: number;
  readonly tipoIVANulo?: string;
  readonly nroTropa?: number;
  readonly cantidadKgVivo?: number;
  readonly cantidadPorCorte?: number;
  readonly precioRecupero?: number;
  readonly codCorte?: number;
  readonly unidadMedida?: string;
  readonly importeBruto?: number;
  readonly importeIVA?: number;
  readonly promedioKgVivo?: number;
  readonly promedioUM?: number;
  readonly rinde?: number;
  readonly precioKgVivo?: number;
  readonly importeTotal?: number;
  readonly liquidacionCompraAsociada?: readonly LiquidacionCompraAsociada[];
}

export interface ItemDetalleLiquidacionSolicitud {
  readonly cuitCliente?: number;
  readonly codCategoria: number;
  readonly tipoLiquidacion: number;
  readonly cantidad: number;
  readonly precioUnitario: number;
  readonly alicuotaIVA?: 10.5 | 21;
  readonly tipoIVANulo?: 'NG' | 'EX' | 'NA' | 'TF';
  readonly cantidadCabezas?: number;
  readonly raza?: Raza;
  readonly nroTropa?: number;
  readonly codCorte?: number;
  readonly cantidadKgVivo?: number;
  readonly cantidadPorCorte?: number;
  readonly precioRecupero?: number;
  readonly liquidacionCompraAsociada?: readonly LiquidacionCompraAsociada[];
}

export interface LiquidacionAvicolaDetalleRespuesta {
  readonly cabecera?: CabeceraLiquidacionRespuesta;
  readonly emisor?: EmisorAvicolaRespuesta;
  readonly receptor?: ReceptorAvicolaRespuesta;
  readonly datosLiquidacion?: DatosLiquidacionAvicolaRespuesta;
  readonly dte?: readonly DTEAvicolaRespuesta[];
  readonly remito?: readonly RemitoRespuesta[];
  readonly itemDetalleLiquidacion?: readonly ItemDetalleLiquidacionAvicolaRespuesta[];
  readonly resultadoProductivo?: ResultadoProductivoAvicolaRespuesta;
  readonly bonificacionPenalizacion?: readonly BonificacionPenalizacionAvicola[];
  readonly gasto?: readonly GastoRespuesta[];
  readonly tributo?: readonly TributoRespuesta[];
  readonly datosAdicionales?: string;
  readonly resumenTotales?: ResumenTotalesRespuesta;
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface LiquidacionCompraAsociada {
  readonly tipoComprobante: number;
  readonly puntoVenta: number;
  readonly nroComprobante: number;
  readonly nroItem: number;
  readonly cantidadAsociada: number;
}

export interface LiquidacionDetalleRespuesta {
  readonly cabecera?: CabeceraLiquidacionRespuesta;
  readonly ajuste?: AjusteRespuesta;
  readonly emisor?: EmisorRespuesta;
  readonly receptor?: ReceptorRespuesta;
  readonly datosLiquidacion?: DatosLiquidacionRespuesta;
  readonly guia?: readonly GuiaRespuesta[];
  readonly dte?: readonly DTERespuesta[];
  readonly remito?: readonly RemitoRespuesta[];
  readonly itemDetalleLiquidacion?: readonly ItemDetalleLiquidacionRespuesta[];
  readonly gasto?: readonly GastoRespuesta[];
  readonly tributo?: readonly TributoRespuesta[];
  readonly datosAdicionales?: string;
  readonly resumenTotales?: ResumenTotalesRespuesta;
  readonly pdf?: string;
  readonly errores?: Errores;
  readonly metadata?: Metadata;
}

export interface Metadata {
  readonly servidor?: string;
  readonly fechaHora?: string;
}

export interface Raza {
  readonly codRaza: number;
  readonly detalle?: string;
}

export interface ReceptorAvicolaRespuesta {
  readonly codCaracter?: number;
  readonly tipoDoc?: string;
  readonly nroDoc?: number;
  readonly nombre?: string;
  readonly situacionIVA?: string;
  readonly iibb?: string;
  readonly domicilio?: string;
  readonly nombreLocalidad?: string;
  readonly codProvincia?: number;
  readonly codigoPostal?: number;
  readonly nroRUCA?: number;
  readonly nroRenspa?: string;
}

export interface ReceptorAvicolaSolicitud {
  readonly codCaracter: number;
  readonly tipoDoc: 80 | 96;
  readonly nroDoc: number;
  readonly iibb?: string;
  readonly nombreApellido?: string;
  readonly domicilio?: string;
  readonly nombreLocalidad?: string;
  readonly codProvincia?: number;
  readonly codigoPostal?: number;
  readonly nroRUCA?: number;
  readonly nroRenspa?: string;
}

export interface ReceptorOperadorSolicitud {
  readonly cuit: number;
  readonly iibb?: string;
  readonly nroRUCA?: number;
  readonly nroRenspa?: string;
  readonly cuitAutorizado?: number;
}

export interface ReceptorRespuesta {
  readonly cuit?: number;
  readonly nombre?: string;
  readonly codCaracter?: number;
  readonly iibb?: string;
  readonly fechaInicioActividades?: string;
  readonly nroRenspa?: string;
  readonly nroRUCA?: number;
  readonly cuitAutorizado?: number;
  readonly nombreAutorizado?: string;
  readonly situacionIVA?: string;
  readonly domicilio?: string;
  readonly nombreLocalidad?: string;
  readonly codProvincia?: number;
  readonly codigoPostal?: number;
}

export interface ReceptorSolicitud {
  readonly codCaracter: number;
  readonly operador: ReceptorOperadorSolicitud;
}

export interface RemitoRespuesta {
  readonly nroRemito?: string;
}

export interface RemitoSolicitud {
  readonly nroRemito: string;
}

export interface ResultadoProductivoAvicolaRespuesta {
  readonly bbIngresados?: number;
  readonly cantidadCabezasAvesVivasSalidas?: number;
  readonly cantidadKilosAvesVivasSalidas?: number;
  readonly pesoPromedio?: number;
  readonly cantidadCabezasAvesFaenadas?: number;
  readonly cantidadKilosAvesFaenadas?: number;
  readonly cantidadCabezasMortandad?: number;
  readonly porcentajeMortandad?: number;
  readonly edad?: number;
  readonly diferenciaAves?: number;
  readonly porcentajeDiferenciaAves?: number;
  readonly kilosConsumoAlimentoBalanceado?: number;
  readonly conversion?: number;
  readonly fep?: number;
}

export interface ResultadoProductivoAvicolaSolicitud {
  readonly bbIngresados: number;
  readonly cantidadCabezasAvesVivasSalidas?: number;
  readonly cantidadKilosAvesVivasSalidas?: number;
  readonly cantidadCabezasAvesFaenadas: number;
  readonly cantidadKilosAvesFaenadas: number;
  readonly edad: number;
  readonly kilosConsumoAlimentoBalanceado: number;
  readonly fep: number;
}

export interface ResumenTotalesRespuesta {
  readonly importeBruto?: number;
  readonly importeIVASobreBruto?: number;
  readonly importeTotalGastos?: number;
  readonly importeIVASobreGastos?: number;
  readonly importeTotalTributos?: number;
  readonly importeBonificaciones?: number;
  readonly importePenalizaciones?: number;
  readonly importeTotalNeto?: number;
}

export interface TipoConceptoAvicolaRespuesta {
  readonly codigo?: number;
  readonly tipo?: string;
  readonly descripcion?: string;
}

export interface TributoRespuesta {
  readonly codTributo?: number;
  readonly descripcion?: string;
  readonly baseImponible?: number;
  readonly alicuota?: number;
  readonly importe?: number;
}

export interface TributoSolicitud {
  readonly codTributo: number;
  readonly descripcion?: string;
  readonly baseImponible?: number;
  readonly alicuota?: number;
  readonly importe?: number;
}

/** Liquidaciones del sector pecuario y avícola. */
export interface Service_wslsp {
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
  readonly consultarOperaciones: Query<Readonly<Record<string, never>>, ConsultarOperacionesResponse>;
  readonly consultarTiposComprobante: Query<Readonly<Record<string, never>>, ConsultarTiposComprobanteResponse>;
  readonly consultarTiposLiquidacion: Query<Readonly<Record<string, never>>, ConsultarTiposLiquidacionResponse>;
  readonly consultarCaracteresParticipante: Query<
    Readonly<Record<string, never>>,
    ConsultarCaracteresParticipanteResponse
  >;
  readonly consultarCategorias: Query<Readonly<Record<string, never>>, ConsultarCategoriasResponse>;
  readonly consultarCategoriasPorMotivo: Query<
    Omit<ConsultarCategoriasPorMotivoRequest, 'auth'>,
    ConsultarCategoriasPorMotivoResponse
  >;
  readonly consultarMotivos: Query<Readonly<Record<string, never>>, ConsultarMotivosResponse>;
  readonly consultarRazas: Query<Readonly<Record<string, never>>, ConsultarRazasResponse>;
  readonly consultarCortes: Query<Readonly<Record<string, never>>, ConsultarCortesResponse>;
  readonly consultarGastos: Query<Readonly<Record<string, never>>, ConsultarGastosResponse>;
  readonly consultarTributos: Query<Readonly<Record<string, never>>, ConsultarTributosResponse>;
  readonly generarLiquidacion: Write<Omit<GenerarLiquidacionRequest, 'auth'>, GenerarLiquidacionResponse>;
  readonly consultarLiquidacionPorNroComprobante: Query<
    Omit<ConsultarLiquidacionPorNroComprobanteRequest, 'auth'>,
    ConsultarLiquidacionPorNroComprobanteResponse
  >;
  readonly generarAjuste: Write<Omit<GenerarAjusteRequest, 'auth'>, GenerarAjusteResponse>;
  readonly consultarConceptosAvicola: Query<Readonly<Record<string, never>>, ConsultarConceptosAvicolaResponse>;
  readonly generarLiquidacionAvicola: Write<
    Omit<GenerarLiquidacionAvicolaRequest, 'auth'>,
    GenerarLiquidacionAvicolaResponse
  >;
  readonly consultarLiquidacionAvicolaPorNroComp: Query<
    Omit<ConsultarLiquidacionAvicolaPorNroCompRequest, 'auth'>,
    ConsultarLiquidacionAvicolaPorNroCompResponse
  >;
  readonly generarAjusteAvicola: Write<Omit<GenerarAjusteAvicolaRequest, 'auth'>, GenerarAjusteAvicolaResponse>;
}
