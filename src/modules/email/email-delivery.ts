import { basename } from 'node:path';

import type { ArcliConfig, ArcliEnvironment } from '../config/config.schemas';
import type { PdfOutcome } from '../pdf/pdf.types';
import { canHavePdf } from '../pdf/pdf-decision';
import { type PdfVoucher, pdfVoucherData } from '../pdf/pdf-generation';

import { EmailError, failsForEveryEmail } from './email.errors';
import type { EmailAccount, EmailOutcome, EmailSender } from './email.types';
import { buildEmailContent, type EmailContent } from './email-content';

type EmailOutcomeError = NonNullable<EmailOutcome['error']>;

/** Lo que el envío toma de afuera. */
export interface EmailDeliveryPorts {
  /** Lee la contraseña: se llama una vez, con el primero que se manda. */
  readonly loadAccount: () => EmailAccount;
  readonly readBytes: (path: string) => Uint8Array;
  readonly sender: EmailSender;
}

/** Lo que hace falta del resultado de un comprobante, de cualquier familia. */
export interface EmailableResult {
  readonly dryRun: boolean;
  readonly email?: EmailOutcome;
  readonly environment: ArcliEnvironment;
  readonly pdf?: PdfOutcome;
  readonly response: { readonly cae?: string | null; readonly status: string };
}

/** Qué hacer con el email que no salió: cierra la `sugerencia` de su error. */
export type EmailFailureAdvice = (failed: {
  /** Sin esto, tampoco hay PDF. */
  readonly pdfPath?: string;
  /** A quiénes no les llegó, o no se sabe. */
  readonly to: readonly string[];
}) => { readonly command?: string; readonly text: string };

export interface EmailableVoucher<R extends EmailableResult> {
  readonly advice: EmailFailureAdvice;
  readonly result: R;
  readonly subject?: string;
  /** Solo se arma para el que se manda. */
  readonly voucher: () => PdfVoucher;
}

export interface EmailDeliveryOptions<R extends EmailableResult> {
  readonly config: Pick<ArcliConfig, 'cuit' | 'email' | 'emisor'>;
  readonly ports: EmailDeliveryPorts;
  /** Al abortarse, los que faltan no salen. */
  readonly signal?: AbortSignal;
  readonly vouchers: ReadonlyArray<EmailableVoucher<R>>;
}

/** El asunto y el cuerpo de ese comprobante, con los propios de la config, para mandarlo o abrirlo en un borrador. */
export function voucherEmailContent<R extends EmailableResult>(
  { result, subject, voucher }: EmailableVoucher<R>,
  config: EmailDeliveryOptions<R>['config'],
): EmailContent {
  return buildEmailContent(pdfVoucherData(voucher(), config), result.environment, {
    body: config.email?.cuerpo,
    subject: subject ?? config.email?.asunto,
  });
}

const joined = (...parts: ReadonlyArray<string | undefined>): string => parts.filter(Boolean).join('\n');

function notSentBecauseOfPdf({ code, message, suggestion }: EmailOutcomeError): EmailOutcomeError {
  return {
    code,
    message: `El email no salió, porque no se generó el PDF: ${message}`,
    suggestion,
  };
}

const INTERRUPTED: EmailOutcomeError = {
  code: 'EMAIL_SEND_ERROR',
  message: 'Se cortó antes de mandar el email: no salió.',
};

/** El error de un envío. Uno que no es de ARCLI no se copia: no se controla qué dice. */
function toEmailFailure(error: unknown): EmailOutcomeError {
  const known =
    error instanceof EmailError
      ? error
      : new EmailError('EMAIL_SEND_ERROR', 'No se pudo preparar el email: no salió.', {
          suggestion: 'Probá con `arcli email probar`.',
        });

  return { code: known.code, message: known.message, suggestion: known.suggestion };
}

const notTried = (error: EmailOutcomeError): EmailOutcomeError => ({
  ...error,
  message: `${error.message} Este email no se intentó mandar: iba a pasar lo mismo.`,
});

