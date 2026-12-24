import { errorText } from '../../lib/files/file-error';
import { upperFirst } from '../../lib/text/title-case';
import type { ArcliConfig } from '../config/config.schemas';

import { EmailError } from './email.errors';
import { type EmailableResult, type EmailableVoucher, voucherEmailContent } from './email-delivery';

/** Lo que lleva un borrador. Todo es texto: ningún dato es parte de un comando ni de un programa. */
export interface EmailDraft {
  readonly attachmentPath: string;
  readonly subject: string;
  readonly text: string;
  readonly to: readonly string[];
}

interface DraftResult {
  /** Sin esto, el PDF lo adjunta la persona. */
  readonly attached: boolean;
  /** El texto no entraba en el enlace con que se abre el borrador. */
  readonly textLeftOut?: boolean;
}

/**
 * Quien abre un borrador en el programa de correo de la persona, sin mandarlo. Lo implementa `src/services/email`; con la
 * señal abortada no abre nada.
 */
export interface EmailDrafter {
  open(draft: EmailDraft, signal?: AbortSignal): Promise<DraftResult>;
}

export interface OpenedDraft extends DraftResult {
  readonly pdfPath: string;
  readonly to: readonly string[];
}

/** El borrador del email de un comprobante, con su PDF ya hecho. Si no se puede abrir, un `EmailError` dice dónde está. */
export async function openVoucherDraft<R extends EmailableResult>({
  config,
  drafter,
  item,
  signal,
}: {
  readonly config: Pick<ArcliConfig, 'cuit' | 'email' | 'emisor'>;
  readonly drafter: EmailDrafter;
  readonly item: EmailableVoucher<R>;
  readonly signal?: AbortSignal;
}): Promise<OpenedDraft> {
  const { email, pdf } = item.result;

  if (!email || !pdf || !('path' in pdf)) {
    throw new Error('El borrador necesita a quién mandarlo y el PDF.');
  }

  const { subject, text } = voucherEmailContent(item, config);
  // Ya cortado, no se abre nada. Cortado después, puede haber quedado abierto: afirmarlo lleva a mandarlo dos veces.
  const abortedBefore = signal?.aborted;

  try {
    const result = await drafter.open({ attachmentPath: pdf.path, subject, text, to: email.to }, signal);

    return { ...result, pdfPath: pdf.path, to: email.to };
  } catch (error) {
    const writeIt = `escribí el email desde tu correo y adjuntá el PDF, que está en ${pdf.path}`;

    if (!abortedBefore && signal?.aborted) {
      throw new EmailError(
        'EMAIL_SEND_ERROR',
        'Se cortó mientras se abría el borrador: fijate si quedó abierto en tu correo.',
        { suggestion: `Si no quedó abierto, ${writeIt}` },
      );
    }

    throw new EmailError(
      'EMAIL_SEND_ERROR',
      abortedBefore ? 'Se cortó antes de abrir el borrador.' : `No se pudo abrir el borrador: ${errorText(error)}`,
      { suggestion: upperFirst(writeIt) },
    );
  }
}
