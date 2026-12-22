import type { Command } from 'commander';

import { AppError } from '../../lib/errors/app-error';
import { parseZodInput } from '../../modules/billing/billing.zod-errors';
import { assertIssuedPdfSupported, issuedPdf, issuedPdfInputSchema } from '../../modules/pdf/issued-pdf';
import { describeIssuedPdf, formatPdfOutcomeAsText } from '../../modules/pdf/pdf.presenter';
import { serializePdfOutcome } from '../../modules/pdf/pdf.serialize';
import { billingPdfVoucher, generatePdfs } from '../../modules/pdf/pdf-generation';
import { serializeVoucherKind } from '../../modules/vouchers/voucher-history.presenter';
import { savedRecordOf } from '../../modules/vouchers/voucher-lookup';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import { parseQueriedNumber, resolveQueryableVoucher } from '../../modules/vouchers/voucher-query';
import { isLasting } from '../../modules/vouchers/voucher-record-saving';
import { attentionNoticesPanel } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createPdfGenerateHelp } from '../help';
import { isInteractiveTerminal } from '../interactive-terminal';
import { serializeOrigin } from '../voucher-lookup-output';
import {
  addPointOfSaleOptions,
  type ArcaOption,
  lookupDetailForCommand,
  type PointOfSaleOptions,
  warnLocalLookup,
} from '../voucher-query';

import { defaultPdfStepDependencies, loadPdfExporter, withCancellationAsNo } from './billing.command.pdf';

interface PdfGenerateOptions extends ArcaOption, PointOfSaleOptions {
  readonly condicionVenta?: string;
  readonly cv?: string;
  readonly descripcion?: string;
  readonly receptorDomicilio?: string;
  readonly receptorNombre?: string;
}

/**
 * `arcli pdf generar <tipo> <numero>`: el PDF de un comprobante ya emitido, como el que salió (o habría salido) al
 * emitir. Lo busca como `consultar` y no emite nada. El PDF es lo único que se pide: si no sale, es el error del comando.
 */
export function registerPdfGenerateCommand(pdfCommand: Command): void {
  const generate = addPointOfSaleOptions(
    pdfCommand
      .command('generar')
      .argument('<tipo>', 'atajo del comprobante, por ejemplo fb, fc o nca')
      .argument('<numero>', 'número del comprobante')
      .description('generar el PDF de un comprobante ya emitido, sin emitir nada'),
  )
    .option('--descripcion <texto>', 'detalle del comprobante en el PDF; por defecto el guardado o "Según detalle"')
    .option(
      '--condicion-venta <tipo>',
      'condición de venta en el PDF; por defecto la guardada o la de la config (alias: --cv)',
    )
    .option('--cv <tipo>', 'alias de --condicion-venta')
    .option('--receptor-nombre <texto>', 'nombre o razón social del receptor en el PDF; por defecto el guardado')
    .option('--receptor-domicilio <texto>', 'domicilio del receptor en el PDF; por defecto el guardado')
    .addHelpText('after', createPdfGenerateHelp());

  registerQueryOptions(generate);
  configureSpanishHelp(generate);

  generate.action(async (shortcut: string, rawNumber: string, options: PdfGenerateOptions, self: Command) => {
    const voucher = resolveQueryableVoucher(shortcut);

    assertIssuedPdfSupported(voucher);

    const number = parseQueriedNumber(rawNumber);
    const typed = parseZodInput(issuedPdfInputSchema, {
      pdfDescription: options.descripcion,
      receiverAddress: options.receptorDomicilio,
      receiverName: options.receptorNombre,
      saleCondition: options.condicionVenta ?? options.cv,
    });
    const { detail, local, records, waiting } = await lookupDetailForCommand(self, options, { number, voucher });

    assertIssuedPdfSupported(detail);

    const { readFailed } = detail.local;
    const record =
      // Una base que no se pudo leer por algo que dura (tomada por otro ARCLI) no se vuelve a esperar.
      records && !(readFailed && isLasting(readFailed))
        ? await savedRecordOf(records, {
            arcaType: voucher.voucherKind.arcaType,
            cae: detail.voucher.cae,
            number,
            pointOfSale: detail.pointOfSale,
          }).finally(() => waiting.stop())
        : undefined;
    const issued = issuedPdf({ config: local.config, detail, record, typed });
    const [outcome] = await generatePdfs({
      config: issued.config,
      loadExporter: () =>
        loadPdfExporter(
          issued.config,
          isInteractiveTerminal() && !local.outputJson,
          withCancellationAsNo(defaultPdfStepDependencies),
        ),
      vouchers: [billingPdfVoucher(issued.result, issued.input, issued.config)],
    });

    if (!outcome) {
      throw new Error('La generación del PDF terminó sin resultado.');
    }

    if ('error' in outcome) {
      const { code, message, suggestion } = outcome.error;

      throw new AppError(message, { code, suggestion });
    }

    const notices = describeIssuedPdf(issued);

    writeCommandOutput(local.outputJson, {
      json: () => ({
        ...serializeVoucherKind(detail.voucherKind),
        entorno: detail.environment,
        puntoVenta: detail.pointOfSale,
        numero: number,
        ...serializeOrigin(detail.origin),
        ...serializePdfOutcome(outcome),
        avisos: notices,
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
