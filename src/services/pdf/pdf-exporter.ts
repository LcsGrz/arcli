import { mkdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

import { withFilePath } from '../../lib/files/file-error';
import type { BillingExecutionResult } from '../../modules/billing/billing.types.internal';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import type { ExportExecutionResult } from '../../modules/export/export.types';
import type {
  InvoicePdfData,
  InvoicePdfIssuer,
  InvoicePdfOptions,
  PdfVoucherExtras,
} from '../../modules/pdf/pdf.types';
import { mapBillingResultToPdfData, mapExportResultToPdfData } from '../../modules/pdf/pdf-data.mapper';
import { buildPdfFileName } from '../../modules/pdf/pdf-file-name';
import { resolvePdfIssuer } from '../../modules/pdf/pdf-issuer';
import { writeNewFile } from '../files/write-new-file';

import { escapeHtmlStrings } from './escape-html';
import type { PdfRenderer } from './pdf-plugin';

/** @internal Exportado para los tests. */
export const TESTING_FOOTER = 'COMPROBANTE DE PRUEBA - SIN VALIDEZ FISCAL';

function readLogoAsDataUrl(path: string | undefined): string | undefined {
  if (!path) {
    return undefined;
  }

  const mime = extname(path).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';

  return `data:${mime};base64,${withFilePath(path, () => readFileSync(path)).toString('base64')}`;
}

/**
 * Una subcarpeta por CUIT emisor, para que dos emisores con el mismo punto de venta y numero no se pisen. Los de
 * testing van ademas a `testing/` y con un pie que avisa que no valen, para no mezclarlos con los reales.
 */
function resolvePdfTargetFolder(
  folder: string,
  environment: BillingExecutionResult['environment'],
  cuit: string,
): string {
  return environment === 'testing' ? join(folder, 'testing', cuit) : join(folder, cuit);
}

interface VoucherPdfInput<Result extends BillingExecutionResult | ExportExecutionResult> {
  readonly config: Pick<ArcliConfig, 'cuit' | 'emisor'>;
  readonly extras?: PdfVoucherExtras;
  readonly folder: string;
  readonly renderer: PdfRenderer;
  readonly result: Result;
}

export type ExportPdfInput = VoucherPdfInput<BillingExecutionResult>;

/** La E lo lleva todo en el comprobante: no tiene extras. */
export type ExportacionPdfInput = Omit<VoucherPdfInput<ExportExecutionResult>, 'extras'>;

/** Lo de las dos familias: solo cambia como se mapean los datos del comprobante. */
async function writeVoucherPdf<Result extends BillingExecutionResult | ExportExecutionResult>(
  input: VoucherPdfInput<Result>,
  mapToData: (result: Result, issuer: InvoicePdfIssuer, extras: PdfVoucherExtras | undefined) => InvoicePdfData,
): Promise<string> {
  const { result } = input;
  const issuer = resolvePdfIssuer(input.config, result.voucherKind.letter);
  const data = mapToData(result, issuer, input.extras);
  const options: InvoicePdfOptions = {
    footerText: result.environment === 'testing' ? TESTING_FOOTER : undefined,
    logo: readLogoAsDataUrl(input.config.emisor.logo),
  };
  const bytes = await input.renderer.render(escapeHtmlStrings(data), options);
  const folder = resolvePdfTargetFolder(input.folder, result.environment, issuer.cuit);

  mkdirSync(folder, { recursive: true });

  return writeNewFile(join(folder, buildPdfFileName(result.voucherKind, data.puntoVenta, data.cbteDesde)), bytes);
}

/** Genera y guarda el PDF de un comprobante emitido, sin pisar uno existente. Devuelve la ruta del archivo. */
export function exportBillingPdf(input: ExportPdfInput): Promise<string> {
  return writeVoucherPdf(input, mapBillingResultToPdfData);
}

/** Igual que `exportBillingPdf`, con el detalle real de WSFEX y el CUIT del pais del cliente. */
export function exportExportacionPdf(input: ExportacionPdfInput): Promise<string> {
  return writeVoucherPdf(input, mapExportResultToPdfData);
}
