export type { ArcaErrorCode, ArcaFault } from './arca/transport/errors.js';
export { ArcaError } from './arca/transport/errors.js';
export type { AlicuotaIva, Descuento, Importe, Importes, VentaConIva, VentaSinIva } from './helpers/amounts/amounts.js';
export { calcularImportes } from './helpers/amounts/amounts.js';
export type { Caea, CodigosCaea, ConsultasCaea, QuincenaCaea } from './helpers/caea/caea.js';
export { quincenaCaea } from './helpers/caea/caea.js';
export type {
  Diagnostico,
  DiagnosticoCertificado,
  DiagnosticoServicio,
  ServicioDiagnosticable,
} from './helpers/certificate/diagnosis.js';
export { diagnosticar } from './helpers/certificate/diagnosis.js';
export type { DatosCertificado, PedidoCertificado } from './helpers/certificate/request.js';
export { guardarClave, pedirCertificado } from './helpers/certificate/request.js';
export type { Constatacion } from './helpers/check/check.js';
export { constatar } from './helpers/check/check.js';
export type { ComprobanteQr } from './helpers/check/qr.js';
export { armarQr, leerQr } from './helpers/check/qr.js';
export type { RevisionFactura } from './helpers/check/review.js';
export { revisarFactura } from './helpers/check/review.js';
export type { Arca, ArcaSoloLectura, OpcionesArca } from './helpers/client.js';
export { crearArca } from './helpers/client.js';
export type { OpcionesAnulacionExportacion } from './helpers/exports/cancel.js';
export type { ConsultasExportacion, Exportacion, OpcionesEmisionExportacion } from './helpers/exports/exports.js';
export type {
  ExportacionEmitida,
  ResultadoExportacion,
  SolicitudExportacion,
  VentaExportacion,
} from './helpers/exports/types.js';
export type { ConsultasFce, Fce } from './helpers/fce/fce.js';
export type {
  AceptacionFce,
  ComprobanteFce,
  CuentaFce,
  EstadoCuentaFce,
  EstadoFce,
  FiltroFce,
  IdentidadFce,
  MotivoRechazo,
  ObligacionFce,
  PagoFce,
  ResultadoFce,
  RetencionFce,
} from './helpers/fce/types.js';
export type { OpcionesAnulacion } from './helpers/invoices/cancel.js';
export type { Comparacion, ComprobantePropio, OpcionesComparacion } from './helpers/invoices/compare.js';
export type { Explicacion } from './helpers/invoices/explain.js';
export { explicar } from './helpers/invoices/explain.js';
export type { ComprobanteEmitido, ConsultasFacturas, Facturas } from './helpers/invoices/invoices.js';
export type {
  Asociado,
  Clase,
  CondicionIva,
  DatosFacturaFce,
  DatosNotaFce,
  IdentidadComprobante,
  Motivo,
  Receptor,
  Resultado,
  ResultadoLote,
  Venta,
} from './helpers/invoices/types.js';
export type { OpcionesValidar, Problema } from './helpers/invoices/validate.js';
export { fechasValidas, tiposAsociables, validar } from './helpers/invoices/validate.js';
export type { OpcionesRecorrido } from './helpers/invoices/walk.js';
export type { DatosPdfExportacion } from './helpers/pdf/export-pdf.js';
export type { DatosPdf, EmisorPdf, ExtrasPdf, ResultadoPdf } from './helpers/pdf/pdf-data.js';
export { datosPdf } from './helpers/pdf/pdf-data.js';
export type { Cola, OpcionesReintento, ResultadoDeCola, VentaDeLaCola } from './helpers/queue/queue.js';
export type { GuardadoVentas } from './helpers/queue/store.js';
export { ventasEnArchivo, ventasEnMemoria } from './helpers/queue/store.js';
export { letraPara } from './helpers/registry/letter.js';
export type { Padron, Persona } from './helpers/registry/registry.js';
export type {
  Cotizacion,
  OpcionesCotizacion,
  OpcionesTabla,
  PuntoDeVenta,
  Tabla,
  Tablas,
  Valor,
} from './helpers/tables/tables.js';
