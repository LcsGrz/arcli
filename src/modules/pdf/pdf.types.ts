/**
 * Los datos y las opciones del PDF son los de `@arcli/pdf`, el paquete que lo dibuja (packages/pdf): se importan solo
 * como tipos, así que este módulo no carga el paquete.
 */
import type { InvoicePdfMissingCharacters } from '@arcli/pdf';

import type { ErrorCode } from '../../lib/errors/error-codes';
import type { FacturaA } from '../catalog/voucher-values';
import type { PdfAccount } from '../config/pdf-account';

export type {
  InvoicePdfData,
  InvoicePdfFce,
  InvoicePdfIssuer,
  InvoicePdfItem,
  InvoicePdfIva,
  InvoicePdfOptions,
} from '@arcli/pdf';

/** Datos que no estan en ARCA y solo se usan en el PDF: se pasan por flag o en el JSON de --cargar, o salen de la config. */
export interface PdfVoucherExtras {
  /** Clave de `SALE_CONDITION_LABELS` o texto libre. */
  readonly condicionVenta?: string;
  /** `pdfCuenta`: la cuenta para cobrar, o la elegida que ya no está. Si va en este comprobante lo decide el mapeo. */
  readonly cuenta?: PdfAccount;
  readonly descripcion?: string;
  /** `emisor.facturaA`: decide la leyenda junto a la letra (`voucherLetterLegend`). */
  readonly facturaA?: FacturaA;
  readonly receptorDomicilio?: string;
  readonly receptorNombre?: string;
}

/** Lo que el PDF no pudo dibujar: qué caracteres y en qué dato (`receptor.razonSocial`, `items.0.descripcion`). */
export interface PdfMissingCharacters {
  readonly itemCount: number;
  readonly texts: readonly InvoicePdfMissingCharacters[];
}

/** Un PDF guardado. */
export interface SavedPdf {
  /** La cuenta para cobrar elegida que ya no está guardada: el PDF salió sin ella. */
  readonly missingAccount?: string;
  readonly missingCharacters?: PdfMissingCharacters;
  readonly path: string;
}

/** Resultado de generar el PDF de un comprobante: el archivo o el error, que no frena la emision. */
export type PdfOutcome =
  SavedPdf | { readonly error: { readonly code: ErrorCode; readonly message: string; readonly suggestion?: string } };
