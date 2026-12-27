import type { Command } from 'commander';

import { configureSpanishHelp, createMcpHelp } from '../help';

/** `arcli mcp`: lo abre un programa de IA y le habla por la entrada y la salida (MCP). Lo que emite o guarda lo confirma la persona. */
export function registerMcpCommand(program: Command): void {
  const command = program
    .command('mcp')
    .description(
      'conectar ARCLI con Claude u otro programa de IA, para consultar, emitir, importar y cargar clientes e ítems',
    )
    // Los de más se miran abajo: la app de ChatGPT guarda un renglón en blanco del formulario como un argumento vacío.
    .allowExcessArguments()
    .addHelpText('after', createMcpHelp());

  configureSpanishHelp(command);

  command.action(async () => {
    const excess = command.args.filter((arg) => arg.trim());

    if (excess.length > 0) {
      command.error(
        `error: too many arguments for 'mcp'. Expected 0 arguments but got ${excess.length}: ${excess.join(', ')}.`,
        { code: 'commander.excessArguments' },
      );
    }

    (await import('./mcp.action')).serveMcp();
  });
}
