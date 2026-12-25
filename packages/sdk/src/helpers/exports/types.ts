import type { Descuento, Importe } from '../amounts/amounts.js';
import type { ComprobanteEmitido } from '../invoices/invoices.js';
import type { Clase, IdentidadComprobante, Resultado } from '../invoices/types.js';

interface ItemExportacion {
  /** 1 si no va. Hasta 6 decimales. */
  readonly cantidad?: Importe;
  readonly codigo?: string;
  readonly descripcion: string;
  readonly descuento?: Descuento;
  /** El de una unidad. Hasta 6 decimales. */
  readonly precio: Importe;
  /** El código de `arca.tablas.exportacion.unidades()`. 7, unidades, si no va. */
  readonly unidad?: number;
}

interface DatosExportacion {
  /** El código de la actividad, si tenés que informarla. */
  readonly actividad?: number;
  readonly cliente: {
    /** El del país, de `arca.tablas.exportacion.cuitsPaises()`. Hace falta este o `idImpositivo`. */
    readonly cuitPais?: number | string;
    readonly domicilio: string;
    /** Su número de contribuyente en su país. */
    readonly idImpositivo?: string;
    readonly nombre: string;
  };
  /** `AAAA-MM-DD`. Hoy en Argentina, si no va. */
  readonly fecha?: string;
  /** Hasta 50 letras, como `Transferencia internacional`. */
  readonly formaPago: string;
  /** Español si no va. */
  readonly idioma?: 'español' | 'inglés' | 'portugués';
  readonly items: readonly ItemExportacion[];
  /** `cotizacion` son los pesos de una unidad: 1 si es en pesos (`PES`). */
  readonly moneda: {
    readonly codigo: string;
    readonly cotizacion: number;
    /** Si se cobra en esa moneda. En una nota no va. */
    readonly seCobraEnElla?: boolean;
  };
  readonly observaciones?: string;
  readonly observacionesComerciales?: string;
  /** El de destino, de `arca.tablas.exportacion.paises()`. */
  readonly pais: number;
  readonly puntoVenta: number;
}

interface Incoterm {
  /** Como `FOB`. */
  readonly codigo: string;
  readonly descripcion?: string;
}

/** El comprobante que corrige una nota. */
type AsociadoExportacion = IdentidadComprobante;

/** En bienes va el incoterm, y los permisos de embarque si ya los tenés. En lo demás, cuándo se paga. */
type FacturaExportacion = { readonly asociado?: never; readonly clase?: 'factura' } & (
  | {
      readonly exporta: 'bienes';
      readonly fechaPago?: never;
      readonly incoterm: Incoterm;
      readonly permisos?: readonly string[];
    }
  | {
      readonly exporta: 'otros' | 'servicios';
      /** `AAAA-MM-DD`. */
      readonly fechaPago: string;
      readonly incoterm?: Incoterm;
      readonly permisos?: never;
    }
);

type NotaExportacion = {
  readonly clase: 'nota de credito' | 'nota de debito';
  readonly fechaPago?: never;
  readonly incoterm?: Incoterm;
} & (
  | { readonly asociado: AsociadoExportacion; readonly exporta: 'servicios'; readonly permisos?: never }
  | { readonly asociado?: AsociadoExportacion; readonly exporta: 'bienes'; readonly permisos?: readonly string[] }
  | { readonly asociado?: AsociadoExportacion; readonly exporta: 'otros'; readonly permisos?: never }
);

/** Una factura o nota E. El número y el ID de la solicitud los pone el SDK. */
export type VentaExportacion = DatosExportacion & (FacturaExportacion | NotaExportacion);

export type ClaseExportacion = Exclude<Clase, 'recibo'>;

/** Con qué se mandó una exportación. Guardalo: con él se repite sin emitir dos veces. */
export interface SolicitudExportacion {
  readonly fecha: string;
  readonly id: number;
  readonly numero: number;
}

/** Como el de las demás facturas, y además la solicitud. */
export type ResultadoExportacion = Resultado & { readonly solicitud: SolicitudExportacion };

export interface ExportacionEmitida extends ComprobanteEmitido {
  readonly cliente?: string;
  /** El de la solicitud con la que se emitió. */
  readonly idSolicitud?: number;
  /** El código del país de destino. */
  readonly pais?: number;
}
