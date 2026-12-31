import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createMonotributoHelp } from '../help';

import type { MonotributoCommandOptions } from './monotributo.action';

export function registerMonotributoCommand(program: Command): void {
  const command = program
    .command('monotributo')
    .description('ver las categorías del monotributo: hasta cuánto podés facturar y cuánto pagás por mes')
    .option('--categoria <letra>', 'ver una categoría completa, de la A a la K')
    .option('--completa', 'ver todas las columnas: límites anuales y cuota mensual')
    .option('--actualizar', 'volver a leer la tabla en la página de ARCA')
    .addHelpText('after', createMonotributoHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(async (options: MonotributoCommandOptions, self: Command) =>
    (await import('./monotributo.action')).showMonotributo(options, self),
  );
}
