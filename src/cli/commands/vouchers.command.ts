import type { Command } from 'commander';

import { MAX_RECENT_VOUCHERS, RECENT_VOUCHERS_LIMIT } from '../../modules/vouchers/voucher-history';
import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createVoucherQueryHelp } from '../help';
import { integerOption } from '../option-parsers';
import { addPointOfSaleOptions, type VoucherQueryOptions } from '../voucher-query-options';

import type { RecentVouchersOptions } from './vouchers.action';

export function registerVoucherQueryCommands(program: Command): void {
  const recent = addPointOfSaleOptions(
    program
      .command('ultimos')
      .argument('<tipo>', 'atajo del comprobante (fb, fc, nca, fe…) o su código de ARCA (6, 11, 51…)')
      .description('listar los últimos comprobantes emitidos en ARCA')
      .option(
        '--cantidad <numero>',
        `cuántos comprobantes mostrar (1 a ${MAX_RECENT_VOUCHERS}; por defecto config.filasPorLista o ${RECENT_VOUCHERS_LIMIT})`,
        integerOption('--cantidad'),
      ),
  ).addHelpText('after', createVoucherQueryHelp());

  registerQueryOptions(recent);
  configureSpanishHelp(recent);

  recent.action(async (shortcut: string, options: RecentVouchersOptions, self: Command) =>
    (await import('./vouchers.action')).listRecentVouchers(shortcut, options, self),
  );

  const detail = addPointOfSaleOptions(
    program
      .command('consultar')
      .argument('<tipo>', 'atajo del comprobante (fb, fc, nca, fe…) o su código de ARCA (6, 11, 51…)')
      .argument('<numero>', 'número del comprobante')
      .description('ver el detalle de un comprobante emitido en ARCA'),
  ).addHelpText('after', createVoucherQueryHelp());

  registerQueryOptions(detail);
  configureSpanishHelp(detail);

  detail.action(async (shortcut: string, number: string, options: VoucherQueryOptions, self: Command) =>
    (await import('./vouchers.action')).showVoucher(shortcut, number, options, self),
  );
}
