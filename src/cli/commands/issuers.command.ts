import type { Command } from 'commander';

import { registerJsonOption } from '../global-options';
import { configureSpanishHelp, createIssuersHelp } from '../help';

import type { AddIssuerOptions, IssuerAliasOptions, RemoveIssuerOptions } from './issuers.action';

const ISSUER_ARGUMENT = 'el alias o el CUIT, como sale en `arcli emisores`';

export function registerIssuersCommand(program: Command): void {
  const issuersCommand = registerJsonOption(
    program.command('emisores').description('ver tus CUIT, sumar otro y elegir con cuál facturar'),
  )
    .addHelpText('after', createIssuersHelp())
    .action(async (_options: unknown, command: Command) => (await import('./issuers.action')).listIssuers(command));

  configureSpanishHelp(issuersCommand);

  const addCommand = registerJsonOption(
    issuersCommand
      .command('agregar')
      .argument('<cuit>', 'el CUIT, con o sin guiones')
      .description('sumar un CUIT; si ya había estado, vuelve con lo que tenía guardado')
      .option('--alias <alias>', 'un nombre corto para elegirlo, como `estudio`')
      .option('--copiar-de <emisor>', 'copiar los clientes y los ítems de otro de tus CUIT (su alias o su CUIT)'),
  ).action(async (cuit: string, options: AddIssuerOptions, command: Command) =>
    (await import('./issuers.action')).addIssuerCommand(cuit, options, command),
  );

  configureSpanishHelp(addCommand);

  const useCommand = registerJsonOption(
    issuersCommand
      .command('usar')
      .argument('<emisor>', ISSUER_ARGUMENT)
      .description('elegir con cuál facturar de ahora en más; lo que ya está abierto sigue con el anterior'),
  ).action(async (ref: string, _options: unknown, command: Command) =>
    (await import('./issuers.action')).useIssuerCommand(ref, command),
  );

  configureSpanishHelp(useCommand);

  const aliasCommand = registerJsonOption(
    issuersCommand
      .command('alias')
      .argument('<emisor>', ISSUER_ARGUMENT)
      .argument('[alias]', 'el nombre corto nuevo, como `estudio`')
      .description('ponerle, cambiarle o sacarle el alias a uno de tus CUIT')
      .option('--sin-alias', 'sacarle el que tiene (se lo elige por su CUIT)'),
  ).action(async (ref: string, alias: string | undefined, options: IssuerAliasOptions, command: Command) =>
    (await import('./issuers.action')).issuerAliasCommand(ref, alias, options, command),
  );

  configureSpanishHelp(aliasCommand);

  const viewCommand = registerJsonOption(
    issuersCommand
      .command('ver')
      .argument('[emisor]', `${ISSUER_ARGUMENT}; sin él, el que está en uso`)
      .description('ver qué tiene guardado un CUIT y qué le falta para facturar'),
  ).action(async (ref: string | undefined, _options: unknown, command: Command) =>
    (await import('./issuers.action')).viewIssuer(ref, command),
  );

  configureSpanishHelp(viewCommand);

  const removeCommand = registerJsonOption(
    issuersCommand
      .command('eliminar')
      .argument('<emisor>', ISSUER_ARGUMENT)
      .description('sacar un CUIT, con sus datos o conservándolos; sin flag, pregunta')
      .option('--conservar-datos', 'sacarlo de la lista y dejar guardado todo lo suyo')
      .option(
        '--con-datos',
        'borrar también sus comprobantes, clientes, ítems, certificados y claves; pide escribir el CUIT y no se puede deshacer',
      ),
  ).action(async (ref: string, options: RemoveIssuerOptions, command: Command) =>
    (await import('./issuers.action')).removeIssuerCommand(ref, options, command),
  );

  configureSpanishHelp(removeCommand);
}
