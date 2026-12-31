import { noticePanel, writeTerminalOutput, writeTerminalRaw } from '../ui';

import { confirm, type ConfirmOptions, isPromptCancellation } from './interactive/prompts';

/**
 * Sí o no en un comando para algo que reemplaza, borra o emite lo pendiente (`datos restaurar`, `pendientes
 * reintentar`): `above`, el panel que dice qué va a pasar, con una sola línea en blanco antes de la pregunta (con
 * `writeTerminalOutput` y el margen de la pregunta quedaban tres), y el cursor en "No": un Enter de más no toca nada.
 */
export async function confirmBelow(
  above: string,
  message: string,
  yesLabel: string,
  noLabel: string,
  icons?: ConfirmOptions['icons'],
): Promise<boolean> {
  writeTerminalRaw(`\n${above}\n`);

  return confirm(message, yesLabel, noLabel, undefined, { compactTop: true, defaultAnswer: false, icons });
}

/**
 * `confirmBelow` para seguir solo con "Sí": "No" o Ctrl+C tiran `rejected()`, sin tocar nada. Lo que no sea cancelar la
 * pregunta sale tal cual.
 */
export async function confirmOrThrow(
  above: string,
  message: string,
  yesLabel: string,
  noLabel: string,
  rejected: () => Error,
): Promise<void> {
  try {
    if (await confirmBelow(above, message, yesLabel, noLabel)) {
      return;
    }
  } catch (error) {
    if (!isPromptCancellation(error)) {
      throw error;
    }
  }

  throw rejected();
}

/**
 * `confirmOrThrow` para un comando con un flag que confirma (`--confirmar`, `--reemplazar`): con el flag no pregunta, y
 * sin poder preguntar (sin terminal o con `--json`) tira `rejected()`, sin tocar nada.
 */
export async function confirmUnless(
  { canAsk, confirmed }: { readonly canAsk: boolean; readonly confirmed: boolean },
  ...question: Parameters<typeof confirmOrThrow>
): Promise<void> {
  if (confirmed) {
    return;
  }

  if (!canAsk) {
    throw question[4]();
  }

  await confirmOrThrow(...question);
}

/**
 * `confirmBelow` cuando decir que no no es un error (el asistente, `email enviar`): con "No" o Esc dice `declined`, que no se hizo nada.
 */
export async function confirmChange(
  above: string,
  message: string,
  yesLabel: string,
  noLabel: string,
  declined: string,
): Promise<boolean> {
  const confirmed = await confirmBelow(above, message, yesLabel, noLabel);

  if (!confirmed) {
    writeTerminalOutput(noticePanel(declined, 'muted'));
  }

  return confirmed;
}
