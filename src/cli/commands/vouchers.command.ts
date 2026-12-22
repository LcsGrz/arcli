import type { Command } from 'commander';
import type { Ora } from 'ora';

import { resolveRowsPerList } from '../../modules/config/config.schemas';
import { MAX_RECENT_VOUCHERS, RECENT_VOUCHERS_LIMIT } from '../../modules/vouchers/voucher-history';
import { formatUnreadableVouchers } from '../../modules/vouchers/voucher-history.presenter';
import { isArcaOnly, type LookedUpVoucherList, lookupVoucherList } from '../../modules/vouchers/voucher-lookup';
import {
  parseQueriedNumber,
  resolveQueryableVoucher,
  validateVoucherQuantity,
} from '../../modules/vouchers/voucher-query';
import { writeTerminalNotice } from '../../ui';
import { withQuerySpinner, writeQueryOutput } from '../arca-query';
import type { CliLocalRuntime } from '../arca-runtime';
import { outputState, settleOutput } from '../closed-output';
import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createVoucherQueryHelp } from '../help';
import { LOCAL_RECORDS_BUSY_TEXT, openLocalVoucherRecords } from '../local-records';
import { integerOption } from '../option-parsers';
import {
  formatLookedUpDetailAsText,
  formatLookedUpListAsText,
  serializeLookedUpDetail,
  serializeLookedUpList,
} from '../voucher-lookup-output';
import {
  addPointOfSaleOptions,
  type ArcaOption,
  lookupDetailForCommand,
  openVoucherQuery,
  type PointOfSaleOptions,
  requestedPointOfSale,
  warnLocalLookup,
} from '../voucher-query';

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
      const {
        countryNames,
        detail: detailed,
        local,
      } = await lookupDetailForCommand(self, options, { number, voucher });

      writeQueryOutput(local, {
        json: () => serializeLookedUpDetail(detailed),
        text: () =>
          formatLookedUpDetailAsText(detailed, {
            countryName:
              detailed.service === 'wsfex' ? countryNames?.get(detailed.voucher.destinationCountry) : undefined,
          }),
      });

      await warnLocalLookup(local, detailed);
    },
  );
}
