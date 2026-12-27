import { Argument, type Command } from 'commander';

import type { VoucherShortcut } from '../../modules/catalog/voucher-kind.types';
import { VOUCHER_KIND_MAP, VOUCHER_SHORTCUTS } from '../../modules/catalog/voucher-kind-map';
import { configureSpanishHelp, createShortcutHelp } from '../help';
import { shortcutScope } from '../voucher-scope';

import { hideInapplicableBillingOptions, registerBillingCommandOptions } from './billing.command.options';

/** Lo que muestra `arcli mcp` en el cuadro antes de programar. Interno: no guarda ni emite. */
export const SHOW_SCHEDULED_COMMAND = '__mirar-programado';

export function registerBillingShortcutCommands(program: Command): void {
  for (const shortcut of VOUCHER_SHORTCUTS) {
    const definition = VOUCHER_KIND_MAP[shortcut];
    // Ocultos en la lista de comandos: la ayuda principal los muestra en una tabla por familia y letra.
    const command = program
      .command(shortcut, { hidden: true })
      .description(`${definition.displayName} por atajo, con ayuda guiada para previsualizar o emitir`);

    configureSpanishHelp(command);

    registerBillingCommandOptions(command);
    hideInapplicableBillingOptions(command, shortcutScope(definition));

    command.action(async () => (await import('./billing.command.shared')).executeBillingCommand(command, shortcut));

    command.addHelpText('after', createShortcutHelp(shortcut));
  }

  const showCommand = program
    .command(SHOW_SCHEDULED_COMMAND, { hidden: true })
    .addArgument(new Argument('<atajo>').choices(VOUCHER_SHORTCUTS))
    .description('interno: mostrar lo que quedaría con --programar, sin guardarlo');

  registerBillingCommandOptions(showCommand);
  showCommand.action(async (shortcut: VoucherShortcut) =>
    (await import('./billing.command.shared')).executeBillingCommand(showCommand, shortcut, {
      onlyShowsScheduled: true,
    }),
  );
}
