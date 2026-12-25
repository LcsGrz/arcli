import type { ArcaError } from '../../arca/transport/errors.js';
import type { Importe, Importes, VentaConIva, VentaSinIva } from '../amounts/amounts.js';
import type { ComprobanteQr } from '../check/qr.js';

export type Clase = 'factura' | 'nota de credito' | 'nota de debito' | 'recibo';

export type CondicionIva =
  | 'cliente del exterior'
  | 'consumidor final'
  | 'exento'
  | 'iva liberado'
  | 'iva no alcanzado'
  | 'monotributista social'
  | 'monotributo promovido'
  | 'monotributo'
  | 'no categorizado'
  | 'proveedor del exterior'
  | 'responsable inscripto';

/** Cómo se nombra un comprobante. `tipo` es el código de ARCA: 1 factura A, 6 B, 11 C. */
export interface IdentidadComprobante {
  readonly numero: number;
  readonly puntoVenta: number;
  readonly tipo: number;
}

export interface Receptor {
  readonly condicionIva: CondicionIva;
  readonly documento: {
    /** Solo números, o con puntos y guiones. */
    readonly numero: string;
    readonly tipo: 'CUIL' | 'CUIT' | 'DNI';
  };
}

interface Periodo {
  /** `AAAA-MM-DD`. */
  readonly desde: string;
  /** `AAAA-MM-DD`. */
  readonly hasta: string;
}

/** El comprobante que corrige una nota, o el período si corrige varios. */
export type Asociado =
  | { readonly periodo: Periodo }
  | {
      /** `AAAA-MM-DD`. */
      readonly fecha?: string;
      readonly numero: number;
      readonly puntoVenta: number;
      /** El código de ARCA: 1 factura A, 6 B, 11 C. */
      readonly tipo: number;
    };

interface Datos {
  /** `AAAA-MM-DD`. Hoy en Argentina, si no va. */
  readonly fecha?: string;
  /** Pesos, si no va. `cotizacion` son los pesos de una unidad. */
  readonly moneda?: {
    readonly codigo: string;
    readonly cotizacion: number;
    /** Si se cobra en esa moneda. */
    readonly seCobraEnElla?: boolean;
  };
  /** Los datos opcionales de ARCA, con sus códigos. */
  readonly opcionales?: readonly { readonly id: string; readonly valor: string }[];
  readonly puntoVenta: number;
  /** Se suman al total. `id` es el código de ARCA. */
  readonly tributos?: readonly {
    readonly alicuota: number;
    readonly base: Importe;
    readonly descripcion: string;
    readonly id: number;
    readonly importe: Importe;
  }[];
}

/** Un servicio lleva su período y cuándo vence el pago. */
type Concepto =
  | {
      readonly concepto: 'productos y servicios' | 'servicios';
      readonly servicio: Periodo & {
        /** `AAAA-MM-DD`. */
        readonly vencimientoPago: string;
      };
    }
  | { readonly concepto?: 'productos'; readonly servicio?: never };

/** Una nota dice qué corrige. */
type PorClase =
  | { readonly asociado: Asociado; readonly clase: 'nota de credito' | 'nota de debito' }
  | { readonly asociado?: never; readonly clase?: 'factura' | 'recibo' };

/** Una A o una M van siempre a alguien identificado. Las demás, a un consumidor final si no se dice. */
type PorLetra =
  | ((VentaConIva & { readonly letra: 'B' }) & { readonly receptor?: Receptor })
  | ((VentaConIva & { readonly letra: 'A' | 'M' }) & { readonly receptor: Receptor })
  | (VentaSinIva & { readonly receptor?: Receptor });

/** Lo que hace falta para emitir. El número lo pide el SDK. Todavía no hay FCE. */
export type Venta = Concepto & Datos & PorClase & PorLetra;

export interface Motivo {
  /** El de ARCA. */
  readonly codigo: number;
  readonly mensaje: string;
}

interface Emitido {
  /** Sirve para armar el QR. */
  readonly comprobante: Omit<ComprobanteQr, 'autorizacion'>;
  readonly importes: Importes;
  readonly numero: number;
}

export type Resultado =
  | (Emitido & {
      readonly cae: string;
      readonly estado: 'aprobado';
      /** Avisos de ARCA: el comprobante vale igual. */
      readonly observaciones: readonly Motivo[];
      /** `AAAA-MM-DD`. Falta si ARCA no lo dijo. */
      readonly vencimientoCae?: string;
    })
  | (Emitido & {
      readonly error: ArcaError;
      /** No se sabe si salió. Se consulta el número antes de volver a emitir. */
      readonly estado: 'dudoso';
    })
  | (Emitido & {
      /** No se emitió: el número queda libre. */
      readonly estado: 'rechazado';
      /** Vacío si la rechazó por ir en un lote detrás de otra rechazada: ARCA no lo aclara. */
      readonly motivos: readonly Motivo[];
    });

/** En un lote, además, lo que no se llegó a mandar porque algo cortó antes. */
export type ResultadoLote = Resultado | { readonly error: ArcaError; readonly estado: 'sin enviar' };
