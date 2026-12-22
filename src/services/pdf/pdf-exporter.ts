import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { withFilePath } from '../../lib/files/file-error';
import { shortenPath } from '../../lib/paths/mask-path';
import type { BillingExecutionResult } from '../../modules/billing/billing.types.internal';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import type { ExportExecutionResult } from '../../modules/export/export.types';
import { PdfError } from '../../modules/pdf/pdf.errors';
import type {
  InvoicePdfData,
  InvoicePdfIssuer,
  InvoicePdfOptions,
  PdfVoucherExtras,
  SavedPdf,
} from '../../modules/pdf/pdf.types';
import { mapBillingResultToPdfData, mapExportResultToPdfData } from '../../modules/pdf/pdf-data.mapper';
import { buildPdfFileName } from '../../modules/pdf/pdf-file-name';
import { resolvePdfIssuer } from '../../modules/pdf/pdf-issuer';
import { writeNewFile } from '../files/write-new-file';

import type { PdfRenderer } from './pdf-renderer';

const TESTING_FOOTER = 'COMPROBANTE DE PRUEBA - SIN VALIDEZ FISCAL';

/** El principio de un PNG y de un JPEG: `@arcli/pdf` mira el contenido, no la extensión. */
const IMAGE_SIGNATURES = [Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from([0xff, 0xd8])] as const;

function readLogoAsDataUrl(path: string | undefined): string | undefined {
  if (!path) {
    return undefined;
  }

  const image = withFilePath(path, () => readFileSync(path));
  const type = IMAGE_SIGNATURES.findIndex((signature) => image.subarray(0, signature.length).equals(signature));

  if (type === -1) {
    throw new PdfError('PDF_GENERATION_ERROR', `El logo (${shortenPath(path)}) no es una imagen PNG o JPG.`, {
      suggestion: 'Exportalo de nuevo como PNG o JPG y elegilo con `arcli config establecer emisor.logo <ruta>`.',
    });
  }

  return `data:image/${type === 0 ? 'png' : 'jpeg'};base64,${image.toString('base64')}`;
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
): Promise<SavedPdf> {
  const { result } = input;
  const issuer = resolvePdfIssuer(input.config, result.voucherKind.letter);
  const data = mapToData(result, issuer, input.extras);
  const options: InvoicePdfOptions = {
    footerText: result.environment === 'testing' ? TESTING_FOOTER : undefined,
    logo: readLogoAsDataUrl(input.config.emisor.logo),
  };
  const { bytes, missingCharacters: texts } = await input.renderer.render(data, options);
  const folder = resolvePdfTargetFolder(input.folder, result.environment, issuer.cuit);

  mkdirSync(folder, { recursive: true });

  const path = writeNewFile(join(folder, buildPdfFileName(result.voucherKind, data.puntoVenta, data.cbteDesde)), bytes);

  return texts.length > 0 ? { missingCharacters: { itemCount: data.items.length, texts }, path } : { path };
}

/** Genera y guarda el PDF de un comprobante emitido, sin pisar uno existente. */
export function exportBillingPdf(input: ExportPdfInput): Promise<SavedPdf> {
  return writeVoucherPdf(input, mapBillingResultToPdfData);
}

/** Igual que `exportBillingPdf`, con el detalle real de WSFEX y el CUIT del pais del cliente. */
export function exportExportacionPdf(input: ExportacionPdfInput): Promise<SavedPdf> {
  return writeVoucherPdf(input, mapExportResultToPdfData);
}
