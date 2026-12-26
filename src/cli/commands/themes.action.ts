import type { Command } from 'commander';

import { formatConfigChangeWarnings } from '../../modules/config/config.presenter';
import { requireThemeName, themeBackgroundWarning } from '../../modules/config/theme-name';
import { attentionNoticesPanel, noticePanel, writeTerminalError, writeTerminalOutput } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { resolveOutputJson } from '../output-json';
import { saveTheme } from '../save-theme';
import { currentThemeName } from '../theme';
import { formatThemeSample, formatThemesAsText, serializeThemes, terminalPaletteNotices } from '../themes-output';

export function listThemes(command: Command): void {
  const inUse = currentThemeName();

  writeCommandOutput(resolveOutputJson(command), {
    json: () => serializeThemes(inUse),
    text: () => formatThemesAsText(inUse),
  });
}

const noticesPanels = (notices: readonly string[]) =>
  notices.length > 0 ? [attentionNoticesPanel('Avisos', notices)] : [];

export function tryTheme(value: string): void {
  const name = requireThemeName(value);
  const warning = themeBackgroundWarning(name);

  writeTerminalOutput(
    [
      formatThemeSample(name),
      noticePanel(`No se guardó nada. Para usarlo: \`arcli temas usar ${name}\`.`, 'muted'),
      ...noticesPanels([...(warning ? [warning] : []), ...terminalPaletteNotices()]),
    ].join('\n\n'),
  );
}

export function useTheme(value: string, command: Command): void {
  const { config, name, pending, warnings } = saveTheme(value);
  const json = resolveOutputJson(command, config);

  writeCommandOutput(json, {
    json: () => {
      const notices = [...(warnings ?? []), ...(pending?.warnings ?? [])];

      return { tema: name, ...(notices.length > 0 ? { avisos: notices } : {}) };
    },
    text: () =>
      [noticePanel(`Tema ${name} guardado.`, 'success'), ...noticesPanels(terminalPaletteNotices())].join('\n\n'),
  });

  if (!json) {
    const notices = formatConfigChangeWarnings(pending, warnings);

    if (notices) {
      writeTerminalError(() => notices);
    }
  }
}
