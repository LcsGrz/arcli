/** Estable entre versiones: es lo que mira el programa de quien usa el SDK. */
export type ArcaErrorCode =
  | 'CERTIFICADO_INVALIDO'
  | 'CERTIFICADO_VENCIDO'
  | 'CLAVE_NO_COINCIDE'
  | 'COMPROBANTE_PARECIDO'
  | 'CONSULTA_CANCELADA'
  | 'ANTERIOR_DUDOSO'
  | 'CUIT_NO_AUTORIZADO'
  | 'ENTRADA_INVALIDA'
  | 'ERROR_ARCA'
  | 'ERROR_INESPERADO'
  | 'ERROR_SOAP'
  | 'PLAZO_VENCIDO'
  | 'RESPUESTA_ILEGIBLE'
  | 'SERVICIO_NO_AUTORIZADO'
  | 'SIN_CONEXION'
  | 'SOLICITUD_USADA'
  | 'SOLO_LECTURA'
  | 'TICKET_EN_USO'
  | 'TICKETS_SIN_LEER'
  | 'VENTA_DISTINTA'
  | 'VENTAS_SIN_GUARDAR';

/** El `Fault` de SOAP tal como lo mandó ARCA, por ejemplo `ns1:coe.alreadyAuthenticated`. */
export interface ArcaFault {
  readonly codigo: string;
  readonly mensaje: string;
}

interface ArcaErrorOptions {
  readonly causa?: unknown;
  readonly enviado: boolean;
  readonly estadoHttp?: number | undefined;
  readonly falla?: ArcaFault;
}

/** Cada servicio lo dice con otro código (600, 1000, `common_003`): el texto es lo único en común. */
export const isNotAuthorizedCuit = (mensaje: string): boolean =>
  /lista de relaciones|administrador de relaciones/i.test(mensaje);

/** Los mensajes no llevan el pedido ni la respuesta: ahí viajan el token y la firma. */
export class ArcaError extends Error {
  public readonly codigo: ArcaErrorCode;
  /**
   * Si el pedido pudo haber llegado a ARCA. Con `false` seguro que no llegó. En una emisión, `true` quiere decir que no
   * se sabe si se autorizó: se consulta el comprobante, no se vuelve a mandar.
   */
  public readonly enviado: boolean;
  public readonly estadoHttp: number | undefined;
  public readonly falla: ArcaFault | undefined;

  public constructor(codigo: ArcaErrorCode, mensaje: string, options: ArcaErrorOptions) {
    super(mensaje, options.causa === undefined ? undefined : { cause: options.causa });
    this.name = 'ArcaError';
    this.codigo = codigo;
    this.enviado = options.enviado;
    this.estadoHttp = options.estadoHttp;
    this.falla = options.falla;
  }
}
