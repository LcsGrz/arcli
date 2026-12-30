import type { Command } from 'commander';

import { AppError } from '../../lib/errors/app-error';
import { parseZodInput } from '../../lib/json/zod-issues';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import type { EmailOutcome } from '../../modules/email/email.types';
import type { EmailableResult, EmailableVoucher } from '../../modules/email/email-delivery';
import { deliveryPanels, serializeEmailOutcome } from '../../modules/email/email-outcome.presenter';
import { unsentEmail, type VoucherEmailInput } from '../../modules/email/email-request';
import { describeUnreadSavedData } from '../../modules/local-data/local-save.presenter';
import { type ExportPdfInput, issuedExportPdf, parseExportPdfInput } from '../../modules/pdf/issued-export-pdf';
import { assertIssuedPdfSupported, issuedPdf, issuedPdfInputSchema } from '../../modules/pdf/issued-pdf';
import { missingCharacterNotices } from '../../modules/pdf/missing-characters';
import { describeIssuedExportPdf, describeIssuedPdf, formatPdfOutcomeAsText } from '../../modules/pdf/pdf.presenter';
import { serializePdfOutcome } from '../../modules/pdf/pdf.serialize';
import type { SavedPdf } from '../../modules/pdf/pdf.types';
import {
  type BillingPdfInput,
  billingPdfVoucher,
  generatePdfs,
  type PdfVoucher,
} from '../../modules/pdf/pdf-generation';
import { serializeVoucherKind } from '../../modules/vouchers/voucher-history.presenter';
import { type LookedUpVoucherDetail, savedRecordOf, type SavedRecordRead } from '../../modules/vouchers/voucher-lookup';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import { parseQueriedNumber, resolveRequestedVoucher } from '../../modules/vouchers/voucher-query';
import type { StoredVoucherRecord } from '../../modules/vouchers/voucher-record-store';
import { attentionNoticesPanel } from '../../ui';
import type { CliLocalRuntime } from '../arca-runtime';
import { writeCommandOutput } from '../command-output';
import { completeIssuer } from '../interactive/issuer';
import { isInteractiveTerminal } from '../interactive-terminal';
import { serializeOrigin } from '../voucher-lookup-output';
import { type CommandLookup, lookupDetailForCommand, warnLocalLookup, withLocalLookupNotices } from '../voucher-query';

import { createPdfExporter, defaultPdfStepDependencies } from './billing.command.pdf';
import type { IssuedPdfOptions } from './issued-pdf.options';

/** El PDF recién hecho de un comprobante ya emitido, con lo que hace falta para contarlo o mandarlo. */
export interface IssuedPdf {
  /** La que llevó el PDF: con el emisor de ese comprobante. */
  readonly config: ArcliConfig;
  readonly detail: LookedUpVoucherDetail;
  readonly local: CliLocalRuntime;
  readonly notices: readonly string[];
  readonly pdf: SavedPdf;
  /** Lo guardado de ese comprobante en esta computadora, si está. */
  readonly record?: StoredVoucherRecord;
  readonly voucher: PdfVoucher;
}

/** Lo que recibe `generatePdfs`, con los avisos de lo que falta, de cualquier familia. */
function preparePdf(
  detail: LookedUpVoucherDetail,
  options: {
    readonly config: ArcliConfig;
    readonly record?: StoredVoucherRecord;
    readonly typed: BillingPdfInput & ExportPdfInput;
  },
): { readonly config: ArcliConfig; readonly notices: readonly string[]; readonly voucher: PdfVoucher } {
  if (detail.service === 'wsfex') {
    const issued = issuedExportPdf({ ...options, detail });

    return {
      config: issued.config,
      notices: describeIssuedExportPdf(issued, { namesOptions: true }),
      voucher: { family: 'export', result: issued.result },
    };
  }

  const issued = issuedPdf({ ...options, detail });

  return {
    config: issued.config,
    notices: describeIssuedPdf(issued, { namesOptions: true }),
    voucher: billingPdfVoucher(issued.result, issued.input, issued.config),
  };
}

