import { isIvaConditionAllowed } from '../../modules/billing/billing.iva-receptor';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import type { VoucherLetter } from '../../modules/catalog/voucher-kind.types';
import type { BillingIvaCondition } from '../../modules/catalog/voucher-values';
import { isPadronLookupEnabled } from '../../modules/config/config.schemas';
import { availableChoice, ivaConditionChoices } from '../../modules/interactive/choices';
import type { ConsumerDocumentType } from '../../modules/interactive/consumer-identification';
import type { ReceiverFromPadron } from '../../modules/interactive/receiver-document';
import { validateCuil, validateCuit, validateDni, validatePassport } from '../../modules/interactive/validators';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { isPromptCancellation } from '../prompt-cancellation';

import { waitForPadron } from './padron-wait';
import { askTextStep, chooseStep } from './prompts';
import type { InteractiveSession } from './session';

/** Cómo se pide cada documento: su nombre y su validación. También en Clientes › Agregar. */
export const DOCUMENT_PROMPTS = {
  cuil: { label: 'CUIL', validate: validateCuil },
  cuit: { label: 'CUIT', validate: validateCuit },
  dni: { label: 'DNI', validate: validateDni },
  pasaporte: { label: 'Pasaporte', validate: validatePassport },
} as const satisfies Record<ConsumerDocumentType, unknown>;

/**
 * El numero del documento elegido, cada uno con su validacion. `owner` completa la pregunta ("DNI
 * del receptor:", "DNI del consumidor final:").
 */
export async function askDocumentNumber(
  documentType: BillingCommandInput['documentType'] | undefined,
  previous?: number,
  owner = 'del receptor',
  withRules: (validate: (value: string) => string | true) => (value: string) => string | true = (validate) => validate,
): Promise<Back | string> {
  const prompt =
    DOCUMENT_PROMPTS[documentType === undefined || documentType === 'consumidor-final' ? 'cuit' : documentType];

  return askTextStep(`${prompt.label} ${owner}:`, {
    previousAnswer: previous === undefined ? undefined : String(previous),
    validate: withRules(prompt.validate),
  });
}

interface ReceiverState {
  readonly documentNumber?: number;
  readonly documentType?: BillingCommandInput['documentType'];
  readonly receiver?: ReceiverFromPadron;
}

/**
 * Lo que contesto el padron en un flujo, por CUIT: "Volver" y "No, editar datos" no vuelven a consultar un CUIT ya
 * consultado (TUI-29). Vive lo que dura el flujo (lo crea cada flujo con sus pasos), no la sesion.
 */
export type PadronCache = Map<number, ReceiverFromPadron>;

/**
 * Consulta el padron si hay un CUIT y la config lo permite. Si falla, sigue sin datos: el usuario elige igual, y una
 * consulta fallida no se guarda en `cache` (se vuelve a intentar). Con Ctrl+C no sigue: vuelve al menu.
 */
async function lookupReceiver(
  session: InteractiveSession,
  state: ReceiverState,
  cache?: PadronCache,
): Promise<ReceiverFromPadron | undefined> {
  const cuit = state.documentNumber;

  if (state.documentType !== 'cuit' || !cuit || !isPadronLookupEnabled(session.runtime.config)) {
    return undefined;
  }

  if (state.receiver?.cuit === cuit) {
    return state.receiver;
  }

  const cached = cache?.get(cuit);

  if (cached) {
    return cached;
  }

  try {
    const taxpayer = await waitForPadron(() => session, cuit);
    const found: ReceiverFromPadron = {
      address: taxpayer?.address ?? undefined,
      cuit,
      ivaCondition: taxpayer?.ivaCondition ?? undefined,
      name: taxpayer?.name ?? undefined,
    };

    cache?.set(cuit, found);

    return found;
  } catch (error) {
    if (isPromptCancellation(error)) {
      throw error;
    }

    return { cuit };
  }
}

/**
 * Pregunta la condicion IVA del receptor. Con un CUIT, propone la del padron (marcada) y muestra el nombre;
 * si no, la de la config. Al volver a la pregunta arranca marcada la elegida antes (`previous`). Con `cache`, el padron
 * se consulta una vez por CUIT en el flujo. Con un cliente guardado (`savedClient`), no se consulta: la pregunta lo
 * nombra y arranca en su condición (`previous`).
 */
export async function askReceiverIvaCondition(
  session: InteractiveSession,
  state: ReceiverState,
  letter: VoucherLetter,
  configDefault?: BillingIvaCondition,
  previous?: BillingIvaCondition,
  cache?: PadronCache,
  savedClient?: { readonly name?: string },
): Promise<Back | { ivaCondition: BillingIvaCondition; receiver?: ReceiverFromPadron }> {
  const receiver = savedClient
    ? { cuit: state.documentNumber ?? 0, name: savedClient.name }
    : await lookupReceiver(session, state, cache);
  const fromPadron =
    receiver?.ivaCondition && isIvaConditionAllowed(letter, receiver.ivaCondition) ? receiver.ivaCondition : undefined;
  const choices = ivaConditionChoices(letter).map((choice) =>
    choice.value === fromPadron ? { ...choice, name: `${choice.name} (según el padrón)` } : choice,
  );
  const ivaCondition = await chooseStep(
    receiver?.name ? `Condición frente al IVA de ${receiver.name}:` : 'Condición frente al IVA del receptor:',
    choices,
    // Lo elegido antes puede no servir para la letra: entonces arranca en la del padron o la de la config.
    availableChoice(choices, previous, fromPadron, configDefault),
    undefined,
    { filter: true },
  );

  return ivaCondition === BACK ? BACK : { ivaCondition, receiver };
}
