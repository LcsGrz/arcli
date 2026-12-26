// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.
import type { Query, Write } from '../operation.js';

export interface ArrayComprobanteAsociadoType {
  readonly comprobanteAsociado: readonly ComprobanteAsociadoType[];
}

export interface ArrayComprobantesExportacionType {
  readonly comprobanteExportacion: readonly ComprobanteExportacionType[];
}

export interface ArrayConsultasRealizadasType {
  readonly consulta: readonly DatosConsultaType[];
}

export interface ArrayErroresFormatoType {
  readonly errorFormato: readonly CodigoDescripcionStringType[];
}

export interface ArrayErroresType {
  readonly error: readonly CodigoDescripcionType[];
}

export interface ArrayItemType {
  readonly itemComprobanteExportacion: readonly ItemComprobanteExportacionType[];
}

export interface AuthType {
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

export interface ComprobanteAsociadoType {
  readonly tipoCbte: number;
  readonly puntoVenta: number;
  readonly numero: number;
  readonly cuitEmisor: number;
}

export interface ComprobanteExportacionType {
  readonly puntoVenta: number;
  readonly tipoComprobante: number;
  readonly numero: number;
  readonly tipoExportacion: number;
  readonly destino?: number;
  readonly fecha: string;
  readonly cliente: string;
  readonly cuitPais?: number;
  readonly claveTributariaDestino?: string;
  readonly moneda: string;
  readonly cotizacionMoneda: number;
  readonly importeTotal: number;
  readonly comprobantesAsociados?: ArrayComprobanteAsociadoType;
  readonly cae?: number;
  readonly fechaVencimiento?: string;
  readonly items: ArrayItemType;
}

export interface ConsultarComprobantesExpoCodigoConsultaRequestType {
  readonly autenticacion: AuthType;
  readonly codigoConsulta: number;
  readonly pagina: number;
}

export interface ConsultarComprobantesExpoInscripcionRequestType {
  readonly autenticacion: AuthType;
  readonly cuit: number;
  readonly pagina: number;
}

export interface ConsultarComprobantesExpoPeriodoRequestType {
  readonly autenticacion: AuthType;
  readonly cuit: number;
  readonly periodo: number;
  readonly pagina: number;
}

export interface ConsultarComprobantesExpoResponseType {
  readonly consultarComprobantesExpoReturn: ConsultarComprobantesExpoReturnType;
}

export interface ConsultarComprobantesExpoReturnType {
  readonly datosConsulta?: DatosConsultaType;
  readonly comprobantesExportacion?: ArrayComprobantesExportacionType;
  readonly pagina?: number;
  readonly hayMas: 'N' | 'S';
  readonly errores?: ArrayErroresType;
  readonly erroresFormato?: ArrayErroresFormatoType;
}

export interface DatosConsultaType {
  readonly codigoConsulta: number;
  readonly fechaConsulta: string;
  readonly cuit: number;
  readonly estado: string;
  readonly periodoDesde: number;
  readonly periodoHasta: number;
}

export interface FiltroType {
  readonly cuit?: number;
  readonly fechaDesde?: string;
  readonly fechaHasta?: string;
}

export interface ItemComprobanteExportacionType {
  readonly descripcionProducto: string;
  readonly totalItem: number;
}

export interface ObtenerConsultasRequestType {
  readonly autenticacion: AuthType;
  readonly filtro: FiltroType;
  readonly pagina: number;
}

export interface ObtenerConsultasResponseType {
  readonly obtenerConsultasReturn: ObtenerConsultasReturnType;
}

export interface ObtenerConsultasReturnType {
  readonly consultas?: ArrayConsultasRealizadasType;
  readonly pagina?: number;
  readonly hayMas?: 'N' | 'S';
  readonly errores?: ArrayErroresType;
  readonly erroresFormato?: ArrayErroresFormatoType;
}

export interface dummyResponseType {
  readonly return: returnDummyResponseType;
}

export interface returnDummyResponseType {
  readonly appserver: string;
  readonly authserver: string;
  readonly dbserver: string;
}

/** Exportaciones de economía del conocimiento. */
export interface Service_wscec {
  readonly dummy: Query<Readonly<Record<string, never>>, dummyResponseType>;
  readonly obtenerConsultas: Query<Omit<ObtenerConsultasRequestType, 'autenticacion'>, ObtenerConsultasResponseType>;
  /** Da de alta una consulta en ARCA, que puede seguir corriendo después de contestar, y no se puede repetir mientras esté pendiente. Si no hubo respuesta, buscala con `obtenerConsultas`; el resultado se trae con `consultarComprobantesExpoCodigoConsulta`. */
  readonly consultarComprobantesExpoInscripcion: Write<
    Omit<ConsultarComprobantesExpoInscripcionRequestType, 'autenticacion'>,
    ConsultarComprobantesExpoResponseType
  >;
  /** Da de alta una consulta en ARCA, que puede seguir corriendo después de contestar, y no se puede repetir mientras esté pendiente. Si no hubo respuesta, buscala con `obtenerConsultas`; el resultado se trae con `consultarComprobantesExpoCodigoConsulta`. */
  readonly consultarComprobantesExpoPeriodo: Write<
    Omit<ConsultarComprobantesExpoPeriodoRequestType, 'autenticacion'>,
    ConsultarComprobantesExpoResponseType
  >;
  readonly consultarComprobantesExpoCodigoConsulta: Query<
    Omit<ConsultarComprobantesExpoCodigoConsultaRequestType, 'autenticacion'>,
    ConsultarComprobantesExpoResponseType
  >;
}
