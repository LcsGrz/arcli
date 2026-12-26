import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createVatBookHelp } from '../help';
import { pathOption } from '../option-parsers';

import type { VatBookCommandOptions } from './vat-book.action';

/**
 * `arcli libro-iva`: los dos TXT del Libro IVA Digital de ventas de un mes, desde lo guardado en esta computadora. Sin
 * ARCA ni certificado: solo la config (CUIT y entorno), la base de comprobantes y clientes.db para los nombres.
 */
export function registerVatBookCommand(program: Command): void {
  const command = program
    .command('libro-iva')
    .description('generar los archivos del Libro IVA Digital de ventas de un mes, desde tus comprobantes guardados')
    .option('--periodo <mes>', 'el mes: MM/AAAA, AAAA-MM, AAAAMM o mes-pasado (por defecto, el mes anterior)')
    .option('--carpeta <ruta>', 'dónde crear la carpeta del libro (por defecto, la actual)', pathOption)
    .option('--reemplazar', 'volver a escribir el libro de ese mes si ya está en la carpeta')
    .addHelpText('after', createVatBookHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(async (options: VatBookCommandOptions, self: Command) =>
    (await import('./vat-book.action')).generateVatBook(options, self),
  );
}
