import { writeTerminalError, writeTerminalOutput } from '../../ui';
import { isOutputLost, settleOutput } from '../closed-output';
import { formatCliError } from '../error-output';
import { ReportedError } from '../reported-error';

/**
 * Un error con el que el asistente sigue. Va a stderr y, si ahi se pierde (se sabe un turno despues), a stdout. Uno que
 * ya se mostro no se repite.
 */
export async function showAssistantError(error: unknown): Promise<void> {
  if (error instanceof ReportedError) {
    return;
  }

  if (!isOutputLost('stderr')) {
    writeTerminalError(() => formatCliError(error));
    await settleOutput('stderr');
  }

  if (isOutputLost('stderr')) {
    writeTerminalOutput(formatCliError(error));
  }
}
