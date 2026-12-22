import type { ErrorCode } from '../../lib/errors/error-codes';

/**
 * Los datos y las opciones del PDF son los de `@arcli/pdf`, el paquete que lo dibuja (packages/pdf): se importan solo
 * como tipos, así que este módulo no carga el paquete.
 */
export type { InvoicePdfData, InvoicePdfIssuer, InvoicePdfItem, InvoicePdfIva, InvoicePdfOptions } from '@arcli/pdf';

/** Datos que no estan en ARCA y se pasan por flag o en el JSON de --cargar. Solo se usan en el PDF. */
export interface PdfVoucherExtras {
  /** Clave de `SALE_CONDITION_LABELS` o texto libre. */
  readonly condicionVenta?: string;
  readonly descripcion?: string;
  readonly receptorDomicilio?: string;
  readonly receptorNombre?: string;
}

/** Resultado de generar el PDF de un comprobante: la ruta del archivo o el error, que no frena la emision. */
export type PdfOutcome =
  | { readonly path: string }
  | { readonly error: { readonly code: ErrorCode; readonly message: string; readonly suggestion?: string } };
