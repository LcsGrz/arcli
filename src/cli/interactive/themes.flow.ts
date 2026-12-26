import { THEME_NAMES } from '../../lib/themes/themes';
import { formatConfigChangeWarnings } from '../../modules/config/config.presenter';
import { isEquivalentCommandShown } from '../../modules/config/config.schemas';
import { BACK } from '../../modules/interactive/wizard';
import { noticePanel, uiSymbol, writeTerminalOutput } from '../../ui';
import { saveTheme } from '../save-theme';
import { currentThemeName } from '../theme';
import { describeTheme, formatThemeSample, terminalPaletteNotices } from '../themes-output';

import { equivalentCommandPanel } from './equivalent-command-panel';
import { chooseStep, confirm, fitPageSize } from './prompts';

/**
 * Configuración > Temas de colores: como `arcli temas`, `temas probar` y `temas usar`. Se elige uno, se ven las pantallas
 * de ejemplo y se guarda o se sigue mirando.
 */
export async function runThemesMenu(): Promise<void> {
  let last = currentThemeName();

  for (const notice of terminalPaletteNotices()) {
    writeTerminalOutput(noticePanel(notice, 'muted'));
  }

  for (;;) {
    const inUse = currentThemeName();
    const choices = THEME_NAMES.map((name) => {
      const { author, label } = describeTheme(name);
      const mark = name === inUse ? ` ${uiSymbol('separator')} en uso` : '';

      return { description: `Fondo: ${label}. De ${author}`, name: `${name}${mark}`, short: name, value: name };
    });
    const name = await chooseStep<string>('¿Qué tema miramos?', choices, last, fitPageSize(choices.length));

    if (name === BACK) {
      return;
    }

    last = name;
    writeTerminalOutput(formatThemeSample(name));

    if (name === inUse) {
      writeTerminalOutput(noticePanel(`\`${name}\` es el que estás usando.`, 'muted'));
      continue;
    }

    if (!(await confirm(`¿Usamos ${name}?`, 'Sí, usarlo', 'Ver otro'))) {
      continue;
    }

    const { config, pending, warnings } = saveTheme(name);

    writeTerminalOutput(noticePanel(`Tema ${name} guardado.`, 'success'));

    const notices = formatConfigChangeWarnings(pending, warnings);

    if (notices) {
      writeTerminalOutput(notices);
    }

    if (isEquivalentCommandShown(config)) {
      writeTerminalOutput(equivalentCommandPanel(`arcli temas usar ${name}`));
    }

    return;
  }
}
