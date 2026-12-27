import type { Command } from 'commander';

import { registerEnvironmentOptions, registerJsonOption } from '../global-options';
import { configureSpanishHelp } from '../help';
import {
  createActivateScheduledHelp,
  createCancelScheduledHelp,
  createDeactivateScheduledHelp,
  createRunScheduledHelp,
  createScheduledHelp,
  createViewScheduledHelp,
} from '../scheduled-help';

const ID_ARGUMENT = 'el id de `arcli programadas`, entero o su principio';

export function registerScheduledCommand(program: Command): void {
  const scheduledCommand = registerJsonOption(
    registerEnvironmentOptions(
      program
        .command('programadas')
        .description(
          'los comprobantes programados con --programar, de todos tus CUIT: verlos, cancelarlos o emitirlos',
        ),
    ),
  )
    .addHelpText('after', createScheduledHelp())
    .action(async (_options: unknown, command: Command) => (await import('./scheduled.action')).listScheduled(command));

  configureSpanishHelp(scheduledCommand);

  const viewCommand = registerJsonOption(
    registerEnvironmentOptions(
      scheduledCommand
        .command('ver')
        .argument('<id>', ID_ARGUMENT)
        .description('ver un comprobante programado, con lo que se va a emitir'),
    ),
  )
    .addHelpText('after', createViewScheduledHelp())
    .action(async (id: string, _options: unknown, command: Command) =>
      (await import('./scheduled.action')).viewScheduled(id, command),
    );

  configureSpanishHelp(viewCommand);

  const cancelCommand = registerJsonOption(
    registerEnvironmentOptions(
      scheduledCommand
        .command('cancelar')
        .argument('<id>', ID_ARGUMENT)
        .description('cancelar un comprobante programado, para que no se emita'),
    ),
  )
    .option('--confirmar', 'cancelar sin preguntar (sin terminal o con --json, hace falta)')
    .addHelpText('after', createCancelScheduledHelp())
    .action(async (id: string, options: { readonly confirmar?: boolean }, command: Command) =>
      (await import('./scheduled.action')).cancelScheduled(id, options.confirmar === true, command),
    );

  configureSpanishHelp(cancelCommand);

  const runCommand = registerJsonOption(
    registerEnvironmentOptions(
      scheduledCommand.command('correr').description('emitir en ARCA los que tocan hoy, sin volver a preguntar'),
    ),
  )
    .addHelpText('after', createRunScheduledHelp())
    .action(async (_options: unknown, command: Command) =>
      (await import('./scheduled-run.action')).runScheduled(command),
    );

  configureSpanishHelp(runCommand);

  const activateCommand = registerJsonOption(
    scheduledCommand
      .command('activar')
      .description('dejar una tarea en esta computadora que emite cada uno el día que toca'),
  )
    .option('--confirmar', 'activarlo sin preguntar (sin terminal o con --json, hace falta)')
    .addHelpText('after', createActivateScheduledHelp())
    .action(async (options: { readonly confirmar?: boolean }, command: Command) => {
      // Se cargan al correrlo: la salida trae consigo la config y lo guardado.
      const { resolveOutputJson } = await import('../output-json');

      await (
        await import('./scheduled-task.action')
      ).activateScheduledTask(options.confirmar === true, resolveOutputJson(command));
    });

  configureSpanishHelp(activateCommand);

  const deactivateCommand = registerJsonOption(
    scheduledCommand.command('desactivar').description('sacar esa tarea; los programados quedan guardados'),
  )
    .addHelpText('after', createDeactivateScheduledHelp())
    .action(async (_options: unknown, command: Command) => {
      const { resolveOutputJson } = await import('../output-json');

      await (await import('./scheduled-task.action')).deactivateScheduledTask(resolveOutputJson(command));
    });

  configureSpanishHelp(deactivateCommand);
}
