import { commandPanel, errorPanel, noticePanel } from '../../ui/components';
import { formatPdfOutcomeAsText } from '../pdf/pdf.presenter';
import type { PdfOutcome } from '../pdf/pdf.types';

import type { EmailOutcome } from './email.types';

/** Lo que se entregó de un comprobante emitido. */
interface DeliveredResult {
  readonly email?: EmailOutcome;
  readonly pdf?: PdfOutcome;
}

const RETRY_LABEL = 'Para mandarlo después:';

/** La clave `email` del `--json` de un comprobante, de cualquier familia: solo si se pidió mandarlo. */
export function serializeEmailOutcome(email: EmailOutcome | undefined): Record<string, unknown> {
  if (!email) {
    return {};
  }

  const { error, sent, to } = email;

  return {
    email: {
      enviado: sent,
      para: to,
      ...(error
        ? {
            error: {
              codigo: error.code,
              mensaje: error.message,
              sugerencia:
                [error.suggestion, error.command && `${RETRY_LABEL} \`${error.command}\`.`]
                  .filter(Boolean)
                  .join('\n') || null,
            },
          }
        : {}),
    },
  };
}

/** Sin mandar y sin error (la vista previa, un rechazado) no hay nada para contar. */
function formatEmailOutcome({ error, sent, to }: EmailOutcome): string[] {
  if (error) {
    const title =
      sent === null ? 'El email puede haber salido' : sent ? 'Email enviado, pero no a todos' : 'Email no enviado';

    return [
      errorPanel(title, error.message, [], error.suggestion),
      ...(error.command ? [commandPanel(RETRY_LABEL, error.command)] : []),
    ];
  }

  return sent ? [noticePanel(`Enviado a ${to.join(', ')}`, 'success')] : [];
}

/** Los recuadros que siguen al comprobante emitido: su PDF y su email. */
export function deliveryPanels({ email, pdf }: DeliveredResult): string[] {
  return [...(pdf ? [formatPdfOutcomeAsText(pdf)] : []), ...(email ? formatEmailOutcome(email) : [])];
}

/** A quién se va a mandar, para la vista previa. */
export function emailPreviewRow({
  dryRun,
  email,
}: {
  readonly dryRun: boolean;
  readonly email?: EmailOutcome;
}): Array<readonly [string, string]> {
  return dryRun && email ? [['Email para', email.to.join(', ')]] : [];
}
