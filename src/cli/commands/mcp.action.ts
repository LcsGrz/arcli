import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { MCP_GUIDE_URL } from '../../lib/links';
import { runNodeScript } from '../../services/process/run-node-script';
import { noticePanel, writeTerminalError } from '../../ui';
import { issuerEnvironment } from '../config-service';
import { forwardDebug, withDebugFlag } from '../debug';
import { createMcpServer } from '../mcp/mcp-server';

/** Las que mandan los programas de IA al cerrarse. Cerrar la entrada también termina, sin señal. */
const CLOSING_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/**
 * Atiende hasta que el programa de IA cierra la conexión. stdout es solo del protocolo: lo que haya que decirle a la
 * persona va a stderr.
 */
export function serveMcp(): void {
  const script = process.argv[1] ?? '';

  // Deja elegido el CUIT en uso: vale para lo que no elija otro, hasta que se cierre.
  issuerEnvironment();

  const connection = serveStdio(() =>
    createMcpServer(async (args, signal, environment) =>
      forwardDebug(await runNodeScript(script, withDebugFlag(args), signal, environment)),
    ),
  );

  // Cerrar corta los comandos en curso; el proceso termina solo cuando ya no queda ninguno.
  for (const signal of CLOSING_SIGNALS) {
    process.once(signal, () => void connection.close());
  }

  if (process.stdin.isTTY) {
    writeTerminalError(() =>
      noticePanel(
        `Este comando lo abre tu programa de IA, no se usa a mano. Para salir, Ctrl+C. Cómo conectarlo: ${MCP_GUIDE_URL}`,
      ),
    );
  }
}
