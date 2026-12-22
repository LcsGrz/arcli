import type { EmissionChoice } from '../../modules/pdf/pdf-decision';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { EmissionCancelledError } from '../emission-cancelled';
import { NOTHING_EMITTED_NOTICE } from '../emission-texts';
import { askEmission } from '../interactive/emission-prompt';
import type { EmissionIssuer } from '../interactive/issuer';
import { isPromptCancellation } from '../interactive/prompts';

/**
 * "¿Emitimos?" de los comandos con flags, en A, B, C y E. Con "No" o Esc avisa que no se emitio nada y el comando
 * termina bien; con Ctrl+C lo corta `EmissionCancelledError`, que `reportCliError` muestra y sale con 1. Las dos cosas
 * son ciertas aca porque esta pregunta va antes de emitir, y tambien las de los datos del emisor (`issuer`).
 */
export async function confirmEmissionOrNotify(
  question: string,
  issuer: EmissionIssuer,
): Promise<EmissionChoice | false> {
  try {
    const choice = await issuer.confirm((plan) => askEmission(question, plan));

    if (!choice) {
      writeTerminalOutput(noticePanel(NOTHING_EMITTED_NOTICE, 'muted'));
    }

    return choice;
  } catch (error) {
    throw isPromptCancellation(error) ? new EmissionCancelledError() : error;
  }
}
