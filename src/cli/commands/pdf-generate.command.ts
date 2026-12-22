import type { Command } from 'commander';

import { AppError } from '../../lib/errors/app-error';
import { parseZodInput } from '../../modules/billing/billing.zod-errors';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import { describeUnreadSavedData } from '../../modules/local-data/local-save.presenter';
import { type ExportPdfInput, issuedExportPdf, parseExportPdfInput } from '../../modules/pdf/issued-export-pdf';
import { assertIssuedPdfSupported, issuedPdf, issuedPdfInputSchema } from '../../modules/pdf/issued-pdf';
import { missingCharacterNotices } from '../../modules/pdf/missing-characters';
import { describeIssuedExportPdf, describeIssuedPdf, formatPdfOutcomeAsText } from '../../modules/pdf/pdf.presenter';
import { serializePdfOutcome } from '../../modules/pdf/pdf.serialize';
import type { PdfOutcome } from '../../modules/pdf/pdf.types';
import {
  type BillingPdfInput,
  billingPdfVoucher,
  generatePdfs,
  type PdfVoucher,
} from '../../modules/pdf/pdf-generation';
import { serializeVoucherKind } from '../../modules/vouchers/voucher-history.presenter';
import { type LookedUpVoucherDetail, savedRecordOf, type SavedRecordRead } from '../../modules/vouchers/voucher-lookup';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import { parseQueriedNumber, resolveQueryableVoucher } from '../../modules/vouchers/voucher-query';
import type { StoredVoucherRecord } from '../../modules/vouchers/voucher-record-store';
import { attentionNoticesPanel } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createPdfGenerateHelp } from '../help';
import { completeIssuer } from '../interactive/issuer';
import { isInteractiveTerminal } from '../interactive-terminal';
import { serializeOrigin } from '../voucher-lookup-output';
import {
  addPointOfSaleOptions,
  type ArcaOption,
  type CommandLookup,
  lookupDetailForCommand,
  type PointOfSaleOptions,
  warnLocalLookup,
  withLocalLookupNotices,
} from '../voucher-query';

import { createPdfExporter, defaultPdfStepDependencies } from './billing.command.pdf';

interface PdfGenerateOptions extends ArcaOption, PointOfSaleOptions {
  readonly condicionVenta?: string;
  readonly cv?: string;
  readonly descripcion?: string;
  readonly receptorDomicilio?: string;
  readonly receptorNombre?: string;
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

/** El PDF de lo consultado, con sus avisos. Si no sale, lanza su error: es lo único que se pidió. */
async function generateIssuedPdf({
  detail,
  local,
  records,
  typed,
  waiting,
}: Omit<CommandLookup, 'countryNames'> & { readonly typed: BillingPdfInput }): Promise<{
  readonly notices: readonly string[];
  readonly outcome: PdfOutcome;
}> {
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
  if (!local.outputJson && isInteractiveTerminal()) {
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
    notices: [...(readFailed ? [describeUnreadSavedData(readFailed)] : []), ...notices],
    outcome,
  };
}

/**
 * `arcli pdf generar <tipo> <numero>`: el PDF de un comprobante ya emitido, como el que salió (o habría salido) al
 * emitir. Lo busca como `consultar` y no emite nada. El PDF es lo único que se pide: si no sale, es el error del comando.
 */
export function registerPdfGenerateCommand(pdfCommand: Command): void {
  const generate = addPointOfSaleOptions(
    pdfCommand
      .command('generar')
      .argument('<tipo>', 'atajo del comprobante, por ejemplo fb, nca o fe')
      .argument('<numero>', 'número del comprobante')
      .description('generar el PDF de un comprobante ya emitido, sin emitir nada'),
  )
    .option('--descripcion <texto>', 'detalle del comprobante en el PDF; por defecto el guardado o "Según detalle"')
    .option(
      '--condicion-venta <tipo>',
      'condición de venta en el PDF, salvo en la E; por defecto la guardada o la de la config (alias: --cv)',
    )
    .option('--cv <tipo>', 'alias de --condicion-venta')
    .option('--receptor-nombre <texto>', 'nombre o razón social del receptor en el PDF; por defecto el guardado')
    .option('--receptor-domicilio <texto>', 'domicilio del receptor en el PDF; por defecto el guardado')
    .addHelpText('after', createPdfGenerateHelp());

  registerQueryOptions(generate);
  configureSpanishHelp(generate);

  generate.action(async (shortcut: string, rawNumber: string, options: PdfGenerateOptions, self: Command) => {
    const voucher = resolveQueryableVoucher(shortcut);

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

    const { notices, outcome } = await generateIssuedPdf({ detail, local, records, typed, waiting }).catch(
      (error: unknown) => {
        throw withLocalLookupNotices(error, local, detail);
      },
    );

    writeCommandOutput(local.outputJson, {
      json: () => ({
        ...serializeVoucherKind(voucher.voucherKind),
        entorno: detail.environment,
        puntoVenta: detail.pointOfSale,
        numero: number,
        ...serializeOrigin(detail.origin),
        ...serializePdfOutcome(outcome),
        avisos: [...notices, ...missingCharacterNotices(outcome)],
      }),
      text: () =>
        [
          formatPdfOutcomeAsText(
            outcome,
            `${detail.voucherKind.displayName} ${formatVoucherNumber(detail.pointOfSale, number)}`,
          ),
          ...(notices.length > 0 ? [attentionNoticesPanel('Avisos', notices)] : []),
        ].join('\n'),
    });

    await warnLocalLookup(local, detail);
  });
}
