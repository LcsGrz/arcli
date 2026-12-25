import { usedDescription } from '../billing/billing.items';
import type { BillingCommandInput } from '../billing/billing.schemas';
import { resolveSaleCondition } from '../catalog/sale-condition';
import type { ArcliConfig } from '../config/config.schemas';

import { issuerExtras } from './voucher-record-issuer';
import { failureOf, type LocalSaveFailureReason } from './voucher-record-saving';
import type { ArcliDataCorrection, SaveSideEffects, VoucherRecordStore } from './voucher-record-store';

/*
 * Lo del PDF que se pregunta después del CAE (en el asistente, descripción, receptor y condición de venta; en los
 * comandos, el emisor que falta al decir que sí al PDF) llega con el comprobante ya guardado con lo de antes. Con el PDF
 * generado, lo que quedó impreso gana: se corrige lo guardado (`correctArcliData`), para que rehacer el PDF dé lo mismo.
 */

type PdfConfig = Pick<ArcliConfig, 'condicionVenta' | 'emisor'>;

const orNull = (value: string | undefined): string | null => value?.trim() || null;

/**
 * Lo que usó el PDF de un A, B o C: la entrada con las respuestas del PDF y la config con el emisor completado. Lo que
 * el PDF no llevó (descripción, domicilio, condición de venta) se vacía. El nombre del receptor no: sin uno escrito, lo
 * guardado puede ser el del padrón, que sirve para encontrar al receptor aunque el PDF diga "-".
 */
export function billingPdfCorrection(
  input: Pick<BillingCommandInput, 'items' | 'pdfDescription' | 'receiverAddress' | 'receiverName' | 'saleCondition'>,
  config: PdfConfig,
): ArcliDataCorrection {
  const receptorNombre = input.receiverName?.trim();

  return {
    condicionVenta: orNull(resolveSaleCondition(input, config)),
    descripcion: orNull(usedDescription(input)),
    ...(issuerExtras(config.emisor) ? { extras: issuerExtras(config.emisor) } : {}),
    receptorDomicilio: orNull(input.receiverAddress),
    ...(receptorNombre ? { receptorNombre } : {}),
  };
}

/**
 * Solo el emisor con el que salió el PDF: la E (lo demás lo pregunta el flujo antes de emitir) y lo que los comandos
 * completan después de emitir.
 */
export function exportPdfCorrection(config: Pick<ArcliConfig, 'emisor'>): ArcliDataCorrection {
  const extras = issuerExtras(config.emisor);

  return extras ? { extras } : {};
}

/** Qué pasó al corregir: `corrected` o `unchanged` (con lo que pasó además en la base), o `failed` con el motivo. */
export type RecordCorrectionReport =
  | (SaveSideEffects & { readonly kind: 'corrected' | 'unchanged' })
  | { readonly kind: 'failed'; readonly reason: LocalSaveFailureReason; readonly cuit?: string };

/** Corrige lo guardado de ese CAE. Nunca lanza: el comprobante y su PDF ya están; una falla es un aviso. */
export async function correctSavedRecord(
  records: Pick<VoucherRecordStore, 'correctArcliData'>,
  cae: string,
  correction: ArcliDataCorrection,
): Promise<RecordCorrectionReport> {
  if (Object.keys(correction).length === 0) {
    return { kind: 'unchanged' };
  }

  try {
    const { corrected, ...effects } = await records.correctArcliData(cae, correction);

    return { ...effects, kind: corrected ? 'corrected' : 'unchanged' };
  } catch (error) {
    return failureOf(error);
  }
}
