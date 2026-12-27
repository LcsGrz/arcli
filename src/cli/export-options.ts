import type { Command } from 'commander';

import { InputValidationError } from '../lib/errors/app-error';

import { pathOption } from './option-parsers';

/*
 * `--exportar` y `--reemplazar`, iguales en todos los comandos que los tienen. Aparte de lo que escribe el archivo
 * (`export-file.ts`): esto se carga siempre, también con `--ayuda`.
 */

export interface ExportOptions {
  readonly exportar?: string;
  readonly reemplazar?: boolean;
}

export const registerExportOptions = (command: Command, write = 'escribirlos'): Command =>
  command
    .option('--exportar <archivo>', `${write} en un archivo .xlsx (Excel), .csv o .json`, pathOption)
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
