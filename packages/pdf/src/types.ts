/**
 * Datos de entrada del PDF. Tienen la misma forma que los de `@arcasdk/pdf` 0.2.x (los que arma ARCLI en
 * `InvoicePdfData`), para que cambiar de generador no cambie el mapper. Fechas en `yyyymmdd`, importes en la moneda
 * del comprobante.
 */
export interface InvoicePdfIssuer {
  readonly condicionIva: string;
  readonly cuit: string;
  readonly domicilioComercial: string;
  /** yyyymmdd */
  readonly fechaInicioActividades: string;
  readonly iibb: string;
  readonly razonSocial: string;
}

export interface InvoicePdfReceiver {
  readonly condicionIva: string;
  /** CUIT del país de destino con su descripción, como lo informa WSFEX. Solo en la letra E. */
  readonly cuitPais?: string;
  readonly documentoNro: string;
  /** "CUIT", "CUIL", "DNI" u otro: define el tipo de documento del QR. */
  readonly documentoTipo: string;
  readonly domicilio?: string;
  /** ID impositivo del receptor en el país de destino. Solo en la letra E. */
  readonly idImpositivo?: string;
  readonly razonSocial: string;
}

export interface InvoicePdfItem {
  readonly alicuotaIva?: number;
  readonly bonificacion?: number;
  readonly cantidad: number;
  readonly codigo?: string;
  readonly descripcion: string;
  readonly importeBonificacion?: number;
  readonly precioUnitario: number;
  readonly subtotal: number;
  readonly unidadMedida: string;
}

export interface InvoicePdfIva {
  readonly baseImponible: number;
  readonly descripcion: string;
  readonly id: number;
  readonly importe: number;
}

export interface InvoicePdfAssociatedVoucher {
  readonly cuit?: string;
  readonly fecha?: string;
  readonly numero: number;
  readonly puntoVenta: number;
  readonly tipo: number;
}

export interface InvoicePdfData {
  readonly cae: string;
  /** yyyymmdd */
  readonly caeFechaVencimiento: string;
  readonly cbteDesde: number;
  /** yyyymmdd */
  readonly cbteFecha: string;
  readonly cbteHasta: number;
  /** Título del comprobante; sin esto sale el nombre del tipo ("FACTURA"). */
  readonly cbteDescripcion?: string;
  readonly cbteLetra: string;
  readonly cbteTipo: number;
  readonly cbtesAsociados?: readonly InvoicePdfAssociatedVoucher[];
  readonly concepto: number;
  readonly condicionIvaExportacion?: string;
  readonly condicionVenta?: string;
  readonly cotizacion?: number;
  readonly destinoComprobante?: string;
  readonly divisa?: string;
  readonly emisor: InvoicePdfIssuer;
  readonly fechaPago?: string;
  readonly fechaServicioDesde?: string;
  readonly fechaServicioHasta?: string;
  readonly fechaVtoPago?: string;
  readonly formaPago?: string;
  readonly importeExento?: number;
  readonly importeIva: number;
  readonly importeNetoGravado: number;
  readonly importeNetoNoGravado?: number;
  readonly importeTotal: number;
  readonly incoterms?: string;
  readonly items: readonly InvoicePdfItem[];
  readonly iva?: readonly InvoicePdfIva[];
  /** Código de moneda de ARCA (`PES`, `DOL`). */
  readonly moneda?: string;
  /** Texto libre debajo del CAE (las leyendas que pide la normativa van acá). */
  readonly observaciones?: string;
  readonly puntoVenta: number;
  readonly receptor: InvoicePdfReceiver;
}

export interface InvoicePdfOptions {
  /** Una tanda de páginas por copia ("ORIGINAL", "DUPLICADO"); sin esto, solo "ORIGINAL". */
  readonly copies?: readonly string[];
  /**
   * Fuentes TrueType u OpenType (ruta o contenido) para incrustar en el PDF. Sin esto se usan las estándar del PDF
   * (Helvetica), que no se incrustan: pesan menos, pero cada visor las reemplaza por la suya y solo cubren Latin-1.
   */
  readonly fonts?: {
    readonly bold: Buffer | string;
    readonly italic: Buffer | string;
    readonly regular: Buffer | string;
  };
  /** Texto a la izquierda del pie de cada página. */
  readonly footerText?: string;
  /** Data URL de una imagen PNG o JPEG. */
  readonly logo?: string;
}
