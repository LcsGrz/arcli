import type { Command } from 'commander';

import { formatPdfStatusAsText, serializePdfStatus } from '../../modules/pdf/pdf.presenter';
import { readOldPdfPlugin, removeOldPdfPlugin } from '../../services/pdf/old-pdf-plugin';
import { pdfRendererVersion } from '../../services/pdf/pdf-renderer';
import { noticePanel } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { oldPdfPluginPath, withConfigService } from '../config-service';
import { registerJsonOption, resolveOutputJson } from '../global-options';
import { configureSpanishHelp } from '../help';

import { registerPdfGenerateCommand } from './pdf-generate.command';

const INSTALL_NOT_NEEDED = '`arcli pdf instalar` ya no hace falta: ARCLI genera los PDF sin instalar nada.';

const createContext = (command: Command) =>
  withConfigService((service) => {
    const config = service.getConfig();

    return {
      browserKey: config.pdfNavegador !== undefined,
      json: resolveOutputJson(command, config),
      path: oldPdfPluginPath(service),
    };
  });

function printStatus(command: Command, notices: readonly string[] = []): void {
  const { browserKey, json, path } = createContext(command);
  const status = { browserKey, oldPlugin: readOldPdfPlugin(path), version: pdfRendererVersion() };

  writeCommandOutput(json, {
    json: () => serializePdfStatus(status, notices),
    text: () => formatPdfStatusAsText(status, notices),
  });
}

export function registerPdfCommand(program: Command): void {
  const pdfCommand = registerJsonOption(
    program.command('pdf').description('generar el PDF de un comprobante ya emitido, sin instalar nada'),
  ).action((_options: unknown, command: Command) => printStatus(command));

  configureSpanishHelp(pdfCommand);

  const estadoCommand = registerJsonOption(
    pdfCommand
      .command('estado')
      .description('mostrar la versión que genera los PDF y si quedó el plugin de una versión anterior'),
  ).action((_options: unknown, command: Command) => printStatus(command));
  configureSpanishHelp(estadoCommand);

  registerPdfGenerateCommand(pdfCommand);

  // Deprecado hasta la 3.0: sigue saliendo con 0 para los scripts que lo corren antes de facturar.
  const instalarCommand = registerJsonOption(
    pdfCommand.command('instalar').description('ya no hace falta: los PDF salen sin instalar nada (deprecado)'),
  ).action((_options: unknown, command: Command) => printStatus(command, [INSTALL_NOT_NEEDED]));
  configureSpanishHelp(instalarCommand);

  const desinstalarCommand = registerJsonOption(
    pdfCommand
      .command('desinstalar')
      .description('borrar el plugin de PDF de una versión anterior y el navegador que haya descargado'),
  ).action((_options: unknown, command: Command) => {
    const { json, path } = createContext(command);

    removeOldPdfPlugin(path);

    writeCommandOutput(json, {
      json: () => ({ desinstalado: true, ruta: path }),
      text: () => noticePanel('Plugin de PDF desinstalado. Los PDF se siguen generando sin él.', 'success'),
    });
  });
  configureSpanishHelp(desinstalarCommand);
}
