import type { Command } from 'commander';

import { configFilePath } from '../../modules/config/config-store';
import {
  formatDesktopShortcutAsText,
  serializeDesktopShortcut,
} from '../../modules/desktop-shortcut/desktop-shortcut.presenter';
import { createDesktopShortcut, currentDesktopShortcutEnvironment } from '../../modules/desktop-shortcut/installer';
import { installedArcli } from '../../services/process/installed-arcli';
import { runCommand } from '../../services/process/run-command';
import { writeCommandOutput } from '../command-output';
import { withConfigService } from '../config-service';
import { dataDirectory } from '../data-directory';
import { resolveOutputJson } from '../output-json';

export function createShortcut(folder: string | undefined, self: Command): void {
  const json = withConfigService((service) => resolveOutputJson(self, service.getConfig()));
  const result = createDesktopShortcut(
    folder,
    currentDesktopShortcutEnvironment(configFilePath(dataDirectory()), { ...installedArcli(), run: runCommand }),
  );

  writeCommandOutput(json, {
    json: () => serializeDesktopShortcut(result),
    text: () => formatDesktopShortcutAsText(result),
  });
}