/** El PDF de lo consultado, con sus avisos. Si no sale, lanza su error. */
async function exportIssuedPdf({
  asksIssuer,
  detail,
  local,
  records,
  typed,
  waiting,
}: Omit<CommandLookup, 'countryNames'> & {
  readonly asksIssuer: boolean;
  readonly typed: BillingPdfInput;
}): Promise<IssuedPdf> {
  if (detail.service === 'wsfe') {
    assertIssuedPdfSupported(detail.voucher);
  }

  const { arcaType } = detail.voucherKind;
  const { cae, number } = detail.voucher;
  const { readFailed, record }: SavedRecordRead = records
    ? await savedRecordOf(records, { arcaType, cae, number, pointOfSale: detail.pointOfSale }, detail.local).finally(
        () => waiting.stop(),
      )
    : {};
  const prepared = preparePdf(detail, { config: local.config, record, typed });
  const { notices, voucher } = prepared;
  let { config } = prepared;

  // En una terminal se piden los datos del emisor que faltan; con Esc, el error de siempre.
  if (asksIssuer && !local.outputJson && isInteractiveTerminal()) {
    waiting.stop();
    config = await completeIssuer(config, 'no generar el PDF');
  }
  const [outcome] = await generatePdfs({
    config,
    createExporter: () => createPdfExporter(config, defaultPdfStepDependencies),
    vouchers: [voucher],
  });

  if (!outcome) {
    throw new Error('La generación del PDF terminó sin resultado.');
  }

  if ('error' in outcome) {
    const { code, message, suggestion } = outcome.error;

    throw new AppError(message, { code, suggestion });
  }

  return {
    config,
    detail,
    local,
    notices: [...(readFailed ? [describeUnreadSavedData(readFailed)] : []), ...notices],
    pdf: outcome,
    record,
    voucher,
  };
}

/**
 * Busca un comprobante ya emitido, como `consultar`, y hace su PDF. No emite nada. Con `asksIssuer` en `false` no
 * pregunta los datos del emisor que faltan: lo usa quien hace varios y ya los preguntó una vez.
 */
export async function generateIssuedPdf(
  shortcut: string,
  rawNumber: string,
  options: IssuedPdfOptions,
  self: Command,
  { asksIssuer = true }: { readonly asksIssuer?: boolean } = {},
): Promise<IssuedPdf> {
  const voucher = resolveRequestedVoucher(shortcut);
  const number = parseQueriedNumber(rawNumber);
  const saleCondition = options.condicionVenta ?? options.cv;
  const receiver = { receiverAddress: options.receptorDomicilio, receiverName: options.receptorNombre };
  const typed =
    voucher.service === 'wsfex'
      ? parseExportPdfInput({ ...receiver, description: options.descripcion, saleCondition })
      : parseZodInput(issuedPdfInputSchema, { ...receiver, pdfDescription: options.descripcion, saleCondition });
  const { detail, local, records, waiting } = await lookupDetailForCommand(self, options, {
    forPdf: true,
    number,
    voucher,
  });

  return exportIssuedPdf({ asksIssuer, detail, local, records, typed, waiting }).catch((error: unknown) => {
    throw withLocalLookupNotices(error, local, detail);
  });
}

/** El PDF de uno ya emitido, como lo manda `attachEmails`. `request`, a quién y con qué asunto. */
export function issuedEmailable(
  { pdf, voucher }: Pick<IssuedPdf, 'pdf' | 'voucher'>,
  request: VoucherEmailInput,
): EmailableVoucher<PdfVoucher['result'] & EmailableResult> {
  return {
    advice: () => ({ text: `El PDF quedó guardado en ${pdf.path}.` }),
    result: { ...voucher.result, ...unsentEmail(request), pdf },
    subject: request.emailSubject,
    voucher: () => voucher,
  };
}

/** Todo lo que hay que mirar en ese PDF. */
export const issuedPdfNotices = ({ notices, pdf }: IssuedPdf): string[] => [
  ...notices,
  ...missingCharacterNotices(pdf),
];

/** Dónde quedó el PDF, con sus avisos. `email`, lo que pasó al mandarlo. */
export function issuedPdfPanels({ detail, notices, pdf }: IssuedPdf, email?: EmailOutcome): string {
  return [
    formatPdfOutcomeAsText(
      pdf,
      `${detail.voucherKind.displayName} ${formatVoucherNumber(detail.pointOfSale, detail.voucher.number)}`,
    ),
    ...deliveryPanels({ email }),
    ...(notices.length > 0 ? [attentionNoticesPanel('Avisos', notices)] : []),
  ].join('\n');
}

/** Lo que se hizo: el PDF y, si se mandó, el email. Con `pdfShown`, el PDF ya se mostró para preguntar si se manda. */
export async function writeIssuedPdf(
  issued: IssuedPdf,
  { email, pdfShown = false }: { readonly email?: EmailOutcome; readonly pdfShown?: boolean } = {},
): Promise<void> {
  const { detail, local, pdf } = issued;

  writeCommandOutput(local.outputJson, {
    json: () => ({
      ...serializeVoucherKind(detail.voucherKind),
      entorno: detail.environment,
      puntoVenta: detail.pointOfSale,
      numero: detail.voucher.number,
      ...serializeOrigin(detail.origin),
      ...serializePdfOutcome(pdf),
      ...serializeEmailOutcome(email),
      avisos: issuedPdfNotices(issued),
    }),
    text: () => (pdfShown ? deliveryPanels({ email }).join('\n') : issuedPdfPanels(issued, email)),
  });

  await warnLocalLookup(local, detail);
}
