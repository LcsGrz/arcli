import type { Command } from 'commander';
import type { Ora } from 'ora';

import { resolveRowsPerList } from '../../modules/config/config.schemas';
import { formatUnreadableVouchers } from '../../modules/vouchers/voucher-history.presenter';
import { isArcaOnly, type LookedUpVoucherList, lookupVoucherList } from '../../modules/vouchers/voucher-lookup';
import {
  parseQueriedNumber,
  resolveRequestedVoucher,
  sourceOfIssued,
  validateVoucherQuantity,
} from '../../modules/vouchers/voucher-query';
import { writeTerminalNotice } from '../../ui';
import { withQuerySpinner, writeQueryOutput } from '../arca-query';
import type { CliLocalRuntime } from '../arca-runtime';
import { outputState, settleOutput } from '../closed-output';
import { LOCAL_RECORDS_BUSY_TEXT, openLocalVoucherRecords } from '../local-records';
import {
  formatLookedUpDetailAsText,
  formatLookedUpListAsText,
  serializeLookedUpDetail,
  serializeLookedUpList,
} from '../voucher-lookup-output';
import { lookupDetailForCommand, openVoucherQuery, requestedPointOfSale, warnLocalLookup } from '../voucher-query';
import type { VoucherQueryOptions } from '../voucher-query-options';

export type RecentVouchersOptions = VoucherQueryOptions & { readonly cantidad?: number };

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

export async function listRecentVouchers(
  shortcut: string,
  options: RecentVouchersOptions,
  self: Command,
): Promise<void> {
  const voucher = resolveRequestedVoucher(shortcut);

  validateVoucherQuantity(options.cantidad);

  // El último número va siempre a ARCA: se abre la conexión (con el aviso del certificado) antes de todo.
  const { runtime, source: opened } = openVoucherQuery(self, voucher);
  const source = sourceOfIssued(opened, runtime.config);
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
    text: () => formatLookedUpListAsText(list, runtime.config.emisor.facturaA),
  });

  await warnUnreadableInJson(runtime, list);
  await warnLocalLookup(runtime, list);
}

export async function showVoucher(
  shortcut: string,
  rawNumber: string,
  options: VoucherQueryOptions,
  self: Command,
): Promise<void> {
  const voucher = resolveRequestedVoucher(shortcut);
  const number = parseQueriedNumber(rawNumber);
  const { countryNames, detail: detailed, local } = await lookupDetailForCommand(self, options, { number, voucher });

  writeQueryOutput(local, {
    json: () => serializeLookedUpDetail(detailed),
    text: () =>
      formatLookedUpDetailAsText(detailed, {
        countryName: detailed.service === 'wsfex' ? countryNames?.get(detailed.voucher.destinationCountry) : undefined,
      }),
  });

  await warnLocalLookup(local, detailed);
}
