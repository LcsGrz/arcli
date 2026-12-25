import type { Command } from 'commander';

import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { resolveCuit } from '../../modules/config/arca-profile';
import { resolveClientFilter } from '../../modules/period-vouchers/period-vouchers.client';
import {
  type ExportFormat,
  exportFormatOf,
  periodVouchersFile,
  type PeriodVouchersOwner,
  serializePeriodVouchers,
} from '../../modules/period-vouchers/period-vouchers.export';
import { parsePeriodRange } from '../../modules/period-vouchers/period-vouchers.range';
import {
  receivedVouchersFile,
  serializeReceivedVouchers,
} from '../../modules/period-vouchers/received-vouchers.export';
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
import {
  leftoverNotices,
  readPeriodVouchers,
  readReceivedVouchers,
  writePeriodVouchersExport,
} from '../period-vouchers-run';
import { formatReceivedVouchersAsText } from '../received-vouchers-output';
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
  readonly recibidos?: boolean;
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
    .option('--recibidos', 'los que te hicieron otros, importados de ARCA, en lugar de los emitidos')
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

    if (options.recibidos) {
      rejectIssuedFilters(options);
    }

    const runtime = loadLocalRuntime(getGlobalOptions(self));
    const owner: PeriodVouchersOwner = { cuit: resolveCuit(runtime.config), environment: runtime.environment };
    const waiting = waitingSpinner(runtime);
    const exporting = (content: (as: ExportFormat) => string) =>
      options.exportar === undefined || format === undefined
        ? undefined
        : writeExport(options.exportar, content(format), options.reemplazar === true);

    if (options.recibidos) {
      const received = await readReceivedVouchers(runtime, owner, { periodo, tipo }, waiting.onWaiting).finally(() =>
        waiting.stop(),
      );
      const file = exporting((as) => receivedVouchersFile(as, received, owner));

      writeQueryOutput(runtime, {
        json: () => serializeReceivedVouchers(received, owner),
        text: () => formatReceivedVouchersAsText(received, { environment: owner.environment, file: file?.path }),
      });
      await writeLocalDataNoticesAfterJson(leftoverNotices(file?.leftovers ?? []));

      return;
    }

    const savedClients = savedClientsAccess(runtime.config, { quiet: runtime.outputJson });
    const cliente =
      options.cliente === undefined ? undefined : await resolveClientFilter(options.cliente, savedClients.find);
    const result = await readPeriodVouchers(
      runtime,
      owner,
      { clients: savedClients.list, filtros: { cliente, puntoVenta, tipo }, now, periodo },
      waiting.onWaiting,
    ).finally(() => waiting.stop());
    const written = exporting((as) => periodVouchersFile(as, result, owner));

    writeQueryOutput(runtime, {
      json: () => serializePeriodVouchers(result, owner),
      text: () => formatPeriodVouchersAsText(result, { environment: owner.environment, file: written?.path }),
    });
    await writeLocalDataNoticesAfterJson(leftoverNotices(written?.leftovers ?? []));
  });
}

/** Lo que solo tiene sentido en lo emitido. */
function rejectIssuedFilters({ cliente, puntoVenta, pv }: PeriodVouchersOptions): void {
  const flag =
    pv !== undefined
      ? '--pv'
      : puntoVenta !== undefined
        ? '--punto-venta'
        : cliente !== undefined
          ? '--cliente'
          : undefined;

  if (flag) {
    throw new InputValidationError(
      `\`${flag}\` no va con \`--recibidos\`: filtra los que hiciste vos.`,
      undefined,
      'Sacalo. A los recibidos los filtran el tipo y el período.',
    );
  }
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
