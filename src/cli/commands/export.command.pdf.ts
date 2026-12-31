import type { ArcliConfig } from '../../modules/config/config.schemas';
import type { EmailableVoucher } from '../../modules/email/email-delivery';
import { emailRetryAdvice } from '../../modules/email/email-retry';
import type { ExportExecutionResult, ExportVoucherInput } from '../../modules/export/export.types';
import type { IssuedVoucherRef } from '../../modules/pdf/issued-command';
import { decidePdfs } from '../../modules/pdf/pdf-decision';
import { generatePdfs } from '../../modules/pdf/pdf-generation';
import { withPdfRetry } from '../../modules/pdf/pdf-retry';
import { exportPdfCorrection } from '../../modules/vouchers/voucher-record-correction';
import { type CorrectableRecords, correctRecordAfterPdf } from '../record-correction';

import {
  attachEmails,
  completeIssuerAfterAsking,
  confirmPdfs,
  createPdfExporter,
  defaultPdfStepDependencies,
  type PdfStepDependencies,
  withCancellationAsNo,
} from './billing.command.pdf';

export interface ExportPdfOptions {
  readonly config: ArcliConfig;
  readonly input: ExportVoucherInput;
  /** Hay alguien para responder preguntas: terminal interactiva y sin --json. */
  readonly interactive: boolean;
  /** Para dejar guardado el emisor que se complete al decir que sí al PDF, después de emitir. */
  readonly records?: CorrectableRecords;
}

/** Con qué comando se vuelve a hablar de una E recién emitida. */
const issuedRefOf = (result: ExportExecutionResult): IssuedVoucherRef => ({
  environment: result.environment,
  number: result.response.arcaNumber || result.payload.Cbte_nro,
  pointOfSale: result.payload.Punto_vta,
  shortcut: result.voucherKind.shortcut,
});

/** Una E o una nota E recién emitida, como la manda `attachEmails`. */
export function exportEmailable(
  result: ExportExecutionResult,
  input: ExportVoucherInput,
): EmailableVoucher<ExportExecutionResult> {
  return {
    advice: emailRetryAdvice(issuedRefOf(result), input.emailSubject),
    result,
    subject: input.emailSubject,
    voucher: () => ({ family: 'export', result }),
  };
}

/**
 * Genera el PDF del comprobante emitido y lo manda por email si se pidió. El comprobante ya esta emitido, asi que un error del PDF se devuelve en
 * `pdf.error` y no cambia el codigo de salida.
 */
export async function attachExportPdf(
  result: ExportExecutionResult,
  options: ExportPdfOptions,
  defaultDeps: PdfStepDependencies = defaultPdfStepDependencies,
): Promise<ExportExecutionResult> {
  const deps = withCancellationAsNo(defaultDeps);

  const planned = decidePdfs({
    interactive: options.interactive,
    mode: options.config.pdf,
    vouchers: [{ flag: options.input.pdf, result }],
  });
  const decisions = await confirmPdfs(planned, deps);
  const [decision] = decisions;

  if (decision === 'omitir') {
    return result;
  }

  const config = await completeIssuerAfterAsking(options.config, planned, decisions, deps);
  const [pdf] = await generatePdfs({
    config,
    createExporter: () => createPdfExporter(config, deps),
    signal: deps.interruption?.signal,
    vouchers: [{ family: 'export', result }],
  });

  if (config !== options.config && pdf && 'path' in pdf) {
    await correctRecordAfterPdf(
      options.records,
      { cae: result.response.cae ?? null, environment: result.environment, localRecord: result.localRecord },
      exportPdfCorrection(config),
    );
  }

  const withPdf = { ...result, pdf: pdf && withPdfRetry(pdf, issuedRefOf(result)) };
  const [delivered = withPdf] = await attachEmails([exportEmailable(withPdf, options.input)], config, deps);

  return delivered;
}
