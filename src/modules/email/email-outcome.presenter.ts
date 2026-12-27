import { commandPanel, errorPanel, noticePanel } from '../../ui/components';
import { formatPdfOutcomeAsText } from '../pdf/pdf.presenter';
import type { PdfOutcome } from '../pdf/pdf.types';

import type { EmailOutcome } from './email.types';
import type { OpenedDraft } from './email-draft';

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

const failureTitle = (sent: EmailOutcome['sent']): string =>
  sent === null ? 'El email puede haber salido' : sent ? 'Email enviado, pero no a todos' : 'Email no enviado';

/** Por qué no salió, en un renglón; nada, si salió a todos. */
export const emailFailureText = ({ error, sent }: EmailOutcome): string | undefined =>
  error && `${failureTitle(sent)}. ${error.message}`;

/** Lo mismo que `formatEmailOutcome` en renglones, para adentro de un recuadro con varios comprobantes. */
export function emailOutcomeLines(email: EmailOutcome): string[] {
  const { error, sent, to } = email;

  if (error) {
    return [
      emailFailureText(email) ?? '',
      ...(error.suggestion?.split('\n') ?? []),
      ...(error.command ? [`${RETRY_LABEL} \`${error.command}\``] : []),
    ];
  }

  return sent ? [`Email enviado a ${to.join(', ')}`] : [];
}

/** Sin mandar y sin error (la vista previa, un rechazado) no hay nada para contar. */
function formatEmailOutcome({ error, sent, to }: EmailOutcome): string[] {
  if (error) {
    return [
      errorPanel(failureTitle(sent), error.message, [], error.suggestion),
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

/** Lo que dice cualquier borrador abierto, con uno o con varios archivos. */
export const draftOpenedText = (to: readonly string[], attached: boolean): string =>
  `ARCLI abrió el borrador en ${attached ? 'Mail' : 'tu programa de correo'} para ${to.join(', ')}`;
export const CHECK_AND_SEND = 'Falta enviarlo: revisalo y apretá enviar.';

/** Con qué cierra: si el texto no entró y qué hacer si no se abrió nada. */
export const draftClosing = (textLeftOut = false): string[] => [
  ...(textLeftOut ? ['El texto era muy largo para abrirlo así: escribilo en el borrador.'] : []),
  'Si no se abrió nada, escribí el email desde tu correo.',
];

/**
 * El borrador, que todavía no salió: qué falta hacer. No se puede saber si la ventana apareció, así que los dos caminos
 * dicen dónde está el PDF y qué hacer si no se abrió.
 */
export function formatOpenedDraft({ attached, pdfPath, textLeftOut, to }: OpenedDraft): string {
  const opened = draftOpenedText(to, attached);

  return noticePanel(
    [
      ...(attached
        ? [`${opened}, con el PDF adjunto. ${CHECK_AND_SEND}`, `El PDF está en ${pdfPath}`]
        : [`${opened}. Falta adjuntar el PDF a mano y enviarlo.`, `Adjuntá este archivo: ${pdfPath}`]),
      ...draftClosing(textLeftOut),
    ].join('\n\n'),
    attached ? 'success' : 'warning',
  );
}
