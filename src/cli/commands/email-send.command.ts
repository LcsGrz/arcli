import type { Command } from 'commander';

import { configureSpanishHelp, createEmailSendHelp } from '../help';

import { collectEmails, EMAIL_SUBJECT_FLAG_DESCRIPTION } from './email-flags';
import type { EmailSendOptions } from './email-send.action';
import { addIssuedPdfOptions } from './issued-pdf.options';

/**
 * `arcli email enviar <tipo> <numero> --email <emails>`: manda un comprobante ya emitido con su PDF, recién hecho como en
 * `pdf generar`. No emite nada. El email es lo único que se pide: si no sale, es el error del comando. Con `--borrador`, o
 * en una terminal sin el email configurado, no lo manda: abre el borrador.
 */
export function registerEmailSendCommand(emailCommand: Command): void {
  const send = addIssuedPdfOptions(
    emailCommand
      .command('enviar')
      .description('mandar por email un comprobante ya emitido, con su PDF, sin emitir nada')
      // Sin él, el error lo da `resolveVoucherEmail`, que dice cómo se escribe.
      .option(
        '--email <emails>',
        'a quién mandarlo (obligatorio); varias direcciones, separadas por coma',
        collectEmails,
      )
      .option('--asunto <texto>', EMAIL_SUBJECT_FLAG_DESCRIPTION)
      .option('--borrador', 'abrirlo en tu programa de correo para revisarlo y enviarlo vos')
      .addHelpText('after', createEmailSendHelp()),
  );

  configureSpanishHelp(send);

  send.action(async (shortcut: string, number: string, options: EmailSendOptions, self: Command) =>
    (await import('./email-send.action')).sendIssuedVoucher(shortcut, number, options, self),
  );
}
