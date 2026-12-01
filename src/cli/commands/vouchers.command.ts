import type { Command } from 'commander';
import type { Ora } from 'ora';

import { resolveRowsPerList } from '../../modules/config/config.schemas';
import { describeLocalLookup } from '../../modules/local-data/local-save.presenter';
import { MAX_RECENT_VOUCHERS, RECENT_VOUCHERS_LIMIT } from '../../modules/vouchers/voucher-history';
import { formatUnreadableVouchers } from '../../modules/vouchers/voucher-history.presenter';
import {
  type LocalLookupReport,
  type LookedUpVoucherList,
  lookupVoucher,
  lookupVoucherList,
} from '../../modules/vouchers/voucher-lookup';
import {
  parseQueriedNumber,
  type QueryableVoucher,
  resolveQueryableVoucher,
  resolveQueryPointOfSale,
  validateVoucherQuantity,
  type VoucherSource,
} from '../../modules/vouchers/voucher-query';
import { ArcaVoucherHistoryGateway } from '../../services/arca/arca-voucher-history.gateway';
import { writeTerminalNotice } from '../../ui';
import { createArcaQuery, createExportQuery, withQuerySpinner, writeQueryOutput } from '../arca-query';
import { type CliArcaRuntime, type CliLocalRuntime, loadLocalRuntime } from '../arca-runtime';
import { outputState, settleOutput } from '../closed-output';
import { getGlobalOptions, registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createVoucherQueryHelp } from '../help';
import {
  LOCAL_RECORDS_BUSY_TEXT,
  openLocalVoucherRecords,
  writeLocalDataNotices,
  writeLocalDataNoticesAfterJson,
} from '../local-records';
import { integerOption } from '../option-parsers';
import { startSpinner } from '../spinner';
import {
  formatLookedUpDetailAsText,
  formatLookedUpListAsText,
  serializeLookedUpDetail,
  serializeLookedUpList,
} from '../voucher-lookup-output';

interface PointOfSaleOptions {
  readonly pv?: number;
  readonly puntoVenta?: number;
}

interface ArcaOption {
  readonly arca?: boolean;
}

function requestedPointOfSale(
  { pv, puntoVenta }: PointOfSaleOptions,
  runtime: Pick<CliLocalRuntime, 'pointOfSale'>,
): number {
  return resolveQueryPointOfSale(pv ?? puntoVenta, runtime.pointOfSale);
}

// Lo unico que cambia con el servicio: el perfil con su gateway.

function openVoucherQuery(
  command: Command,
  voucher: QueryableVoucher,
): { readonly runtime: CliArcaRuntime; readonly source: VoucherSource } {
  if (voucher.service === 'wsfex') {
    const { gateway, runtime } = createExportQuery(command);

    return { runtime, source: { ...voucher, gateway } };
  }

  const { gateway, runtime } = createArcaQuery(command, (arca) => new ArcaVoucherHistoryGateway(arca));

  return { runtime, source: { ...voucher, gateway } };
}

/**
 * Con `--arca` o en testing no se lee lo guardado (decisión 10: ARCA reinicia la homologación y los números vuelven
 * con otro CAE); lo traído se guarda igual.
 */
function isArcaOnly(options: ArcaOption, runtime: Pick<CliLocalRuntime, 'environment'>): boolean {
  return options.arca === true || runtime.environment === 'testing';
}

/**
 * La espera de la base en `consultar`. Leer lo guardado va antes de cualquier spinner: si la base está tomada, arranca
 * uno propio (en stderr y sin `--json`, como todos). Al guardar lo traído, cambia el texto del de ARCA.
 */
