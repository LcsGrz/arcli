import { join, resolve } from 'node:path';

import { countLatin1Lines } from '../lib/text/fixed-width';
import { resolveCuit } from '../modules/config/arca-profile';
import { buildVatBook } from '../modules/vat-book/vat-book';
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
 * El Libro IVA de un mes, de punta a punta, para `arcli libro-iva` y para Consultas > Libro IVA del asistente: lee lo
 * guardado, arma los dos archivos y los escribe. Si falta algo tira `VAT_BOOK_INCOMPLETE` sin escribir; si el libro ya
 * está en la carpeta y no se pidió reemplazarlo, lo dice (`exists`) y quien llama decide: el comando corta, el asistente
 * pregunta.
 */

export interface VatBookRunInput {
  /** Donde crear la carpeta del libro, como se escribió; sin indicar, la actual (y el comando sugerido va sin ella). */
  readonly carpeta?: string;
  readonly period: VatBookPeriod;
  readonly reemplazar: boolean;
  readonly runtime: Pick<CliLocalRuntime, 'config' | 'environment' | 'outputJson'>;
}

export type VatBookRunResult =
  | { readonly folder: string; readonly kind: 'exists'; readonly periodo: string }
  | { readonly kind: 'written'; readonly output: VatBookOutput };

export async function runVatBook({ carpeta, period, reemplazar, runtime }: VatBookRunInput): Promise<VatBookRunResult> {
  const cuit = resolveCuit(runtime.config);
  const clients = openLocalClients(runtime.config, { quiet: runtime.outputJson });
  // Los comandos sugeridos llevan el entorno solo si no es el de la config: así van a la misma base que el libro.
  const commandEnvironment = runtime.environment === runtime.config.entornoPorDefecto ? undefined : runtime.environment;
  const result = await buildVatBook({
    ...(commandEnvironment === undefined ? {} : { commandEnvironment }),
    findClient: (document) => clients.store.findByDocument(document),
    issuerIvaCondition: runtime.config.emisor.condicionIva,
    period,
    store: openLocalVoucherRecords({ ...runtime, cuit }),
  });

  if (result.kind === 'incomplete') {
    throw vatBookIncompleteError(result.details, {
      ...(carpeta === undefined ? {} : { carpeta: resolve(carpeta) }),
      ...(reemplazar ? { reemplazar: true } : {}),
      ...(commandEnvironment === undefined ? {} : { commandEnvironment }),
      platform: process.platform,
    });
  }

  const folder = join(resolve(carpeta ?? process.cwd()), vatBookFolderName(cuit, period.periodo, runtime.environment));
  const written = result.kind === 'book' ? writeBook(folder, result.files, reemplazar) : { archivos: [], restos: [] };

  if (written === 'exists') {
    return { folder, kind: 'exists', periodo: period.periodo };
  }

  return {
    kind: 'written',
    output: {
      archivos: written.archivos,
      carpeta: folder,
      ...(written.restos.length > 0 ? { restos: written.restos } : {}),
      cuit,
      entorno: runtime.environment,
      summary: result.summary,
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
