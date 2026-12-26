import type { Command } from 'commander';

import { OUTSIDE_SOURCES } from '../../modules/billed-summary/billed-summary.sources';
import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createMonthClosingHelp } from '../help';
import { pathOption } from '../option-parsers';

import { collectEmails } from './email-flags';
import type { MonthClosingOptions } from './month-closing.action';

/**
 * `arcli cierre`: todo lo de un mes en una carpeta, con lo que falta dicho arriba de todo. Consulta ARCA para saber si
 * falta algún número; no emite ni manda nada.
 */
export function registerMonthClosingCommand(program: Command): void {
  const command = program
    .command('cierre')
    .description('juntar en una carpeta los comprobantes de un mes, sus PDF y el Libro IVA, y decir qué falta')
    .option('--periodo <mes>', 'el mes: MM/AAAA, AAAA-MM, AAAAMM o mes-pasado (por defecto, el mes anterior)')
    .option('--carpeta <ruta>', 'dónde crear la carpeta del cierre (por defecto, la actual)', pathOption)
    .option(
      '--email <emails>',
      'abrir un borrador para tu contador con los archivos, sin mandarlo; varias direcciones, separadas por coma',
      collectEmails,
    )
    .option('--reemplazar', 'volver a escribir lo que ya está en la carpeta del cierre')
    .option(
      '--todo-importado',
      `afirmar que ya está guardado todo lo del mes que no emitiste con ARCLI en esta computadora (${OUTSIDE_SOURCES}), sin que se pregunte`,
    )
    .addHelpText('after', createMonthClosingHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(async (options: MonthClosingOptions, self: Command) =>
    (await import('./month-closing.action')).closeMonth(options, self),
  );
}
