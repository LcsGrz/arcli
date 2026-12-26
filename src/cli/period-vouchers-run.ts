import { basename, dirname, resolve } from 'node:path';

import { AppError } from '../lib/errors/app-error';
import { toLocalDataAppError } from '../modules/local-data/local-data-app-errors';
import { findPeriodVouchers, type PeriodVouchers } from '../modules/period-vouchers/period-vouchers';
import type { PeriodVouchersOwner } from '../modules/period-vouchers/period-vouchers.export';
import { findReceivedVouchers, type ReceivedVouchers } from '../modules/period-vouchers/received-vouchers';
import { leftoverNotices as describeLeftovers } from '../modules/vat-book/vat-book.presenter';
import { writeOwnerOnlyFiles } from '../services/files/write-owner-only-files';

import type { CliLocalRuntime } from './arca-runtime';
import { openLocalReceivedVouchers, openLocalVoucherRecords } from './local-records';

/*
 * Lo que `arcli comprobantes` y "Comprobantes de un período" del asistente hacen igual: leer el período de lo guardado
 * y escribir el archivo exportado.
 */

export async function readPeriodVouchers(
  runtime: Pick<CliLocalRuntime, 'config'>,
  { cuit, environment }: PeriodVouchersOwner,
  query: Pick<Parameters<typeof findPeriodVouchers>[0], 'clients' | 'filtros' | 'now' | 'periodo'>,
  onWaiting: () => void,
): Promise<PeriodVouchers> {
  try {
    return await findPeriodVouchers({
      ...query,
      // Los comandos sugeridos llevan el entorno solo si no es el de la config: así van a la misma base.
      ...(environment === runtime.config.entornoPorDefecto ? {} : { commandEnvironment: environment }),
      environment,
      facturaA: runtime.config.emisor.facturaA,
      store: openLocalVoucherRecords({ config: runtime.config, cuit, environment }, { onWaiting }),
    });
  } catch (error) {
    throw toLocalDataAppError(error, 'read', { base: 'comprobantes', environment });
  }
}

/** Los de `--recibidos`, que están en su propia base. */
export async function readReceivedVouchers(
  { config }: Pick<CliLocalRuntime, 'config'>,
  { cuit, environment }: PeriodVouchersOwner,
  query: Pick<ReceivedVouchers, 'periodo' | 'tipo'>,
  onWaiting: () => void,
): Promise<ReceivedVouchers> {
  try {
    return await findReceivedVouchers({
      ...query,
      store: openLocalReceivedVouchers({ config, cuit, environment }, onWaiting),
    });
  } catch (error) {
    throw toLocalDataAppError(error, 'read', { base: 'recibidos', environment });
  }
}

/** El archivo entero o nada, solo para el dueño (tiene datos de clientes); uno que ya está no se pisa sin pedirlo. */
export function writePeriodVouchersExport(
  file: string,
  content: string,
  replace: boolean,
): { readonly kind: 'exists' | 'written'; readonly leftovers: readonly string[]; readonly path: string } {
  const path = resolve(file);
  const written = writeOwnerOnlyFiles(dirname(path), [{ data: Buffer.from(content), name: basename(path) }], {
    replace,
  });

  return written.kind === 'exists'
    ? { kind: 'exists', leftovers: [], path }
    : { kind: 'written', leftovers: written.leftovers, path };
}

/** El archivo exportado; uno que ya está no se pisa sin `--reemplazar`. */
export function writeNewExport(
  file: string,
  content: string,
  replace: boolean,
): ReturnType<typeof writePeriodVouchersExport> {
  const written = writePeriodVouchersExport(file, content, replace);

  if (written.kind === 'exists') {
    throw new AppError(`Ya existe ${written.path}: no se tocó.`, {
      code: 'FILE_REPLACE_CONFIRMATION',
      details: { path: written.path },
      suggestion: 'Para pisarlo, sumá `--reemplazar`; para dejarlo, usá otro nombre.',
    });
  }

  return written;
}

/** El aviso de las copias que quedaron al reemplazar un archivo. */
export function leftoverNotices(leftovers: readonly string[]): Array<{ readonly text: string }> {
  return describeLeftovers(leftovers, 'archivo').map((text) => ({ text }));
}
