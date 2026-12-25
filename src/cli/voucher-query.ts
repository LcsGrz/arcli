import type { Command } from 'commander';
import type { Ora } from 'ora';

import { AppError } from '../lib/errors/app-error';
import { withPrintedNames } from '../modules/export/export.printed-names';
import { describeLocalLookup } from '../modules/local-data/local-save.presenter';
import { lacksPrintedNames } from '../modules/pdf/issued-export-pdf';
import {
  isArcaOnly,
  type LocalLookupReport,
  type LookedUpVoucherDetail,
  type LookedUpVoucherList,
  lookupVoucher,
} from '../modules/vouchers/voucher-lookup';
import { type QueryableVoucher, resolveQueryPointOfSale, type VoucherSource } from '../modules/vouchers/voucher-query';
import type { VoucherRecordStore } from '../modules/vouchers/voucher-record-store';
import { ArcaVoucherHistoryGateway } from '../services/arca/arca-voucher-history.gateway';

import { createArcaQuery, createExportQuery, withQuerySpinner } from './arca-query';
import { type CliArcaRuntime, type CliLocalRuntime, loadLocalRuntime } from './arca-runtime';
import { type ExportCountryNames, readExportCountryNames } from './export-country-names';
import { getGlobalOptions } from './global-options';
import {
  LOCAL_RECORDS_BUSY_TEXT,
  openLocalVoucherRecords,
  writeLocalDataNotices,
  writeLocalDataNoticesAfterJson,
} from './local-records';
import { integerOption } from './option-parsers';
import { startSpinner } from './spinner';

/*
 * Lo común de los comandos que miran comprobantes emitidos (`ultimos`, `consultar` y `pdf generar`): el punto de venta y
 * `--arca`, el gateway de cada servicio, la espera de la base y los avisos de lo que pasó con ella.
 */

export interface PointOfSaleOptions {
  readonly pv?: number;
  readonly puntoVenta?: number;
}

export interface ArcaOption {
  readonly arca?: boolean;
}

export function requestedPointOfSale(
  { pv, puntoVenta }: PointOfSaleOptions,
  runtime: Pick<CliLocalRuntime, 'pointOfSale'>,
): number {
  return resolveQueryPointOfSale(pv ?? puntoVenta, runtime.pointOfSale);
}

// Lo unico que cambia con el servicio: el perfil con su gateway.

/** `countryNames`: solo en la E, la tabla de países para nombrar el destino en el detalle. */
interface OpenedVoucherQuery {
  readonly countryNames?: () => Promise<ExportCountryNames> | undefined;
  readonly runtime: CliArcaRuntime;
  readonly source: VoucherSource;
}

/** `forPdf`: la E se trae con los nombres que imprime su PDF, y el detalle no se muestra. */
export function openVoucherQuery(
  command: Command,
  voucher: QueryableVoucher,
  { forPdf = false }: { readonly forPdf?: boolean } = {},
): OpenedVoucherQuery {
  if (voucher.service === 'wsfex') {
    const { gateway, runtime } = createExportQuery(command);

    if (forPdf) {
      return { runtime, source: { ...voucher, gateway: withPrintedNames(gateway) } };
    }

    return {
      // Con `--json` no se muestra: no se consulta.
      countryNames: () => (runtime.outputJson ? undefined : readExportCountryNames(gateway)),
      runtime,
      source: { ...voucher, gateway },
    };
  }

  const { gateway, runtime } = createArcaQuery(command, (arca) => new ArcaVoucherHistoryGateway(arca));

  return { runtime, source: { ...voucher, gateway } };
}

/**
 * La espera de la base en `consultar` y `pdf generar`. Leer lo guardado va antes de cualquier spinner: si la base está tomada, arranca
 * uno propio (en stderr y sin `--json`, como todos). Al guardar lo traído, cambia el texto del de ARCA.
 */
export function waitingSpinner(runtime: Pick<CliLocalRuntime, 'outputJson'>) {
  let own: Ora | null = null;
  let followed: Ora | null = null;

  return {
    follow(spinner: Ora | null): void {
      followed = spinner;
    },
    onWaiting: (): void => {
      if (followed) {
        followed.text = LOCAL_RECORDS_BUSY_TEXT;
      } else if (!own && !runtime.outputJson) {
        own = startSpinner(LOCAL_RECORDS_BUSY_TEXT);
      }
    },
    stop(): void {
      own?.stop();
      own = null;
      followed = null;
    },
  };
}

