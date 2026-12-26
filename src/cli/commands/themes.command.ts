import type { Command } from 'commander';

import { registerJsonOption } from '../global-options';
import { configureSpanishHelp, createThemesHelp } from '../help';

export function registerThemesCommand(program: Command): void {
  const themesCommand = registerJsonOption(
    program.command('temas').description('ver los temas de colores, probarlos y elegir uno'),
  )
    .addHelpText('after', createThemesHelp())
    .action(async (_options: unknown, command: Command) => (await import('./themes.action')).listThemes(command));

  configureSpanishHelp(themesCommand);

  const tryCommand = themesCommand
    .command('probar')
    .argument('<tema>', 'el nombre del tema, como sale en `arcli temas`')
    .description('ver pantallas de ejemplo con un tema, sin guardarlo')
    .action(async (name: string) => (await import('./themes.action')).tryTheme(name));

  configureSpanishHelp(tryCommand);

  const useCommand = registerJsonOption(
    themesCommand
      .command('usar')
      .argument('<tema>', 'el nombre del tema, como sale en `arcli temas`')
      .description('elegir el tema de colores y guardarlo'),
  ).action(async (name: string, _options: unknown, command: Command) =>
    (await import('./themes.action')).useTheme(name, command),
  );

  configureSpanishHelp(useCommand);
}
