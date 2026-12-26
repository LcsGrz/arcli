import type { Command } from 'commander';

import { registerJsonOption } from '../global-options';
import { configureSpanishHelp } from '../help';
import { pathOption } from '../option-parsers';

export function registerDesktopShortcutCommand(program: Command): void {
  const command = registerJsonOption(
    program
      .command('acceso-directo')
      .description('crear un acceso directo con ícono para abrir ARCLI con doble clic')
      .argument('[ruta]', 'carpeta donde crearlo; por defecto, el escritorio', pathOption),
  ).action(async (folder: string | undefined, _options: unknown, self: Command) =>
    (await import('./desktop-shortcut.action')).createShortcut(folder, self),
  );

  configureSpanishHelp(command);
}
