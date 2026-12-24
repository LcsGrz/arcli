import type { Command } from 'commander';

import { registerJsonOption } from '../global-options';
import { configureSpanishHelp, createEmailHelp } from '../help';

import type { TestEmailOptions } from './email.action';
import { registerEmailSendCommand } from './email-send.command';

export function registerEmailCommand(program: Command): void {
  const emailCommand = registerJsonOption(
    program.command('email').description('mandar por email un comprobante ya emitido, y configurar desde qué casilla'),
  )
    .addHelpText('after', createEmailHelp())
    .action(async (_options: unknown, command: Command) => (await import('./email.action')).showEmailStatus(command));
  configureSpanishHelp(emailCommand);

  const estadoCommand = registerJsonOption(
    emailCommand.command('estado').description('mostrar cómo está configurado el email y qué falta, sin conectarse'),
  ).action(async (_options: unknown, command: Command) => (await import('./email.action')).showEmailStatus(command));
  configureSpanishHelp(estadoCommand);

  const configurarCommand = registerJsonOption(
    emailCommand
      .command('configurar')
      .description('configurar el email paso a paso; pide la contraseña sin mostrarla (necesita una terminal)'),
  ).action(async (_options: unknown, command: Command) => (await import('./email.action')).configureEmail(command));
  configureSpanishHelp(configurarCommand);

  const probarCommand = registerJsonOption(
    emailCommand
      .command('probar')
      .description('mandar un email de prueba con lo configurado')
      .option('--email <direccion>', 'a quién mandarlo; sin esto, a tu remitente'),
  ).action(async (options: TestEmailOptions, command: Command) =>
    (await import('./email.action')).testEmail(options, command),
  );
  configureSpanishHelp(probarCommand);

  registerEmailSendCommand(emailCommand);
}
