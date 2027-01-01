import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, parse } from 'node:path';

import { withFilePath } from '../../lib/files/file-error';
import { imageType } from '../../lib/files/image-type';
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
import { buildPdfFileName } from '../../modules/pdf/pdf-file-name';
import { resolvePdfIssuer } from '../../modules/pdf/pdf-issuer';
import { missingPaymentAccount } from '../../modules/pdf/pdf-payment-account';
import { writeNewFile } from '../files/write-new-file';

import type { PdfRenderer } from './pdf-renderer';

const TESTING_FOOTER = 'COMPROBANTE DE PRUEBA - SIN VALIDEZ FISCAL';

function readLogoAsDataUrl(path: string | undefined): string | undefined {
  if (!path) {
    return undefined;
  }

  const image = withFilePath(path, () => readFileSync(path));
  const type = imageType(image);

  if (!type) {
    throw new PdfError('PDF_GENERATION_ERROR', `El logo (${shortenPath(path)}) no es una imagen PNG o JPG.`, {
      suggestion: 'Exportalo de nuevo como PNG o JPG y elegilo con `arcli config establecer emisor.logo <ruta>`.',
    });
  }

  return `data:image/${type};base64,${image.toString('base64')}`;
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

/** Dónde queda el PDF de un comprobante en la carpeta de los PDF (`pdfCarpeta`), esté o no. */
function issuedPdfPath(
  folder: string,
  { cuit, environment }: { readonly cuit: string; readonly environment: BillingExecutionResult['environment'] },
  fileName: string,
): string {
  return join(resolvePdfTargetFolder(folder, environment, cuit), fileName);
}

/**
 * El último PDF que se generó de ese comprobante: rehacerlo no pisa el anterior, queda como `…-2.pdf` (`writeNewFile`).
 * Por fecha y no por número, porque borrar uno libera su nombre.
 */
export function latestIssuedPdf(
  folder: string,
  owner: Parameters<typeof issuedPdfPath>[1],
  fileName: string,
): string | undefined {
  const { dir, ext, name } = parse(issuedPdfPath(folder, owner, fileName));

  if (!existsSync(dir)) {
    return undefined;
  }

  return readdirSync(dir)
    .filter(
      (file) => file.startsWith(name) && file.endsWith(ext) && /^(?:-\d+)?$/.test(file.slice(name.length, -ext.length)),
    )
    .map((file) => join(dir, file))
    .map((path) => ({ madeAt: statSync(path).mtimeMs, path }))
    .toSorted((one, other) => other.madeAt - one.madeAt || other.path.length - one.path.length)[0]?.path;
}

interface VoucherPdfInput<Result extends BillingExecutionResult | ExportExecutionResult> {
  readonly config: Pick<ArcliConfig, 'cuit' | 'emisor'>;
  /** La E lo lleva todo en el comprobante: no tiene. */
  readonly extras?: PdfVoucherExtras;
  readonly folder: string;
  readonly renderer: PdfRenderer;
  readonly result: Result;
}

/**
 * Genera y guarda el PDF de un comprobante emitido, sin pisar uno existente. Entre las dos familias solo cambia como se
 * mapean los datos del comprobante.
 */
export async function writeVoucherPdf<Result extends BillingExecutionResult | ExportExecutionResult>(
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
  const target = issuedPdfPath(
    input.folder,
    { cuit: issuer.cuit, environment: result.environment },
    buildPdfFileName(result.voucherKind, data.puntoVenta, data.cbteDesde),
  );

  mkdirSync(dirname(target), { recursive: true });

  const path = writeNewFile(target, bytes);

  const missingAccount = missingPaymentAccount(result.voucherKind, data.fce, input.extras?.cuenta);

  return {
    ...(missingAccount === undefined ? {} : { missingAccount }),
    ...(texts.length > 0 ? { missingCharacters: { itemCount: data.items.length, texts } } : {}),
    path,
  };
}