/** Con el email ya mandado, las direcciones que el servidor no aceptó (si son todas, salió solo a la copia propia). */
function describeRejected(rejected: readonly string[], sent: boolean): EmailOutcomeError {
  return {
    code: 'EMAIL_SEND_ERROR',
    message: `El servidor no aceptó ${rejected.join(', ')}: ${
      sent ? 'ahí no salió. A las demás direcciones, sí.' : 'el email no le llegó a nadie más que a tu copia.'
    }`,
    suggestion: 'Revisá que estén bien escritas.',
  };
}

/**
 * Manda por email los comprobantes emitidos que lo pidieron, con el PDF recién hecho: uno por comprobante, en orden y
 * una sola vez. Nunca lanza: un email que falla es su `email.error` y no cambia la emisión. Los demás se mandan igual,
 * salvo que la falla sea de la cuenta o del servidor: insistir puede bloquear la cuenta y demora el resultado.
 */
export async function sendVoucherEmails<R extends EmailableResult>({
  config,
  ports,
  signal,
  vouchers,
}: EmailDeliveryOptions<R>): Promise<R[]> {
  // Una sola lectura para todos, también si falla.
  let loading: Promise<EmailAccount> | undefined;
  const loadAccount = (): Promise<EmailAccount> => (loading ??= (async () => ports.loadAccount())());
  let stoppedBy: EmailOutcomeError | undefined;

  const failed = (
    { advice }: EmailableVoucher<R>,
    email: EmailOutcome,
    error: EmailOutcomeError,
    { pdfPath, sent = false, to = email.to }: Partial<EmailOutcome> & { readonly pdfPath?: string } = {},
  ): EmailOutcome => {
    const { command, text } = advice({ pdfPath, to });

    return { ...email, error: { ...error, command, suggestion: joined(error.suggestion, text) }, sent };
  };

  const send = async (item: EmailableVoucher<R>, requested: EmailOutcome, pdfPath: string): Promise<EmailOutcome> => {
    try {
      const account = await loadAccount();
      const content = voucherEmailContent(item, config);
      const copies =
        config.email?.copia && !requested.to.some((to) => to.toLowerCase() === account.sender.toLowerCase());
      const { rejected } = await ports.sender.send(
        account,
        {
          ...content,
          attachment: { content: ports.readBytes(pdfPath), name: basename(pdfPath) },
          bcc: copies ? account.sender : undefined,
          to: requested.to,
        },
        signal,
      );
      const refused = new Set(rejected.map((address) => address.toLowerCase()));
      const missed = requested.to.filter((address) => refused.has(address.toLowerCase()));
      const sent = missed.length < requested.to.length;

      return refused.size === 0
        ? { ...requested, sent }
        : failed(item, requested, describeRejected(rejected, sent), { pdfPath, sent, to: missed });
    } catch (error) {
      if (signal?.aborted && !(error instanceof EmailError)) {
        return failed(item, requested, INTERRUPTED, { pdfPath });
      }

      const failure = toEmailFailure(error);

      if (error instanceof EmailError && error.failure && failsForEveryEmail(error.failure)) {
        stoppedBy = failure;
      }

      return failed(item, requested, failure, { pdfPath, sent: failure.code === 'EMAIL_UNCERTAIN' ? null : false });
    }
  };

  const deliver = async (item: EmailableVoucher<R>): Promise<EmailOutcome | undefined> => {
    const { email, pdf } = item.result;

    if (!email || !pdf || !canHavePdf(item.result)) {
      return email;
    }

    if ('error' in pdf) {
      return failed(item, email, notSentBecauseOfPdf(pdf.error));
    }

    if (signal?.aborted) {
      return failed(item, email, INTERRUPTED, { pdfPath: pdf.path });
    }

    return stoppedBy ? failed(item, email, notTried(stoppedBy), { pdfPath: pdf.path }) : send(item, email, pdf.path);
  };

  const results: R[] = [];

  for (const item of vouchers) {
    const email = await deliver(item);

    results.push(email ? { ...item.result, email } : item.result);
  }

  return results;
}
