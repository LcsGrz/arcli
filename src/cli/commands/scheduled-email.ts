import type { ArcliConfig } from '../../modules/config/config.schemas';
import { unsentEmail, type VoucherEmailInput } from '../../modules/email/email-request';
import { resolvePdfIssuer } from '../../modules/pdf/pdf-issuer';
import type { RetryReport } from '../../modules/pending/pending-retry.presenter';
import type { RetriedVoucher } from '../../modules/pending/pending-retry.types';
import type { ScheduledRun } from '../../modules/pending/scheduled.presenter';
import type { CliArcaRuntime } from '../arca-runtime';
import { continueWithIssuer } from '../config-service';
import { recordFailedExportPdf, recordFailedPdfs } from '../emitted-vouchers';
import { completeIssuer } from '../interactive/issuer';
import { readyEmailAccount } from '../interactive/send-email';
import { isInteractiveTerminal } from '../interactive-terminal';
import type { DeliveryInterruption } from '../interruption';
import { emailDeliveryPorts, emailIsReady } from '../voucher-email';

import { attachPdfs, interruptiblePdfSteps, type PdfStepDependencies } from './billing.command.pdf';
import { attachExportPdf } from './export.command.pdf';

/* El email de los programados: se controla al programar, porque ese día no hay quién lo arregle, y sale una sola vez. */

/**
 * La config con la que se puede mandar: en una terminal ofrece completar lo que falta. Si algo sigue faltando es un error,
 * y no se programa nada. Sin email, la que hay.
 */
export async function configToEmail(
  { config, outputJson }: Pick<CliArcaRuntime, 'config' | 'outputJson'>,
  { email }: VoucherEmailInput,
  /** Qué pasa con Esc al pedir tus datos. */
  escape = 'no programarlo',
): Promise<ArcliConfig> {
  if (!email) {
    return config;
  }

  const asks = !outputJson && isInteractiveTerminal();
  const issuer = asks ? await completeIssuer(config, escape) : config;

  // Solo para que falle si falta algún dato: la letra no cambia cuáles hacen falta.
  resolvePdfIssuer(issuer, 'c');

  const ready =
    asks && !emailIsReady(issuer) ? { ...issuer, email: (await readyEmailAccount()) ?? issuer.email } : issuer;

  emailDeliveryPorts(ready).loadAccount();

  return ready;
}

/** Los de un CUIT, entorno y servicio, con la config con que se emitieron. */
export interface SentRun extends ScheduledRun {
  readonly config?: ArcliConfig;
}

interface RequestedEmail {
  readonly email: string[];
  readonly emailSubject: string | undefined;
}

interface ToEmail {
  readonly email: RequestedEmail;
  readonly report: RetryReport;
  readonly voucher: RetriedVoucher;
}

/** Solo los que ARCA autorizó en esta vuelta: de los demás no se sabe si ya le llegó. */
function toEmail(report: RetryReport): readonly ToEmail[] {
  if (report.kind !== 'reintentado' || report.result.kind !== 'emitido') {
    return [];
  }

  const { pending, voucher } = report.result;
  const email = pending.contexto?.programada?.email;

  return email ? [{ email: { email: [...email.para], emailSubject: email.asunto }, report, voucher }] : [];
}

const withVoucher = (report: RetryReport, voucher: RetriedVoucher | undefined): RetryReport =>
  voucher && report.kind === 'reintentado' && report.result.kind === 'emitido'
    ? { ...report, result: { ...report.result, voucher } }
    : report;

/** Con su PDF y su email, como `--email` al emitir. */
async function deliverVouchers(
  vouchers: readonly ToEmail[],
  config: ArcliConfig,
  deps: PdfStepDependencies,
): Promise<readonly RetriedVoucher[]> {
  const billing = vouchers.flatMap(({ email, voucher }) =>
    voucher.servicio === 'wsfe'
      ? [{ input: { ...voucher.input, ...email, pdf: true }, result: { ...voucher.result, ...unsentEmail(email) } }]
      : [],
  );
  const billed = await attachPdfs(
    { config, inputs: billing.map(({ input }) => input), interactive: false, results: billing.map((it) => it.result) },
    deps,
  );
  const delivered: RetriedVoucher[] = [];

  recordFailedPdfs(billed);

  for (const { email, voucher } of vouchers) {
    if (voucher.servicio === 'wsfe') {
      // Vuelve uno por comprobante, en el mismo orden.
      delivered.push({ ...voucher, result: billed.shift() ?? voucher.result });
      continue;
    }

    const input = { ...voucher.input, ...email, pdf: true };
    const result = await attachExportPdf(
      { ...voucher.result, ...unsentEmail(email) },
      { config, input, interactive: false },
      deps,
    );

    recordFailedExportPdf(result);
    delivered.push({ ...voucher, result });
  }

  return delivered;
}

/**
 * Manda los emails de lo que se acaba de emitir. Nunca lanza: lo que falle queda en `email.error` de cada uno. Va después
 * de cerrar su fila en la cola, así que un corte en el medio puede dejar uno sin mandar, pero nunca mandarlo dos veces.
 */
export async function sendScheduledEmails(
  runs: readonly SentRun[],
  interruption: DeliveryInterruption,
): Promise<readonly SentRun[]> {
  const delivered: SentRun[] = [];

  for (const run of runs) {
    const { config } = run;
    const emails = run.reports.flatMap(toEmail);

    if (!config || emails.length === 0) {
      delivered.push(run);
      continue;
    }

    // La carpeta de los PDF y los comandos de los textos son los de ese CUIT.
    continueWithIssuer(run.issuer.cuit);

    const vouchers = await deliverVouchers(emails, config, interruptiblePdfSteps(interruption));
    const sent = new Map(emails.map(({ report }, index) => [report, vouchers[index]]));

    delivered.push({ ...run, reports: run.reports.map((report) => withVoucher(report, sent.get(report))) });
  }

  return delivered;
}
