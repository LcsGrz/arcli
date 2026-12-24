import type { Command } from 'commander';

import { configureSpanishHelp, createPdfGenerateHelp } from '../help';

import { addIssuedPdfOptions, type IssuedPdfOptions } from './issued-pdf.options';

/**
 * `arcli pdf generar <tipo> <numero>`: el PDF de un comprobante ya emitido, como el que salió (o habría salido) al
 * emitir. Lo busca como `consultar` y no emite nada. El PDF es lo único que se pide: si no sale, es el error del comando.
 */
export function registerPdfGenerateCommand(pdfCommand: Command): void {
  const generate = addIssuedPdfOptions(
    pdfCommand
      .command('generar')
      .description('generar el PDF de un comprobante ya emitido, sin emitir nada')
      .addHelpText('after', createPdfGenerateHelp()),
  );

  configureSpanishHelp(generate);

  generate.action(async (shortcut: string, number: string, options: IssuedPdfOptions, self: Command) =>
    (await import('./pdf-generate.action')).generatePdf(shortcut, number, options, self),
  );
}
