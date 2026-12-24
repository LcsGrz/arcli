import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createPdfGenerateHelp } from '../help';
import { addPointOfSaleOptions } from '../voucher-query-options';

import type { PdfGenerateOptions } from './pdf-generate.action';

/**
 * `arcli pdf generar <tipo> <numero>`: el PDF de un comprobante ya emitido, como el que salió (o habría salido) al
 * emitir. Lo busca como `consultar` y no emite nada. El PDF es lo único que se pide: si no sale, es el error del comando.
 */
export function registerPdfGenerateCommand(pdfCommand: Command): void {
  const generate = addPointOfSaleOptions(
    pdfCommand
      .command('generar')
      .argument('<tipo>', 'atajo del comprobante, por ejemplo fb, nca o fe')
      .argument('<numero>', 'número del comprobante')
      .description('generar el PDF de un comprobante ya emitido, sin emitir nada'),
  )
    .option('--descripcion <texto>', 'detalle del comprobante en el PDF; por defecto el guardado o "Según detalle"')
    .option(
      '--condicion-venta <tipo>',
      'condición de venta en el PDF, salvo en la E; por defecto la guardada o la de la config (alias: --cv)',
    )
    .option('--cv <tipo>', 'alias de --condicion-venta')
    .option('--receptor-nombre <texto>', 'nombre o razón social del receptor en el PDF; por defecto el guardado')
    .option('--receptor-domicilio <texto>', 'domicilio del receptor en el PDF; por defecto el guardado')
    .addHelpText('after', createPdfGenerateHelp());

  registerQueryOptions(generate);
  configureSpanishHelp(generate);

  generate.action(async (shortcut: string, number: string, options: PdfGenerateOptions, self: Command) =>
    (await import('./pdf-generate.action')).generatePdf(shortcut, number, options, self),
  );
}
