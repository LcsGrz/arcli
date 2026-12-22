import { Command } from 'commander';

import { formatPdfPluginStatusAsText, serializePdfPluginStatus } from '../../modules/pdf/pdf.presenter';
import type { PdfPlugin } from '../../services/pdf/pdf-plugin';
import { noticePanel } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { openPdfPlugin, withConfigService } from '../config-service';
import { registerJsonOption, resolveOutputJson } from '../global-options';
import { configureSpanishHelp } from '../help';
import { startSpinner } from '../spinner';

import { registerPdfGenerateCommand } from './pdf-generate.command';

interface PdfContext {
  readonly json: boolean;
  readonly plugin: PdfPlugin;
}

function createContext(command: Command): PdfContext {
  return withConfigService((service) => {
    const config = service.getConfig();

    return {
      json: resolveOutputJson(command, config),
      plugin: openPdfPlugin(service, config.pdfNavegador),
    };
  });
}

function printStatus({ json, plugin }: PdfContext, title?: string): void {
  const status = plugin.getStatus();

  writeCommandOutput(json, {
    json: () => serializePdfPluginStatus(status),
    text: () => formatPdfPluginStatusAsText(status, title),
  });
}

export function registerPdfCommand(program: Command): void {
  const pdfCommand = registerJsonOption(
    program
      .command('pdf')
      .description('generar el PDF de un comprobante ya emitido, e instalar o revisar el plugin que los genera'),
  ).action((_options: unknown, command: Command) => printStatus(createContext(command)));

  configureSpanishHelp(pdfCommand);

  const estadoCommand = registerJsonOption(
    pdfCommand.command('estado').description('mostrar si el plugin está instalado, su versión y el navegador que usa'),
  ).action((_options: unknown, command: Command) => printStatus(createContext(command)));
  configureSpanishHelp(estadoCommand);

  registerPdfGenerateCommand(pdfCommand);

  // Pedir el comando ya es la confirmacion: no se vuelve a preguntar, asi tambien sirve en scripts.
  const instalarCommand = registerJsonOption(
    pdfCommand
      .command('instalar')
      .description('descargar el plugin de PDF (~160 MB, o ~360 MB si no hay Chrome instalado)'),
  ).action(async (_options: unknown, command: Command) => {
    const context = createContext(command);
    const { json, plugin } = context;
    const spinner = json ? null : startSpinner('Instalando el plugin de PDF...');

    try {
      await plugin.install((message) => {
        if (spinner) {
          spinner.text = message;
        }
      });
    } finally {
      spinner?.stop();
    }

    printStatus(context, 'Plugin de PDF instalado');
  });
  configureSpanishHelp(instalarCommand);

  const desinstalarCommand = registerJsonOption(
    pdfCommand.command('desinstalar').description('borrar el plugin de PDF y el navegador que haya descargado'),
  ).action((_options: unknown, command: Command) => {
    const { json, plugin } = createContext(command);

    plugin.uninstall();

    writeCommandOutput(json, {
      json: () => ({ desinstalado: true, ruta: plugin.getStatus().path }),
      text: () => noticePanel('Plugin de PDF desinstalado.', 'success'),
    });
  });
  configureSpanishHelp(desinstalarCommand);
}
