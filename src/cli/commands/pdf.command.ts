import type { Command } from 'commander';

import { registerJsonOption } from '../global-options';
import { configureSpanishHelp } from '../help';

import { registerPdfGenerateCommand } from './pdf-generate.command';

const INSTALL_NOT_NEEDED = '`arcli pdf instalar` ya no hace falta: ARCLI genera los PDF sin instalar nada.';

export function registerPdfCommand(program: Command): void {
  const pdfCommand = registerJsonOption(
    program.command('pdf').description('generar el PDF de un comprobante ya emitido, sin instalar nada'),
  ).action(async (_options: unknown, command: Command) => (await import('./pdf.action')).printStatus(command));

  configureSpanishHelp(pdfCommand);

  const estadoCommand = registerJsonOption(
    pdfCommand
      .command('estado')
      .description('mostrar la versión que genera los PDF y si quedó el plugin de una versión anterior'),
  ).action(async (_options: unknown, command: Command) => (await import('./pdf.action')).printStatus(command));
  configureSpanishHelp(estadoCommand);

  registerPdfGenerateCommand(pdfCommand);

  // Deprecado hasta la 3.0: sigue saliendo con 0 para los scripts que lo corren antes de facturar.
  const instalarCommand = registerJsonOption(
    pdfCommand.command('instalar').description('ya no hace falta: los PDF salen sin instalar nada (deprecado)'),
  ).action(async (_options: unknown, command: Command) =>
    (await import('./pdf.action')).printStatus(command, [INSTALL_NOT_NEEDED]),
  );
  configureSpanishHelp(instalarCommand);

  const desinstalarCommand = registerJsonOption(
    pdfCommand
      .command('desinstalar')
      .description('borrar el plugin de PDF de una versión anterior y el navegador que haya descargado'),
  ).action(async (_options: unknown, command: Command) => (await import('./pdf.action')).uninstallPlugin(command));
  configureSpanishHelp(desinstalarCommand);
}
