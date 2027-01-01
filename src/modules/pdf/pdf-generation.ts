import type { BillingCommandInput } from '../billing/billing.schemas';
import type { BillingExecutionResult } from '../billing/billing.types.internal';
import { resolveSaleCondition } from '../catalog/sale-condition';
import type { ArcliConfig } from '../config/config.schemas';
import { resolvePdfAccount } from '../config/pdf-account';
import type { ExportExecutionResult } from '../export/export.types';

import { interruptedPdfError } from './pdf.errors';
import type { InvoicePdfData, PdfOutcome, PdfVoucherExtras, SavedPdf } from './pdf.types';
import { mapBillingResultToPdfData, mapExportResultToPdfData } from './pdf-data.mapper';
import { toPdfFailure } from './pdf-failure';
import { resolvePdfIssuer } from './pdf-issuer';

/** Un comprobante emitido y lo que solo va en su PDF. La E lo lleva todo en el comprobante: no tiene extras. */
export type PdfVoucher =
  | { readonly extras: PdfVoucherExtras; readonly family: 'billing'; readonly result: BillingExecutionResult }
  | { readonly family: 'export'; readonly result: ExportExecutionResult };

/** Los datos que van en el PDF de un comprobante; el email dice los mismos. */
export function pdfVoucherData(voucher: PdfVoucher, config: PdfIssuerConfig): InvoicePdfData {
  const issuer = resolvePdfIssuer(config, voucher.result.voucherKind.letter);

  return voucher.family === 'billing'
    ? mapBillingResultToPdfData(voucher.result, issuer, voucher.extras)
    : mapExportResultToPdfData(voucher.result, issuer);
}

type PdfIssuerConfig = Pick<ArcliConfig, 'cuit' | 'emisor'>;

/** El puerto que genera y guarda un PDF: el renderer y los archivos son de `services/pdf`. */
export interface PdfExporter {
  export(voucher: PdfVoucher, config: PdfIssuerConfig): Promise<SavedPdf>;
}

/** Lo que quien factura escribe solo para el PDF de un A, B o C. */
export type BillingPdfInput = Pick<
  BillingCommandInput,
  'pdfDescription' | 'receiverAddress' | 'receiverName' | 'saleCondition'
>;

/** Un comprobante A, B, C o FCE con los datos del PDF de su entrada y los que salen de la config. */
export function billingPdfVoucher(
  result: BillingExecutionResult,
  input: BillingPdfInput,
  config: Pick<ArcliConfig, 'aliasCbu' | 'cbu' | 'condicionVenta' | 'cuentas' | 'emisor' | 'pdfCuenta'>,
): PdfVoucher {
  return {
    extras: {
      condicionVenta: resolveSaleCondition(input, config),
      cuenta: resolvePdfAccount(config),
      descripcion: input.pdfDescription,
      facturaA: config.emisor.facturaA,
      receptorDomicilio: input.receiverAddress,
      receptorNombre: input.receiverName,
    },
    family: 'billing',
    result,
  };
}

export interface GeneratePdfsOptions {
  readonly config: PdfIssuerConfig;
  /** Se llama recien con los datos del emisor completos, y una vez: si falla, ninguno tiene PDF. */
  readonly createExporter: () => PdfExporter;
  /** Al abortarse, lo que falta no se espera: cada PDF sin terminar sale como no generado. */
  readonly signal?: AbortSignal;
  readonly vouchers: readonly PdfVoucher[];
}

/** El resultado de `run`, o el error del corte apenas se aborta, sin esperar a que `run` se entere. */
async function unlessAborted<T>(
  signal: AbortSignal | undefined,
  interrupted: Error,
  run: () => Promise<T>,
): Promise<T> {
  if (!signal) {
    return run();
  }

  if (signal.aborted) {
    throw interrupted;
  }

  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(interrupted);
    signal.addEventListener('abort', onAbort, { once: true });
  });

  try {
    return await Promise.race([run(), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Genera los PDF de comprobantes ya emitidos, de cualquier familia, de a uno y en orden. Nunca lanza: un PDF que falla
 * es su `error`, no cambia la emision ni frena a los demas. Sin los datos del emisor no se dibuja nada.
 */
export async function generatePdfs({
  config,
  createExporter,
  signal,
  vouchers,
}: GeneratePdfsOptions): Promise<PdfOutcome[]> {
  const [first] = vouchers;

  if (!first) {
    return [];
  }

  // Uno para todos: el corte es uno solo.
  const interrupted = interruptedPdfError();
  let exporter: PdfExporter;

  try {
    resolvePdfIssuer(config, first.result.voucherKind.letter);

    if (signal?.aborted) {
      throw interrupted;
    }

    exporter = createExporter();
  } catch (error) {
    return vouchers.map(() => toPdfFailure(signal?.aborted ? interrupted : error));
  }

  const outcomes: PdfOutcome[] = [];

  for (const voucher of vouchers) {
    try {
      outcomes.push(await unlessAborted(signal, interrupted, () => exporter.export(voucher, config)));
    } catch (error) {
      outcomes.push(toPdfFailure(error));
    }
  }

  return outcomes;
}
