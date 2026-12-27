import type { Command } from 'commander';

import { ALL_HABITUAL_KEYS, HABITUAL_FLAGS } from '../../modules/clients/client-habitual';
import { CLEARABLE_CLIENT_FIELDS } from '../../modules/clients/client-input';
import {
  createClientsAddHelp,
  createClientsEditHelp,
  createClientsHelp,
  createClientsRemoveHelp,
} from '../clients-help';
import { type ExportOptions, registerExportOptions, rejectExportInSubcommands } from '../export-options';
import { registerEnvironmentOptions, registerJsonOption } from '../global-options';
import { configureSpanishHelp } from '../help';

import { CLEAR_DESCRIPTIONS, clearFlagWord, registerClientDataOptions } from './clients.command.options';
import type { OptionValues } from './option-values';

const CLIENT_ARGUMENT = 'el cliente: su alias, su documento (con o sin guiones) o su id';

export function registerClientsCommand(program: Command): void {
  const clientsCommand = registerJsonOption(
    registerExportOptions(
      program
        .command('clientes')
        .argument('[texto]', 'buscar por razón social, nombre de fantasía, alias, documento o email')
        .description('la agenda de clientes de esta computadora: listar, ver, agregar, editar, eliminar y exportar'),
    ),
  )
    .addHelpText('after', createClientsHelp())
    .action(async (text: string | undefined, options: ExportOptions, command: Command) =>
      (await import('./clients.action')).listClients(text, options, command),
    );

  configureSpanishHelp(clientsCommand);
  rejectExportInSubcommands(clientsCommand);

  const viewCommand = registerJsonOption(
    registerEnvironmentOptions(
      clientsCommand
        .command('ver')
        .argument('<cliente>', CLIENT_ARGUMENT)
        .description('la ficha de un cliente, con sus últimos comprobantes guardados en esta computadora'),
    ),
  ).action(async (ref: string, _options: unknown, command: Command) =>
    (await import('./clients.action')).viewClient(ref, command),
  );

  configureSpanishHelp(viewCommand);

  const addCommand = registerJsonOption(
    registerEnvironmentOptions(
      registerClientDataOptions(
        clientsCommand
          .command('agregar')
          .description('guardar un cliente; con --cuit, completa desde el padrón lo que falte (en producción)'),
        'agregar',
      ),
    ),
  )
    .addHelpText('after', createClientsAddHelp())
    .action(async (options: OptionValues, command: Command) =>
      (await import('./clients.action')).addClientCommand(options, command),
    );

  configureSpanishHelp(addCommand);

  addCommand.option('--sin-padron', 'no completar desde el padrón de ARCA');

  const editCommand = registerClientDataOptions(
    clientsCommand
      .command('editar')
      .argument('<cliente>', CLIENT_ARGUMENT)
      .description('cambiar solo los datos que pases; --sin-<dato> lo vacía'),
    'editar',
  ).option('--padron', 'volver a completar desde el padrón razón social, condición de IVA y domicilio');

  for (const field of CLEARABLE_CLIENT_FIELDS) {
    editCommand.option(`--sin-${clearFlagWord(field)}`, CLEAR_DESCRIPTIONS[field]);
  }

  for (const key of ALL_HABITUAL_KEYS) {
    editCommand.option(`--sin-${HABITUAL_FLAGS[key].slice(2)}`, `sacarle el valor habitual de ${HABITUAL_FLAGS[key]}`);
  }

  registerJsonOption(registerEnvironmentOptions(editCommand))
    .addHelpText('after', createClientsEditHelp())
    .action(async (ref: string, options: OptionValues, command: Command) =>
      (await import('./clients.action')).editClientCommand(ref, options, command),
    );

  configureSpanishHelp(editCommand);

  const removeCommand = registerJsonOption(
    clientsCommand
      .command('eliminar')
      .argument('<cliente>', CLIENT_ARGUMENT)
      .description('eliminar un cliente: se vacían sus datos; lo emitido no cambia'),
  )
    .option('--confirmar', 'eliminar sin preguntar (sin terminal o con --json, hace falta)')
    .addHelpText('after', createClientsRemoveHelp())
    .action(async (ref: string, options: OptionValues, command: Command) =>
      (await import('./clients.action')).removeClientCommand(ref, options, command),
    );

  configureSpanishHelp(removeCommand);
}