function waitingSpinner(runtime: Pick<CliLocalRuntime, 'outputJson'>) {
  let own: Ora | null = null;
  let followed: Ora | null = null;

  return {
    follow(spinner: Ora | null): void {
      followed = spinner;
    },
    onWaiting(): void {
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

/** Lo que pasó con la base, en stderr. Con `--json`, después del JSON y solo si stdout no falló. */
async function warnLocalLookup(
  runtime: Pick<CliLocalRuntime, 'outputJson'>,
  lookup: { readonly local: LocalLookupReport } & Pick<
    LookedUpVoucherList,
    'environment' | 'pointOfSale' | 'voucherKind'
  >,
): Promise<void> {
  const notices = describeLocalLookup(lookup.local, {
    environment: lookup.environment,
    pointOfSale: lookup.pointOfSale,
    shortcut: lookup.voucherKind.shortcut,
  });

  if (runtime.outputJson) {
    await writeLocalDataNoticesAfterJson(notices);
  } else {
    writeLocalDataNotices(notices);
  }
}

/** Con `--json` el aviso va a stderr, como el del certificado. Si fallo stdout, ahi va el JSON que lo dice. */
async function warnUnreadableInJson(
  runtime: Pick<CliLocalRuntime, 'outputJson'>,
  { pointOfSale, vouchers }: LookedUpVoucherList,
): Promise<void> {
  if (!runtime.outputJson || !formatUnreadableVouchers(pointOfSale, vouchers)) {
    return;
  }

  await settleOutput('stdout');

  if (!outputState.failures.has('stdout')) {
    writeTerminalNotice(() => formatUnreadableVouchers(pointOfSale, vouchers));
  }
}

function addPointOfSaleOptions(command: Command): Command {
  return command
    .option('--pv <numero>', 'punto de venta; por defecto el de la config', integerOption('--pv'))
    .option('--punto-venta <numero>', 'punto de venta; por defecto el de la config', integerOption('--punto-venta'))
    .option('--arca', 'consultar en ARCA aunque esté guardado en esta computadora');
}

export function registerVoucherQueryCommands(program: Command): void {
  const recent = addPointOfSaleOptions(
    program
      .command('ultimos')
      .argument('<tipo>', 'atajo del comprobante, por ejemplo fb, fc, nca o fe')
      .description('listar los últimos comprobantes emitidos en ARCA')
      .option(
        '--cantidad <numero>',
        `cuántos comprobantes mostrar (1 a ${MAX_RECENT_VOUCHERS}; por defecto config.filasPorLista o ${RECENT_VOUCHERS_LIMIT})`,
        integerOption('--cantidad'),
      ),
  ).addHelpText('after', createVoucherQueryHelp());

  registerQueryOptions(recent);
  configureSpanishHelp(recent);

  recent.action(
    async (shortcut: string, options: ArcaOption & PointOfSaleOptions & { cantidad?: number }, self: Command) => {
      const voucher = resolveQueryableVoucher(shortcut);

      validateVoucherQuantity(options.cantidad);

      // El último número va siempre a ARCA: se abre la conexión (con el aviso del certificado) antes de todo.
      const { runtime, source } = openVoucherQuery(self, voucher);
      const limit = options.cantidad ?? resolveRowsPerList(runtime.config);
      const pointOfSale = requestedPointOfSale(options, runtime);
      let spinner: Ora | null = null;
      // La base tomada: el spinner de la consulta dice que espera, como al emitir.
      const records = openLocalVoucherRecords(runtime, {
        onWaiting: () => {
          if (spinner) {
            spinner.text = LOCAL_RECORDS_BUSY_TEXT;
          }
        },
      });
      const list = await withQuerySpinner(runtime, (current) => {
        spinner = current;

        return lookupVoucherList(
          source,
          { environment: runtime.environment, limit, pointOfSale },
          { arcaOnly: isArcaOnly(options, runtime), records },
        );
      });

      writeQueryOutput(runtime, {
        json: () => serializeLookedUpList(list),
        text: () => formatLookedUpListAsText(list),
      });

      await warnUnreadableInJson(runtime, list);
      await warnLocalLookup(runtime, list);
    },
  );

  const detail = addPointOfSaleOptions(
    program
      .command('consultar')
      .argument('<tipo>', 'atajo del comprobante, por ejemplo fb, fc, nca o fe')
      .argument('<numero>', 'número del comprobante')
      .description('ver el detalle de un comprobante emitido en ARCA'),
  ).addHelpText('after', createVoucherQueryHelp());

  registerQueryOptions(detail);
  configureSpanishHelp(detail);

  detail.action(
    async (shortcut: string, rawNumber: string, options: ArcaOption & PointOfSaleOptions, self: Command) => {
      const voucher = resolveQueryableVoucher(shortcut);
      const number = parseQueriedNumber(rawNumber);
      // Primero lo guardado, sin leer el certificado: el runtime de ARCA se arma solo si hay que ir a ARCA.
      const local = loadLocalRuntime(getGlobalOptions(self));
      const pointOfSale = requestedPointOfSale(options, local);
      const waiting = waitingSpinner(local);
      const detailed = await lookupVoucher(
        voucher,
        { environment: local.environment, number, pointOfSale },
        {
          arcaOnly: isArcaOnly(options, local),
          queryArca: (run) => {
            // Lo que se esperó al leer ya pasó: el aviso del certificado y el spinner de ARCA van limpios.
            waiting.stop();

            const { runtime, source } = openVoucherQuery(self, voucher);

            return withQuerySpinner(runtime, (spinner) => {
              waiting.follow(spinner);

              return run(source);
            });
          },
          records:
            local.cuit === undefined
              ? undefined
              : openLocalVoucherRecords({ ...local, cuit: local.cuit }, { onWaiting: waiting.onWaiting }),
        },
      ).finally(() => waiting.stop());

      writeQueryOutput(local, {
        json: () => serializeLookedUpDetail(detailed),
        text: () => formatLookedUpDetailAsText(detailed),
      });

      await warnLocalLookup(local, detailed);
    },
  );
}
