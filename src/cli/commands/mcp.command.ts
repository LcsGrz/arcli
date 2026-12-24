import type { Command } from 'commander';

import { configureSpanishHelp, createMcpHelp } from '../help';

/** `arcli mcp`: lo abre un programa de IA y le habla por la entrada y la salida (MCP). No emite, y lo que guarda lo confirma la persona. */
export function registerMcpCommand(program: Command): void {
  const command = program
    .command('mcp')
    .description('conectar ARCLI con Claude u otro programa de IA, para consultar, importar y cargar clientes')
    .addHelpText('after', createMcpHelp());

  configureSpanishHelp(command);

  command.action(async () => (await import('./mcp.action')).serveMcp());
}
