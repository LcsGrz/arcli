import type { Command } from 'commander';

import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { resolveCuit } from '../../modules/config/arca-profile';
import { resolveClientFilter } from '../../modules/period-vouchers/period-vouchers.client';
import {
  exportFormatOf,
  periodVouchersFile,
  type PeriodVouchersOwner,
  serializePeriodVouchers,
} from '../../modules/period-vouchers/period-vouchers.export';
import { parsePeriodRange } from '../../modules/period-vouchers/period-vouchers.range';
import { resolveQueryableVoucher, resolveQueryPointOfSale } from '../../modules/vouchers/voucher-query';
import { systemClock } from '../../services/time/system-clock';
import { writeQueryOutput } from '../arca-query';
import { loadLocalRuntime } from '../arca-runtime';
import { getGlobalOptions, registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createPeriodVouchersHelp } from '../help';
import { savedClientsAccess } from '../local-clients';
import { writeLocalDataNoticesAfterJson } from '../local-records';
import { integerOption } from '../option-parsers';
import { formatPeriodVouchersAsText } from '../period-vouchers-output';
import { leftoverNotices, readPeriodVouchers, writePeriodVouchersExport } from '../period-vouchers-run';
import { waitingSpinner } from '../voucher-query';

import { registerImportVouchersCommand } from './import-vouchers.command';

interface PeriodVouchersOptions {
  readonly cliente?: string;
  readonly desde?: string;
  readonly exportar?: string;
  readonly hasta?: string;
  readonly periodo?: string;
  readonly puntoVenta?: number;
  readonly pv?: number;
  readonly reemplazar?: boolean;
}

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
      'hoy, ayer, semana, mes, año, un día (15/11/2026), un mes (11/2026) o un año (2026); por defecto, el mes en curso',
    )
    .option('--desde <fecha>', 'primer día, en lugar de --periodo; también hoy, ayer, -N, mes-actual o mes-pasado')
    .option('--hasta <fecha>', 'último día, con --desde (por defecto, hoy); acepta lo mismo que --desde')
    .option('--pv <numero>', allPointsOfSale, integerOption('--pv'))
    .option('--punto-venta <numero>', allPointsOfSale, integerOption('--punto-venta'))
    .option('--cliente <cliente>', 'solo los de un cliente guardado (alias o documento) o de un CUIT, CUIL o DNI')
    .option('--exportar <archivo>', 'escribirlos en un archivo .csv (para Excel) o .json')
    .option('--reemplazar', 'pisar el archivo de --exportar si ya existe')
    .addHelpText('after', createPeriodVouchersHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);
  registerImportVouchersCommand(command);

  command.action(async (shortcut: string | undefined, options: PeriodVouchersOptions, self: Command) => {
    // Antes de abrir nada: lo mal escrito no toca la base.
    const now = systemClock.now();
    const periodo = parsePeriodRange(options, now);
    const tipo = shortcut === undefined ? undefined : resolveQueryableVoucher(shortcut).voucherKind.arcaType;
    const requested = options.pv ?? options.puntoVenta;
    const puntoVenta = requested === undefined ? undefined : resolveQueryPointOfSale(requested, undefined);
    const format = options.exportar === undefined ? undefined : exportFormatOf(options.exportar);

    if (options.reemplazar && options.exportar === undefined) {
      throw new InputValidationError('`--reemplazar` va con `--exportar`: pisa el archivo si ya existe.');
    }

    const runtime = loadLocalRuntime(getGlobalOptions(self));
    const owner: PeriodVouchersOwner = { cuit: resolveCuit(runtime.config), environment: runtime.environment };
    const savedClients = savedClientsAccess(runtime.config, { quiet: runtime.outputJson });
    const cliente =
      options.cliente === undefined ? undefined : await resolveClientFilter(options.cliente, savedClients.find);
    const waiting = waitingSpinner(runtime);
    const result = await readPeriodVouchers(
      runtime,
      owner,
      { clients: savedClients.list, filtros: { cliente, puntoVenta, tipo }, now, periodo },
      waiting.onWaiting,
    ).finally(() => waiting.stop());
    const written =
      options.exportar === undefined || format === undefined
        ? undefined
        : writeExport(options.exportar, periodVouchersFile(format, result, owner), options.reemplazar === true);

    writeQueryOutput(runtime, {
      json: () => serializePeriodVouchers(result, owner),
      text: () => formatPeriodVouchersAsText(result, { environment: owner.environment, file: written?.path }),
    });
    await writeLocalDataNoticesAfterJson(leftoverNotices(written?.leftovers ?? []));
  });
}

/** El archivo exportado; uno que ya está no se pisa sin `--reemplazar`. */
function writeExport(file: string, content: string, replace: boolean) {
  const written = writePeriodVouchersExport(file, content, replace);

  if (written.kind === 'exists') {
    throw new AppError(`Ya existe ${written.path}: no se tocó.`, {
      code: 'FILE_REPLACE_CONFIRMATION',
      details: { path: written.path },
      suggestion: 'Para pisarlo, sumá `--reemplazar`; para dejarlo, exportá con otro nombre.',
    });
  }

  return written;
}
