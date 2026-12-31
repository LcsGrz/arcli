import type { Command } from 'commander';

import {
  formatDesktopShortcutAsText,
  serializeDesktopShortcut,
} from '../../modules/desktop-shortcut/desktop-shortcut.presenter';
import { createDesktopShortcut, currentDesktopShortcutEnvironment } from '../../modules/desktop-shortcut/installer';
import { writeCommandOutput } from '../command-output';
import { withConfigService } from '../config-service';
import { resolveOutputJson } from '../output-json';

export function createShortcut(folder: string | undefined, self: Command): void {
  const { configPath, json } = withConfigService((service) => ({
    configPath: service.getPath(),
    json: resolveOutputJson(self, service.getConfig()),
  }));

  const result = createDesktopShortcut(folder, currentDesktopShortcutEnvironment(configPath));

  writeCommandOutput(json, {
    json: () => serializeDesktopShortcut(result),
    text: () => formatDesktopShortcutAsText(result),
  });
}
