import type { Command } from 'commander';

import { parseVatBookPeriod } from '../../modules/vat-book/vat-book.period';
import { serializeVatBook, vatBookReplaceError } from '../../modules/vat-book/vat-book.presenter';
import { writeQueryOutput } from '../arca-query';
import { loadLocalRuntime } from '../arca-runtime';
import { getGlobalOptions } from '../global-options';
import { formatVatBookAsText } from '../vat-book-output';
import { prepareVatBook, writeVatBook } from '../vat-book-run';

export interface VatBookCommandOptions {
  readonly carpeta?: string;
  readonly periodo?: string;
  readonly reemplazar?: boolean;
}

export async function generateVatBook(options: VatBookCommandOptions, self: Command): Promise<void> {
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
}
