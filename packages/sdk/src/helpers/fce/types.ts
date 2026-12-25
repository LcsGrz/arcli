import type { ArcaError } from '../../arca/transport/errors.js';
import type { IdentidadComprobante, Motivo } from '../invoices/types.js';

export type EstadoFce =
  | 'aceptado'
  /** Uno nuevo de ARCA, que esta versión no conoce. */
  | 'desconocido'
  | 'informado al agente de depósito'
  | 'pendiente de recepción'
  | 'recibido'
  | 'rechazado';

export type EstadoCuentaFce =
  | 'aceptada'
  /** Pagada del todo. */
  | 'cancelada'
  /** Uno nuevo de ARCA, que esta versión no conoce. */
  | 'desconocida'
  | 'informada al agente de depósito'
  /** Todavía se puede aceptar o rechazar. */
  | 'modificable'
  | 'rechazada';

/** El comprobante y quién lo emitió. */
export interface IdentidadFce extends IdentidadComprobante {
  readonly cuitEmisor: number | string;
}

interface Parte {
  readonly cuit: string;
  readonly nombre: string;
}

/** Una factura o una nota del Registro de FCE. Las fechas van `AAAA-MM-DD`. */
export interface ComprobanteFce extends IdentidadComprobante {
  /** Si se aceptó sola, por el paso del tiempo, o la aceptó el comprador. */
  readonly aceptacion?: 'expresa' | 'tácita';
  /** El CAE o el CAEA. */
  readonly autorizacion: string;
  /** La factura que corrige una nota. */
  readonly corrige?: IdentidadFce;
  readonly cotizacion: number;
  /** El código de su cuenta corriente: la factura y sus notas comparten una. */
  readonly cuenta: number;
  readonly emisor: Parte;
  readonly estado: EstadoFce;
  /** Fecha y hora desde la que está en ese estado, como la da ARCA. */
  readonly estadoDesde: string;
  readonly fecha: string;
  readonly moneda: string;
  readonly motivosRechazo: readonly MotivoRechazo[];
  readonly receptor: Parte;
  readonly total: number;
  /** Cómo se puede negociar: `SCA`, circulación abierta, o `ADC`, agente de depósito colectivo. */
  readonly transferencia?: 'ADC' | 'SCA';
  /** Hasta cuándo se puede aceptar o rechazar: después se acepta sola. */
  readonly vencimientoAceptacion?: string;
  readonly vencimientoPago?: string;
}

export interface MotivoRechazo {
  /** El de `arca.servicios.wsfecred.consultarTiposMotivosRechazo()`. */
  readonly codigo: number;
  readonly justificacion: string;
}

export interface RetencionFce {
  readonly importe: number;
  /** Si el porcentaje no es el de la tabla. */
  readonly motivo?: string;
  readonly porcentaje: number;
  /** 1 nacional, 2 provincial, 3 municipal. */
  readonly tipo: number;
}

/** Lo que se debe por una factura, con sus notas. */
export interface CuentaFce {
  readonly codigo: number;
  readonly cotizacion: number;
  readonly embargo: number;
  readonly estado: EstadoCuentaFce;
  readonly estadoDesde: string;
  readonly factura: ComprobanteFce;
  readonly moneda: string;
  readonly notas: readonly ComprobanteFce[];
  readonly pagado: number;
  readonly retenciones: readonly RetencionFce[];
  /** La factura, más las notas de débito y menos las de crédito que no se rechazaron. */
  readonly saldo: number;
  /** Lo que aceptó el comprador, ya sin retenciones, embargo ni pagos. Falta si todavía no se aceptó. */
  readonly saldoAceptado?: number;
}

export interface FiltroFce {
  /** El de la otra parte. */
  readonly cuit?: number | string;
  readonly estado?: Exclude<EstadoFce, 'desconocido'>;
  /** `AAAA-MM-DD`. */
  readonly fecha?: {
    readonly desde: string;
    readonly hasta: string;
    /** De qué fecha. `emisión` si no va. */
    readonly tipo?: 'aceptación' | 'emisión' | 'vencimiento de aceptación' | 'vencimiento de pago';
  };
  /** El código de ARCA: 201, 206 y 211 son las facturas A, B y C. */
  readonly tipo?: number;
}

export interface PagoFce {
  /** Los códigos de `arca.servicios.wsfecred.consultarTiposFormasCancelacion()`: 2 es transferencia. */
  readonly formas: readonly number[];
  readonly importe: number;
}

export interface AceptacionFce {
  /** Ajuste por diferencia de cambio, si la cotización no es la de la factura. */
  readonly ajuste?: number;
  /** La de quien compra, para que se le pueda cobrar. Solo si la factura es `SCA`. */
  readonly cbu?: string;
  /** Pesos de una unidad. Obligatoria si la factura no es en pesos. */
  readonly cotizacion?: number;
  readonly embargo?: number;
  /** Lo que ya se pagó. `total` si con eso queda cancelada. */
  readonly pago?: PagoFce & { readonly total?: boolean };
  readonly retenciones?: readonly RetencionFce[];
  /** Con cuánto queda: el saldo menos pagos, retenciones y embargo. ARCA lo controla. */
  readonly saldoAceptado: number;
}

export type ResultadoFce =
  | {
      /** No se sabe si llegó. Se mira con `cuenta` antes de repetir. */
      readonly error: ArcaError;
      readonly estado: 'dudoso';
    }
  | { readonly estado: 'aprobado'; readonly observaciones: readonly Motivo[] }
  | { readonly estado: 'rechazado'; readonly motivos: readonly Motivo[] };

export interface ObligacionFce {
  /** Si por ese receptor y monto va FCE. Es así cuando quien factura es MiPyME: eso no lo dice. */
  readonly corresponde: boolean;
  /** Desde qué monto, en pesos. Falta si no está obligado. */
  readonly desde?: number;
  /** Si está obligado a recibir FCE. */
  readonly obligado: boolean;
}
