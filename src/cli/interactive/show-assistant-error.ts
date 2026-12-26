import { debugError } from '../../lib/debug/debug-error';
import { writeTerminalError, writeTerminalOutput } from '../../ui';
import { isOutputLost, settleOutput } from '../closed-output';
import { formatCliError } from '../error-output';
import { ResentSignalError } from '../interruption';
import { isPromptCancellation } from '../prompt-cancellation';
import { ReportedError } from '../reported-error';

/** El panel de un error, que con `--debug` además queda anotado: todo error que muestra el asistente sale de acá. */
function loggedErrorPanel(error: unknown): string {
  debugError(error);

  return formatCliError(error);
}

/** Un error en medio de un paso, por stdout y donde va lo demás del paso. */
export const showStepError = (error: unknown): void => writeTerminalOutput(loggedErrorPanel(error));

/**
 * Un error con el que el asistente sigue. Va a stderr y, si ahi se pierde (se sabe un turno despues), a stdout. Uno que
 * ya se mostro no se repite.
 */
export async function showAssistantError(error: unknown): Promise<void> {
  if (error instanceof ReportedError) {
    debugError(error);

    return;
  }

  if (!isOutputLost('stderr')) {
    writeTerminalError(() => loggedErrorPanel(error));
    await settleOutput('stderr');
  }

  if (isOutputLost('stderr')) {
    showStepError(error);
  }
}

/**
 * Corre `run` y, si falla, muestra el error y sigue con lo que ya estaba en pantalla. Cancelar una pregunta y la segunda
 * señal pasan de largo. Devuelve si falló.
 */
export async function showingErrors(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();

    return false;
  } catch (error) {
    if (isPromptCancellation(error) || error instanceof ResentSignalError) {
      throw error;
    }

    await showAssistantError(error);

    return true;
  }
}
