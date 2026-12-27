import type { Command } from 'commander';
import { basename, dirname, resolve } from 'node:path';

import { AppError, InputValidationError } from '../lib/errors/app-error';
import { type ExportContent, type ExportFormat, exportFormatOf } from '../modules/export-file/export-file';
import { leftoverNotices as describeLeftovers } from '../modules/vat-book/vat-book.presenter';
import { writeOwnerOnlyFiles } from '../services/files/write-owner-only-files';
import { noticePanel, renderJson } from '../ui';

import { pathOption } from './option-parsers';
import { displayPath, plural } from './output-texts';

/* `--exportar` y `--reemplazar`, iguales en todos los comandos que los tienen, y el archivo que escriben. */

export interface ExportOptions {
  readonly exportar?: string;
  readonly reemplazar?: boolean;
}

export const registerExportOptions = (command: Command, write = 'escribirlos'): Command =>
  command
    .option('--exportar <archivo>', `${write} en un archivo .csv (para Excel) o .json`, pathOption)
    .option('--reemplazar', 'pisar el archivo de --exportar si ya existe');

/** Commander le da a la lista los flags que conoce, aunque vayan en un subcomando: ahí no harían nada, sin avisar. */
export function rejectExportInSubcommands(command: Command): void {
  command.hook('preSubcommand', (list, subcommand) => {
    const { exportar, reemplazar } = list.opts<ExportOptions>();

    if (exportar !== undefined || reemplazar) {
      throw new InputValidationError(
        `\`${exportar === undefined ? '--reemplazar' : '--exportar'}\` no va con \`arcli ${list.name()} ${subcommand.name()}\`.`,
        undefined,
        `Sacalo. Para exportar, usá \`arcli ${list.name()} --exportar <archivo>\`.`,
      );
    }
  });
}

export interface WrittenExport {
  /** Las copias del archivo anterior que no se pudieron borrar. */
  readonly leftovers: readonly string[];
  readonly path: string;
}

/** El archivo entero o nada, solo para el dueño (tiene datos de clientes); uno que ya está no se pisa sin pedirlo. */
export function writeExportFile(
  file: string,
  content: string,
  replace: boolean,
): { readonly kind: 'exists' | 'written' } & WrittenExport {
  const path = resolve(file);
  const written = writeOwnerOnlyFiles(dirname(path), [{ data: Buffer.from(content), name: basename(path) }], {
    replace,
  });

  return { kind: written.kind, leftovers: written.kind === 'exists' ? [] : written.leftovers, path };
}

/** El archivo nuevo; uno que ya está no se pisa sin `--reemplazar`. */
export function writeNewExport(file: string, content: string, replace: boolean): WrittenExport {
  const written = writeExportFile(file, content, replace);

  if (written.kind === 'exists') {
    throw new AppError(`Ya existe ${written.path}: no se tocó.`, {
      code: 'FILE_REPLACE_CONFIRMATION',
      details: { path: written.path },
      suggestion: 'Para pisarlo, sumá `--reemplazar`; para dejarlo, usá otro nombre.',
    });
  }

  return written;
}

export const exportFileText = (format: ExportFormat, { csv, json }: ExportContent): string =>
  format === 'csv' ? csv() : `${renderJson(json())}\n`;

/**
 * Revisa `--exportar` y `--reemplazar` antes de abrir nada, y devuelve con qué escribir el archivo cuando estén los
 * datos. Sin `--exportar`, no escribe nada.
 */
export function exportWriter({
  exportar,
  reemplazar = false,
}: ExportOptions): (content: ExportContent) => WrittenExport | undefined {
  if (exportar === undefined) {
    if (reemplazar) {
      throw new InputValidationError('`--reemplazar` va con `--exportar`: pisa el archivo si ya existe.');
    }

    return () => undefined;
  }

  const format = exportFormatOf(exportar);

  return (content) => writeNewExport(exportar, exportFileText(format, content), reemplazar);
}

/** Lo que se lee en lugar de la lista, que queda en el archivo. */
export function formatExportedList(
  file: string,
  count: number,
  [one, many]: readonly [one: string, many: string],
): string {
  return count === 0
    ? noticePanel(`Se creó ${displayPath(file)}, sin ${many}.`, 'muted')
    : noticePanel(
        `Se ${count === 1 ? 'exportó' : 'exportaron'} ${plural(count, one, many)} a ${displayPath(file)}.`,
        'success',
      );
}

/** El aviso de las copias que quedaron al reemplazar un archivo. */
export function leftoverNotices(leftovers: readonly string[] = []): Array<{ readonly text: string }> {
  return describeLeftovers(leftovers, 'archivo').map((text) => ({ text }));
}
