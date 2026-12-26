import { join, resolve } from 'node:path';

import type { AppError } from '../lib/errors/app-error';
import { countLatin1Lines } from '../lib/text/fixed-width';
import { resolveCuit } from '../modules/config/arca-profile';
import { buildVatBook, type VatBookIncompleteDetails } from '../modules/vat-book/vat-book';
import type { VatBookPeriod } from '../modules/vat-book/vat-book.period';
import {
  VAT_BOOK_FILE_NAMES,
  vatBookFolderName,
  vatBookIncompleteError,
  type VatBookOutput,
} from '../modules/vat-book/vat-book.presenter';
import { writeOwnerOnlyFiles } from '../services/files/write-owner-only-files';

import type { CliLocalRuntime } from './arca-runtime';
import { openLocalClients } from './local-clients';
import { openLocalVoucherRecords } from './local-records';

/*
 * El Libro IVA de un mes, de punta a punta, para `arcli libro-iva` y para Consultas > Libro IVA del asistente, en dos
 * pasos: `prepareVatBook` lee lo guardado y arma los archivos sin escribir nada (si falta algo, tira
 * `VAT_BOOK_INCOMPLETE`), y `writeVatBook` los escribe. Si el libro ya está en la carpeta y no se pidió reemplazarlo,
 * `writeVatBook` lo dice (`exists`) y quien llama decide: el comando corta, el asistente pregunta y vuelve a escribir.
 */

export interface VatBookRunInput {
  /** Donde crear la carpeta del libro, como se escribió; sin indicar, la actual (y el comando sugerido va sin ella). */
  readonly carpeta?: string;
  /** La base de comprobantes está tomada por otro ARCLI y se va a reintentar: el asistente lo avisa en su spinner. */
  readonly onWaiting?: () => void;
  readonly period: VatBookPeriod;
  /** Solo para el comando sugerido de un libro incompleto: lo conserva con `--reemplazar`. */
  readonly reemplazar: boolean;
  readonly runtime: Pick<CliLocalRuntime, 'config' | 'environment' | 'outputJson'>;
}

/** El libro armado y dónde va, todavía sin escribir. */
export interface PreparedVatBook {
  readonly cuit: number;
  readonly entorno: VatBookOutput['entorno'];
  readonly files?: { readonly alicuotas: Buffer; readonly cbte: Buffer };
  readonly folder: string;
  readonly periodo: string;
  readonly summary: VatBookOutput['summary'];
}

export type VatBookWriteResult =
  | { readonly folder: string; readonly kind: 'exists'; readonly periodo: string }
  | { readonly kind: 'written'; readonly output: VatBookOutput };

/** El libro armado, o lo que le falta con el error que lo cuenta. */
export type VatBookPreparation =
  | { readonly book: PreparedVatBook; readonly kind: 'ready' }
  | { readonly details: VatBookIncompleteDetails; readonly error: AppError; readonly kind: 'incomplete' };

/** Como `checkVatBook`; si falta algo, tira `VAT_BOOK_INCOMPLETE`. */
export async function prepareVatBook(input: VatBookRunInput): Promise<PreparedVatBook> {
  const result = await checkVatBook(input);

  if (result.kind === 'incomplete') {
    throw result.error;
  }

  return result.book;
}

/** Lee lo guardado y arma los archivos sin escribir nada. */
export async function checkVatBook({
  carpeta,
  onWaiting,
  period,
  reemplazar,
  runtime,
}: VatBookRunInput): Promise<VatBookPreparation> {
  const cuit = resolveCuit(runtime.config);
  const clients = openLocalClients(runtime.config, { quiet: runtime.outputJson });
  // Los comandos sugeridos llevan el entorno solo si no es el de la config: así van a la misma base que el libro.
  const commandEnvironment = runtime.environment === runtime.config.entornoPorDefecto ? undefined : runtime.environment;
  const result = await buildVatBook({
    ...(commandEnvironment === undefined ? {} : { commandEnvironment }),
    environment: runtime.environment,
    facturaA: runtime.config.emisor.facturaA,
    findClient: (document) => clients.store.findByDocument(document),
    issuerIvaCondition: runtime.config.emisor.condicionIva,
    period,
    store: openLocalVoucherRecords({ ...runtime, cuit }, onWaiting === undefined ? {} : { onWaiting }),
  });

  if (result.kind === 'incomplete') {
    const error = vatBookIncompleteError(
      result.details,
      {
        ...(carpeta === undefined ? {} : { carpeta: resolve(carpeta) }),
        ...(reemplazar ? { reemplazar: true } : {}),
        ...(commandEnvironment === undefined ? {} : { commandEnvironment }),
        entorno: runtime.environment,
        platform: process.platform,
      },
      result.porImportar,
    );

    return { details: result.details, error, kind: 'incomplete' };
  }

  return {
    book: {
      cuit,
      entorno: runtime.environment,
      ...(result.kind === 'book' ? { files: result.files } : {}),
      folder: join(resolve(carpeta ?? process.cwd()), vatBookFolderName(cuit, period.periodo, runtime.environment)),
      periodo: period.periodo,
      summary: result.summary,
    },
    kind: 'ready',
  };
}

/** Escribe el libro armado (un mes sin movimiento no escribe nada); sin `replace`, uno que ya está no se toca. */
export function writeVatBook(prepared: PreparedVatBook, replace: boolean): VatBookWriteResult {
  const { cuit, entorno, files, folder, periodo, summary } = prepared;
  const written = files ? writeBook(folder, files, replace) : { archivos: [], restos: [] };

  if (written === 'exists') {
    return { folder, kind: 'exists', periodo };
  }

  return {
    kind: 'written',
    output: {
      archivos: written.archivos,
      carpeta: folder,
      ...(written.restos.length > 0 ? { restos: written.restos } : {}),
      cuit,
      entorno,
      summary,
    },
  };
}

/** Los dos archivos, solo para el dueño. Sin reemplazar, uno que ya está no se toca. */
function writeBook(
  folder: string,
  files: { readonly alicuotas: Buffer; readonly cbte: Buffer },
  replace: boolean,
): 'exists' | { readonly archivos: VatBookOutput['archivos']; readonly restos: readonly string[] } {
  const entries = [
    { data: files.cbte, name: VAT_BOOK_FILE_NAMES.cbte },
    { data: files.alicuotas, name: VAT_BOOK_FILE_NAMES.alicuotas },
  ];
  const written = writeOwnerOnlyFiles(folder, entries, { replace });

  if (written.kind === 'exists') {
    return 'exists';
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
