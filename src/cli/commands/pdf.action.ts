import type { Command } from 'commander';

import { formatPdfStatusAsText, serializePdfStatus } from '../../modules/pdf/pdf.presenter';
import { readOldPdfPlugin, removeOldPdfPlugin } from '../../services/pdf/old-pdf-plugin';
import { pdfRendererVersion } from '../../services/pdf/pdf-renderer';
import { noticePanel } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { oldPdfPluginPath, withConfigService } from '../config-service';
import { resolveOutputJson } from '../output-json';

const createContext = (command: Command) =>
  withConfigService((service) => {
    const config = service.getConfig();

    return {
      browserKey: config.pdfNavegador !== undefined,
      json: resolveOutputJson(command, config),
      path: oldPdfPluginPath(service),
    };
  });

export function printStatus(command: Command, notices: readonly string[] = []): void {
  const { browserKey, json, path } = createContext(command);
  const status = { browserKey, oldPlugin: readOldPdfPlugin(path), version: pdfRendererVersion() };

  writeCommandOutput(json, {
    json: () => serializePdfStatus(status, notices),
    text: () => formatPdfStatusAsText(status, notices),
  });
}

export function uninstallPlugin(command: Command): void {
  const { json, path } = createContext(command);

  removeOldPdfPlugin(path);

  writeCommandOutput(json, {
    json: () => ({ desinstalado: true, ruta: path }),
    text: () => noticePanel('Plugin de PDF desinstalado. Los PDF se siguen generando sin él.', 'success'),
  });
}
