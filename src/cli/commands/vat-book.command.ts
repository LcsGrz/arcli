import type { Command } from 'commander';

import { parseVatBookPeriod } from '../../modules/vat-book/vat-book.period';
import { serializeVatBook, vatBookReplaceError } from '../../modules/vat-book/vat-book.presenter';
import { writeQueryOutput } from '../arca-query';
import { loadLocalRuntime } from '../arca-runtime';
import { getGlobalOptions, registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createVatBookHelp } from '../help';
import { formatVatBookAsText } from '../vat-book-output';
import { prepareVatBook, writeVatBook } from '../vat-book-run';

interface VatBookCommandOptions {
  readonly carpeta?: string;
  readonly periodo?: string;
  readonly reemplazar?: boolean;
}

/**
 * `arcli libro-iva`: los dos TXT del Libro IVA Digital de ventas de un mes, desde lo guardado en esta computadora. Sin
 * ARCA ni certificado: solo la config (CUIT y entorno), la base de comprobantes y clientes.db para los nombres.
 */
export function registerVatBookCommand(program: Command): void {
  const command = program
    .command('libro-iva')
    .description('generar los archivos del Libro IVA Digital de ventas de un mes, desde tus comprobantes guardados')
    .option('--periodo <mes>', 'el mes: MM/AAAA, AAAA-MM o AAAAMM (por defecto, el mes anterior)')
    .option('--carpeta <ruta>', 'dónde crear la carpeta del libro (por defecto, la actual)')
    .option('--reemplazar', 'volver a escribir el libro de ese mes si ya está en la carpeta')
    .addHelpText('after', createVatBookHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(async (options: VatBookCommandOptions, self: Command) => {
    // Antes de abrir nada: un mes mal escrito o que no terminó no toca la base.
    const period = parseVatBookPeriod(options.periodo, new Date());
    const runtime = loadLocalRuntime(getGlobalOptions(self));
    const replace = options.reemplazar === true;
    const prepared = await prepareVatBook({
      ...(options.carpeta === undefined ? {} : { carpeta: options.carpeta }),
      period,
      reemplazar: replace,
      runtime,
    });
    const result = writeVatBook(prepared, replace);

    if (result.kind === 'exists') {
      throw vatBookReplaceError(result.folder, result.periodo);
    }

    writeQueryOutput(runtime, {
      json: () => serializeVatBook(result.output),
      text: () => formatVatBookAsText(result.output),
    });
  });
}