type LookupWithReport = { readonly local: LocalLookupReport } & Pick<
  LookedUpVoucherList,
  'environment' | 'pointOfSale' | 'voucherKind'
>;

const localLookupNotices = ({ environment, local, pointOfSale, voucherKind }: LookupWithReport) =>
  describeLocalLookup(local, { environment, pointOfSale, shortcut: voucherKind.shortcut });

/** Lo que pasó con la base, en stderr. Con `--json`, después del JSON y solo si stdout no falló. */
export async function warnLocalLookup(
  runtime: Pick<CliLocalRuntime, 'outputJson'>,
  lookup: LookupWithReport,
): Promise<void> {
  const notices = localLookupNotices(lookup);

  if (runtime.outputJson) {
    await writeLocalDataNoticesAfterJson(notices);
  } else {
    writeLocalDataNotices(notices);
  }
}

/**
 * El error de un comando que ya consultó, sin perder lo que pasó con la base: en texto, el panel de siempre antes del
 * error; con `--json`, al final de su `sugerencia`, para que stderr siga siendo un solo JSON (como `OUTPUT_WRITE_ERROR`).
 */
export function withLocalLookupNotices(
  error: unknown,
  runtime: Pick<CliLocalRuntime, 'outputJson'>,
  lookup: LookupWithReport,
): unknown {
  const notices = localLookupNotices(lookup);

  if (!runtime.outputJson) {
    writeLocalDataNotices(notices);

    return error;
  }

  return error instanceof AppError && notices.length > 0
    ? new AppError(error.message, {
        cause: error,
        code: error.code,
        details: error.details,
        suggestion: [error.suggestion, ...notices.map(({ text }) => text)].filter(Boolean).join('\n'),
      })
    : error;
}

export function addPointOfSaleOptions(command: Command): Command {
  return command
    .option('--pv <numero>', 'punto de venta; por defecto el de la config', integerOption('--pv'))
    .option('--punto-venta <numero>', 'punto de venta; por defecto el de la config', integerOption('--punto-venta'))
    .option('--arca', 'consultar en ARCA aunque esté guardado en esta computadora');
}

/** Lo que trajo `lookupDetailForCommand`, y la base con que se buscó, por si hay que leer algo más. */
export interface CommandLookup {
  /** En la E, si contestó ARCA. */
  readonly countryNames?: ExportCountryNames;
  readonly detail: LookedUpVoucherDetail;
  readonly local: CliLocalRuntime;
  /** Sin un CUIT válido en la config no hay base. */
  readonly records?: VoucherRecordStore;
  readonly waiting: ReturnType<typeof waitingSpinner>;
}

/** Un comprobante para un comando: primero lo guardado y, si no está, ARCA (`lookupVoucher`), con sus spinners. */
export async function lookupDetailForCommand(
  command: Command,
  options: ArcaOption & PointOfSaleOptions,
  {
    forPdf = false,
    number,
    voucher,
  }: { readonly forPdf?: boolean; readonly number: number; readonly voucher: QueryableVoucher },
): Promise<CommandLookup> {
  // Primero lo guardado, sin leer el certificado: el runtime de ARCA se arma solo si hay que ir a ARCA.
  const local = loadLocalRuntime(getGlobalOptions(command));
  const pointOfSale = requestedPointOfSale(options, local);
  const waiting = waitingSpinner(local);
  const records =
    local.cuit === undefined
      ? undefined
      : openLocalVoucherRecords({ ...local, cuit: local.cuit }, { onWaiting: waiting.onWaiting });
  // La E nombra el país de destino con la tabla de WSFEX, en paralelo con el comprobante y bajo el mismo spinner.
  // Si contesta lo guardado en esta computadora no se consulta: esa respuesta no toca ARCA.
  let countryNames: ExportCountryNames | undefined;
  const detail = await lookupVoucher(
    voucher,
    { environment: local.environment, number, pointOfSale },
    {
      arcaOnly: isArcaOnly(options, local),
      lacks: forPdf ? lacksPrintedNames : undefined,
      queryArca: (run) => {
        // Lo que se esperó al leer ya pasó: el aviso del certificado y el spinner de ARCA van limpios.
        waiting.stop();

        const opened = openVoucherQuery(command, voucher, { forPdf });

        return withQuerySpinner(opened.runtime, async (spinner) => {
          waiting.follow(spinner);

          const names = opened.countryNames?.();
          const result = await run(opened.source);

          countryNames = await names;

          return result;
        });
      },
      records,
    },
  ).finally(() => waiting.stop());

  return { countryNames, detail, local, records, waiting };
}
