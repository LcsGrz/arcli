import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createPeriodVouchersHelp } from '../help';
import { integerOption, pathOption } from '../option-parsers';

import { registerImportVouchersCommand } from './import-vouchers.command';
import type { PeriodVouchersOptions } from './period-vouchers.action';

/**
 * `arcli comprobantes`: los comprobantes guardados en esta computadora de un período, con su total, y exportarlos. Sin
 * ARCA ni certificado: solo la config (CUIT y entorno), la base de comprobantes y clientes.db (`--cliente` y los nombres que faltan).
 */
export function registerPeriodVouchersCommand(program: Command): void {
  const allPointsOfSale = 'solo ese punto de venta (por defecto, todos)';
  const command = program
    .command('comprobantes')
    .argument('[tipo]', 'atajo del comprobante, por ejemplo fb, fc, nca o fe; sin indicarlo, todos')
    .description('ver y exportar los comprobantes guardados de un período, con su total')
    .option(
      '--periodo <periodo>',
      'hoy, ayer, semana, mes, mes-pasado, año, un día (15/11/2026), un mes (11/2026) o un año (2026); por defecto, el mes en curso',
    )
    .option('--desde <fecha>', 'primer día, en lugar de --periodo; también hoy, ayer, -N, mes-actual o mes-pasado')
    .option('--hasta <fecha>', 'último día, con --desde (por defecto, hoy); acepta lo mismo que --desde')
    .option('--pv <numero>', allPointsOfSale, integerOption('--pv'))
    .option('--punto-venta <numero>', allPointsOfSale, integerOption('--punto-venta'))
    .option('--cliente <cliente>', 'solo los de un cliente guardado (alias o documento) o de un CUIT, CUIL o DNI')
    .option('--recibidos', 'los que te hicieron otros, importados de ARCA, en lugar de los emitidos')
    .option('--exportar <archivo>', 'escribirlos en un archivo .csv (para Excel) o .json', pathOption)
    .option('--reemplazar', 'pisar el archivo de --exportar si ya existe')
    .addHelpText('after', createPeriodVouchersHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);
  registerImportVouchersCommand(command);

  command.action(async (shortcut: string | undefined, options: PeriodVouchersOptions, self: Command) =>
    (await import('./period-vouchers.action')).showPeriodVouchers(shortcut, options, self),
  );
}
