import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp } from '../help';

export function registerParametersCommands(program: Command): void {
  const parameters = program
    .command('parametros')
    .argument('[tabla]', 'tabla a consultar; sin tabla lista las disponibles')
    .argument('[moneda]', 'solo para "cotizacion": código de moneda, por ejemplo USD')
    .description(
      'consultar tablas de ARCA: puntos de venta, tipos, alícuotas, monedas, cotización y las de exportación',
    );

  registerQueryOptions(parameters);
  configureSpanishHelp(parameters);

  parameters.action(async (table: string | undefined, currency: string | undefined, _options: unknown, self: Command) =>
    (await import('./parameters.action')).showParameters(table, currency, self),
  );

  const status = program
    .command('estado')
    .description('ver si ARCA responde y si el punto de venta configurado está habilitado');

  registerQueryOptions(status);
  configureSpanishHelp(status);

  status.action(async (_options: unknown, self: Command) => (await import('./parameters.action')).showStatus(self));
}
