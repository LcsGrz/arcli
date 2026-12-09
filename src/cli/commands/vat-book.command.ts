import type { Command } from 'commander';
import { join, resolve } from 'node:path';

import { countLatin1Lines } from '../../lib/text/fixed-width';
import { resolveCuit } from '../../modules/config/arca-profile';
import { buildVatBook } from '../../modules/vat-book/vat-book';
import { parseVatBookPeriod } from '../../modules/vat-book/vat-book.period';
import {
  serializeVatBook,
  VAT_BOOK_FILE_NAMES,
  vatBookFolderName,
  vatBookIncompleteError,
  type VatBookOutput,
  vatBookReplaceError,
} from '../../modules/vat-book/vat-book.presenter';
import { writeOwnerOnlyFiles } from '../../services/files/write-owner-only-files';
import { writeQueryOutput } from '../arca-query';
import { loadLocalRuntime } from '../arca-runtime';
import { getGlobalOptions, registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createVatBookHelp } from '../help';
import { openLocalClients } from '../local-clients';
import { openLocalVoucherRecords } from '../local-records';
import { formatVatBookAsText } from '../vat-book-output';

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
    const cuit = resolveCuit(runtime.config);
    const clients = openLocalClients(runtime.config, { quiet: runtime.outputJson });
    // Los comandos sugeridos llevan el entorno solo si no es el de la config: así van a la misma base que el libro.
    const commandEnvironment =
      runtime.environment === runtime.config.entornoPorDefecto ? undefined : runtime.environment;
    const result = await buildVatBook({
      ...(commandEnvironment === undefined ? {} : { commandEnvironment }),
      findClient: (document) => clients.store.findByDocument(document),
      issuerIvaCondition: runtime.config.emisor.condicionIva,
      period,
      store: openLocalVoucherRecords({ ...runtime, cuit }),
    });

    if (result.kind === 'incomplete') {
      throw vatBookIncompleteError(result.details, {
        ...(options.carpeta === undefined ? {} : { carpeta: resolve(options.carpeta) }),
        ...(options.reemplazar === true ? { reemplazar: true } : {}),
        ...(commandEnvironment === undefined ? {} : { commandEnvironment }),
        platform: process.platform,
      });
    }

    const folder = join(
      resolve(options.carpeta ?? process.cwd()),
      vatBookFolderName(cuit, period.periodo, runtime.environment),
    );
    const written =
      result.kind === 'book'
        ? writeBook(folder, period.periodo, result.files, options.reemplazar === true)
        : { archivos: [], restos: [] };
    const output: VatBookOutput = {
      archivos: written.archivos,
      carpeta: folder,
      ...(written.restos.length > 0 ? { restos: written.restos } : {}),
      cuit,
      entorno: runtime.environment,
      summary: result.summary,
    };

    writeQueryOutput(runtime, { json: () => serializeVatBook(output), text: () => formatVatBookAsText(output) });
  });
}

/** Los dos archivos, solo para el dueño. Sin `--reemplazar`, uno que ya está no se toca. */
function writeBook(
  folder: string,
  periodo: string,
  files: { readonly alicuotas: Buffer; readonly cbte: Buffer },
  replace: boolean,
): { readonly archivos: VatBookOutput['archivos']; readonly restos: readonly string[] } {
  const entries = [
    { data: files.cbte, name: VAT_BOOK_FILE_NAMES.cbte },
    { data: files.alicuotas, name: VAT_BOOK_FILE_NAMES.alicuotas },
  ];
  const written = writeOwnerOnlyFiles(folder, entries, { replace });

  if (written.kind === 'exists') {
    throw vatBookReplaceError(folder, periodo);
  }

  return {
    archivos: entries.map(({ data, name }, index) => ({
      bytes: data.length,
      nombre: name,
      registros: countLatin1Lines(data),
      ruta: written.paths[index] ?? join(folder, name),
    })),
    restos: written.leftovers,
  };
}
