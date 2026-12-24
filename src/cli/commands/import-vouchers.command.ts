import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createImportVouchersHelp } from '../help';

/**
 * `arcli comprobantes importar`: guarda en esta computadora los comprobantes del CSV de emitidos o de recibidos de "Mis
 * Comprobantes", cada uno en su base.
 * Lee el archivo, mira lo guardado sin escribir, comprueba de quién es y, si se confirma, guarda todos o ninguno.
 */
export function registerImportVouchersCommand(parent: Command): void {
  const command = registerQueryOptions(
    parent
      .command('importar')
      .argument('<archivo>', 'el CSV de emitidos o de recibidos que se baja de Mis Comprobantes, en ARCA')
      .description('guardar en esta computadora los comprobantes emitidos o recibidos que bajás de ARCA')
      .option('--confirmar', 'importar sin preguntar (sin terminal o con --json, hace falta)'),
  )
    .addHelpText('after', createImportVouchersHelp())
    .action(async (file: string, options: { readonly confirmar?: boolean }, self: Command) =>
      (await import('./import-vouchers.action')).importVouchers(file, options.confirmar === true, self),
    );

  configureSpanishHelp(command);
}
