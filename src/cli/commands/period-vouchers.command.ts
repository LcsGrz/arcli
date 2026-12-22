import type { Command } from 'commander';
import { basename, dirname, resolve } from 'node:path';

import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { resolveCuit } from '../../modules/config/arca-profile';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import { findPeriodVouchers, type PeriodVouchers } from '../../modules/period-vouchers/period-vouchers';
import { resolveClientFilter } from '../../modules/period-vouchers/period-vouchers.client';
import {
  exportFormatOf,
  periodVouchersFile,
  type PeriodVouchersOwner,
  serializePeriodVouchers,
} from '../../modules/period-vouchers/period-vouchers.export';
import { parsePeriodRange } from '../../modules/period-vouchers/period-vouchers.range';
import { resolveQueryableVoucher, resolveQueryPointOfSale } from '../../modules/vouchers/voucher-query';
import { writeOwnerOnlyFiles } from '../../services/files/write-owner-only-files';
import { systemClock } from '../../services/time/system-clock';
import { writeQueryOutput } from '../arca-query';
import { type CliLocalRuntime, loadLocalRuntime } from '../arca-runtime';
import { getGlobalOptions, registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createPeriodVouchersHelp } from '../help';
import { savedClientsAccess } from '../local-clients';
import { openLocalVoucherRecords, writeLocalDataNoticesAfterJson } from '../local-records';
import { integerOption } from '../option-parsers';
import { formatPeriodVouchersAsText } from '../period-vouchers-output';
import { waitingSpinner } from '../voucher-query';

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
    const result = await readPeriodVouchers(runtime, owner, {
      clients: savedClients.list,
      filtros: { cliente, puntoVenta, tipo },
      now,
      periodo,
    });
    const written =
      options.exportar === undefined || format === undefined
        ? undefined
        : writeExport(options.exportar, periodVouchersFile(format, result, owner), options.reemplazar === true);

    writeQueryOutput(runtime, {
      json: () => serializePeriodVouchers(result, owner),
      text: () => formatPeriodVouchersAsText(result, { environment: owner.environment, file: written?.path }),
    });
    await writeLocalDataNoticesAfterJson(
      (written?.leftovers ?? []).map((path) => ({
        text: `Quedó una copia del archivo anterior en ${path}: borrala cuando no la necesites.`,
      })),
    );
  });
}

async function readPeriodVouchers(
  runtime: CliLocalRuntime,
  { cuit, environment }: PeriodVouchersOwner,
  query: Pick<Parameters<typeof findPeriodVouchers>[0], 'clients' | 'filtros' | 'now' | 'periodo'>,
): Promise<PeriodVouchers> {
  const waiting = waitingSpinner(runtime);

  try {
    return await findPeriodVouchers({
      ...query,
      // Los comandos sugeridos llevan el entorno solo si no es el de la config: así van a la misma base.
      ...(environment === runtime.config.entornoPorDefecto ? {} : { commandEnvironment: environment }),
      store: openLocalVoucherRecords({ ...runtime, cuit }, { onWaiting: waiting.onWaiting }),
    });
  } catch (error) {
    throw toLocalDataAppError(error, 'read', { base: 'comprobantes', environment });
  } finally {
    waiting.stop();
  }
}

/** El archivo entero o nada, solo para el dueño (tiene datos de clientes); uno que ya está no se pisa sin pedirlo. */
function writeExport(
  file: string,
  content: string,
  replace: boolean,
): { readonly leftovers: readonly string[]; readonly path: string } {
  const path = resolve(file);
  const written = writeOwnerOnlyFiles(dirname(path), [{ data: Buffer.from(content), name: basename(path) }], {
    replace,
  });

  if (written.kind === 'exists') {
    throw new AppError(`Ya existe ${path}: no se tocó.`, {
      code: 'FILE_REPLACE_CONFIRMATION',
      details: { path },
      suggestion: 'Para pisarlo, sumá `--reemplazar`; para dejarlo, exportá con otro nombre.',
    });
  }

  return { leftovers: written.leftovers, path };
}
