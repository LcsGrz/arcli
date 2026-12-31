import type { Command } from 'commander';

import { registerJsonOption } from '../global-options';
import { configureSpanishHelp, createConfigAddAccountHelp, createConfigHelp, createConfigSetHelp } from '../help';

import type { AddAccountOptions } from './config.action';

export function registerConfigCommand(program: Command): void {
  const configCommand = program
    .command('config')
    .description('guardar valores por defecto y credenciales, y revisar si el CLI está listo para emitir');

  configureSpanishHelp(configCommand);

  registerJsonOption(configCommand).action(async (_options: unknown, command: Command) =>
    (await import('./config.action')).showConfig(command),
  );

  configCommand.addHelpText('after', createConfigHelp());

  const revisarCommand = configCommand
    .command('revisar')
    .description('revisar configuración, valores por defecto, credenciales y validación de cada entorno')
    .action(async (_options: unknown, command: Command) => (await import('./config.action')).reviewConfig(command));
  registerJsonOption(revisarCommand);
  configureSpanishHelp(revisarCommand);

  const rutaCommand = registerJsonOption(
    configCommand.command('ruta').description('mostrar la ruta del archivo de configuración'),
  ).action(async (_options: unknown, command: Command) => (await import('./config.action')).showConfigPath(command));
  configureSpanishHelp(rutaCommand);

  const establecerCommand = configCommand
    .command('establecer')
    .description('guardar un valor de configuración')
    .argument('<clave>', 'clave pública de configuración')
    .argument('<valor>', 'valor a guardar; en `cuenta`, el CBU o el nombre de una guardada para usarla por defecto')
    .argument(
      '[alias]',
      'solo en `cuenta` con un CBU: el alias del CBU; sin él, si ese CBU ya estaba guardado, se le borra el alias',
    )
    .allowExcessArguments()
    .addHelpText('after', createConfigSetHelp())
    .action(async (key: string, value: string, alias: string | undefined, _options: unknown, command: Command) =>
      (await import('./config.action')).setConfigValue(key, value, alias, command),
    );
  registerJsonOption(establecerCommand);
  configureSpanishHelp(establecerCommand);

  const eliminarCommand = configCommand
    .command('eliminar')
    .description('eliminar un valor de configuración')
    .argument('<clave>', 'clave pública de configuración')
    .argument(
      '[cuenta]',
      'solo en `cuenta`: el nombre o el CBU de la que se borra; con una sola guardada, no hace falta',
    )
    .action(async (key: string, account: string | undefined, _options: unknown, command: Command) =>
      (await import('./config.action')).unsetConfigValue(key, account, command),
    );
  registerJsonOption(eliminarCommand);
  configureSpanishHelp(eliminarCommand);

  const agregarCommand = configCommand.command('agregar').description('sumar un valor a una lista de la configuración');

  configureSpanishHelp(agregarCommand);

  const agregarCuentaCommand = agregarCommand
    .command('cuenta')
    .description('guardar otra cuenta bancaria (CBU y alias) para la FCE, sin borrar las guardadas')
    .argument('<cbu>', 'el CBU, de 22 dígitos')
    .argument('[alias]', 'el alias del CBU, si lo tiene')
    .option('--nombre <nombre>', 'un nombre corto para elegirla; sin él, cuenta-<últimos 4 dígitos>')
    .option('--predeterminada', 'usarla por defecto; la primera que se guarda ya lo es')
    .addHelpText('after', createConfigAddAccountHelp())
    .action(async (cbu: string, alias: string | undefined, options: AddAccountOptions, command: Command) =>
      (await import('./config.action')).addAccount(cbu, alias, options, command),
    );
  registerJsonOption(agregarCuentaCommand);
  configureSpanishHelp(agregarCuentaCommand);
}
