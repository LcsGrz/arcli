import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createVoucherCheckHelp } from '../help';
import { amountOption, cuitOption } from '../option-parsers';

import type { VoucherCheckOptions } from './voucher-check.action';

export function registerVoucherCheckCommand(program: Command): void {
  const command = program
    .command('constatar')
    .argument('[tipo]', 'atajo del comprobante (fa, fb, nca…) o su código de ARCA (1, 6, 51…)')
    .argument('[comprobante]', 'punto de venta y número, como 3-1234 o 00003-00001234')
    .description('constatar en ARCA un comprobante recibido: que exista y coincida con lo que se te entregó')
    .option('--emisor <cuit>', 'CUIT de quien emitió el comprobante', cuitOption('--emisor'))
    .option(
      '-f, --fecha <fecha>',
      'fecha del comprobante; acepta D, D/M, D/M/YY o D/M/YYYY con - o /, hoy, ayer, mañana, +N o -N (días desde hoy)',
    )
    .option(
      '-m, --monto <numero>',
      'importe total del comprobante, por ejemplo 15000 o "1.500,50" (puede ser 0)',
      amountOption('--monto', undefined, { allowZero: true }),
    )
    .option('--cae <codigo>', 'CAE del comprobante (14 dígitos)')
    .option('--caea <codigo>', 'CAEA del comprobante (14 dígitos)')
    .option('--cuit <numero>', 'CUIT del receptor; obligatorio en A y FCE', cuitOption('--cuit'))
    .option('--cuil <numero>', 'CUIL del receptor', cuitOption('--cuil'))
    .option('--dni <numero>', 'DNI del receptor')
    .option('--qr <url>', 'la dirección del QR del comprobante, en vez de los datos')
    .addHelpText('after', createVoucherCheckHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(
    async (kind: string | undefined, voucher: string | undefined, options: VoucherCheckOptions, self: Command) =>
      (await import('./voucher-check.action')).checkReceivedVoucher(kind, voucher, options, self),
  );
}
