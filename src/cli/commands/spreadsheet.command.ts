import type { Command } from 'commander';

import { configureSpanishHelp, createSpreadsheetHelp } from '../help';
import { pathOption } from '../option-parsers';

/** `arcli planilla`: crea la planilla para completar y facturar con `--cargar`. Sin ARCA ni config. */
export function registerSpreadsheetCommand(program: Command): void {
  const command = program
    .command('planilla')
    .argument('[ruta]', 'dónde crearla, con nombre terminado en .csv; por defecto, planilla.csv', pathOption)
    .description('crear una planilla para completar y hacer varias facturas A, B o C juntas')
    .option('--reemplazar', 'pisar el archivo si ya existe')
    .addHelpText('after', createSpreadsheetHelp())
    .action(async (path: string | undefined, options: { readonly reemplazar?: boolean }) =>
      (await import('./spreadsheet.action')).createSpreadsheet(path ?? 'planilla.csv', options.reemplazar === true),
    );

  configureSpanishHelp(command);
}
