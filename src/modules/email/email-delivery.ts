import { basename } from 'node:path';

import type { ArcliConfig, ArcliEnvironment } from '../config/config.schemas';
import type { PdfOutcome } from '../pdf/pdf.types';
import { canHavePdf } from '../pdf/pdf-decision';
import { type PdfVoucher, pdfVoucherData } from '../pdf/pdf-generation';

import { EmailError, failsForEveryEmail } from './email.errors';
import type { EmailAccount, EmailOutcome, EmailSender } from './email.types';
import { buildEmailContent } from './email-content';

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

export interface EmailableVoucher<R extends EmailableResult> {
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

const ALREADY_ISSUED = 'El comprobante ya está emitido: no lo emitas de nuevo.';
const PDF_SAVED = 'El PDF quedó guardado: podés mandarlo vos desde tu correo.';

const joined = (...parts: ReadonlyArray<string | undefined>): string => parts.filter(Boolean).join('\n');

function notSentBecauseOfPdf({ code, message, suggestion }: EmailOutcomeError): EmailOutcomeError {
  return {
    code,
    message: `El email no salió, porque no se generó el PDF: ${message}`,
    suggestion: joined(ALREADY_ISSUED, suggestion),
  };
}

const interrupted = (): EmailOutcomeError => ({
  code: 'EMAIL_SEND_ERROR',
  message: 'Se cortó antes de mandar el email: no salió.',
  suggestion: joined(ALREADY_ISSUED, PDF_SAVED),
});

/** El error de un envío. Uno que no es de ARCLI no se copia: no se controla qué dice. */
function toEmailFailure(error: unknown): EmailOutcomeError {
  const known =
    error instanceof EmailError
      ? error
      : new EmailError('EMAIL_SEND_ERROR', 'No se pudo preparar el email: no salió.', {
          suggestion: 'Probá con `arcli email probar`.',
        });

  return {
    code: known.code,
    message: known.message,
    suggestion: joined(known.suggestion, ALREADY_ISSUED, PDF_SAVED),
  };
}

const notTried = (error: EmailOutcomeError): EmailOutcomeError => ({
  ...error,
  message: `${error.message} Este email no se intentó mandar: iba a pasar lo mismo.`,
});

/** Las que el servidor no aceptó, con el email ya mandado a las demás (si `sent` es `false`, solo a la copia propia). */
function describeRejected(outcome: EmailOutcome, rejected: readonly string[]): EmailOutcome {
  const refused = new Set(rejected.map((address) => address.toLowerCase()));
  const sent = outcome.to.some((address) => !refused.has(address.toLowerCase()));

  return refused.size === 0
    ? { ...outcome, sent }
    : {
        ...outcome,
        error: {
          code: 'EMAIL_SEND_ERROR',
          message: `El servidor no aceptó ${rejected.join(', ')}: ${
            sent ? 'ahí no salió. A las demás direcciones, sí.' : 'el email no le llegó a nadie más que a tu copia.'
          }`,
          suggestion: joined('Revisá que estén bien escritas.', ALREADY_ISSUED, PDF_SAVED),
        },
        sent,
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
  let account: Promise<EmailAccount> | undefined;
  const loadAccount = (): Promise<EmailAccount> => (account ??= (async () => ports.loadAccount())());
  let stoppedBy: EmailOutcomeError | undefined;

  const send = async (
    { result, subject, voucher }: EmailableVoucher<R>,
    requested: EmailOutcome,
    path: string,
  ): Promise<EmailOutcome> => {
    try {
      const account = await loadAccount();
      const content = buildEmailContent(pdfVoucherData(voucher(), config), result.environment, {
        body: config.email?.cuerpo,
        subject: subject ?? config.email?.asunto,
      });
      const copies =
        config.email?.copia && !requested.to.some((to) => to.toLowerCase() === account.sender.toLowerCase());
      const { rejected } = await ports.sender.send(
        account,
        {
          ...content,
          attachment: { content: ports.readBytes(path), name: basename(path) },
          cc: copies ? account.sender : undefined,
          to: requested.to,
        },
        signal,
      );

      return describeRejected(requested, rejected);
    } catch (error) {
      if (signal?.aborted && !(error instanceof EmailError)) {
        return { ...requested, error: interrupted() };
      }

      const failure = toEmailFailure(error);

      if (error instanceof EmailError && error.failure && failsForEveryEmail(error.failure)) {
        stoppedBy = failure;
      }

      return { ...requested, error: failure, sent: failure.code === 'EMAIL_UNCERTAIN' ? null : false };
    }
  };

  const results: R[] = [];

  for (const item of vouchers) {
    const { email, pdf } = item.result;

    if (!email || !pdf || !canHavePdf(item.result)) {
      results.push(item.result);
    } else if ('error' in pdf) {
      results.push({ ...item.result, email: { ...email, error: notSentBecauseOfPdf(pdf.error) } });
    } else if (signal?.aborted) {
      results.push({ ...item.result, email: { ...email, error: interrupted() } });
    } else if (stoppedBy) {
      results.push({ ...item.result, email: { ...email, error: notTried(stoppedBy) } });
    } else {
      results.push({ ...item.result, email: await send(item, email, pdf.path) });
    }
  }

  return results;
}
