import { BACK, type Back } from '../../modules/interactive/wizard';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { CANCELLED_NOTICE } from '../emission-texts';
import { isPromptCancellation } from '../prompt-cancellation';

/**
 * Una opción que emite, abierta desde un menú que no emite: cancelarla (Ctrl+C) dice que no se emitió nada y vuelve al
 * menú principal, como desde Consultas.
 */
export async function runEmissionFromMenu(run: () => Promise<Back | undefined | void>): Promise<Back | undefined> {
  try {
    return (await run()) === BACK ? BACK : undefined;
  } catch (error) {
    if (!isPromptCancellation(error)) {
      throw error;
    }

    writeTerminalOutput(noticePanel(CANCELLED_NOTICE, 'muted'));

    return undefined;
  }
}
