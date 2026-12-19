import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import { explicitEnvironment } from '../../modules/config/arca-profile';
import { getGlobalOptions, registerEnvironmentOptions } from '../global-options';
import { configureSpanishHelp } from '../help';
import { runInteractiveMode } from '../interactive/interactive-mode';
import { withOutputGuard } from '../interactive/output-guard';

export function isInteractiveTerminal(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

export function registerInteractiveCommand(program: Command): void {
  const command = program
    .command('interactivo')
    .description('asistente paso a paso para emitir comprobantes; también se abre con `arcli` sin argumentos');

  // Solo el entorno: el asistente no tiene salida JSON ni respuesta bruta.
  registerEnvironmentOptions(command);
  configureSpanishHelp(command);

  command.action(async (_options: unknown, self: Command) => {
    // `--json` y `--bruto` se ignoran con un aviso: al asistente le llega solo el entorno. Los dos entornos juntos son el
    // mismo error de entrada que en los demás comandos, antes de pedir la terminal.
    const { produccion, testing } = getGlobalOptions(self);

    explicitEnvironment({ produccion, testing });

    if (!isInteractiveTerminal()) {
      throw new InputValidationError(
        'El modo interactivo necesita una terminal interactiva. Usá los comandos con flags.',
      );
    }

    await withOutputGuard(() => runInteractiveMode({ produccion, testing }));
  });
}
