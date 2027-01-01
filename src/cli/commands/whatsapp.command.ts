import type { Command } from 'commander';

import { configureSpanishHelp, createWhatsappHelp } from '../help';

import { addIssuedPdfOptions } from './issued-pdf.options';
import type { WhatsappOptions } from './whatsapp.action';

/**
 * `arcli whatsapp <tipo> <numero>`: abre el chat del cliente con el mensaje de un comprobante ya emitido y hace su PDF,
 * como `pdf generar`, y lo copia para pegarlo. No emite ni manda nada.
 */
export function registerWhatsappCommand(program: Command): void {
  const whatsapp = addIssuedPdfOptions(
    program
      .command('whatsapp')
      .description('abrir el chat de WhatsApp del cliente con un comprobante ya emitido, sin enviarlo')
      .option('--telefono <numero>', 'a qué número, solo esta vez; por defecto el de la ficha del cliente')
      .addHelpText('after', createWhatsappHelp()),
  );

  configureSpanishHelp(whatsapp);

  whatsapp.action(async (shortcut: string, number: string, options: WhatsappOptions, self: Command) =>
    (await import('./whatsapp.action')).openIssuedVoucherChat(shortcut, number, options, self),
  );
}
