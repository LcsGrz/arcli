import type { BillingCommandInput } from '../billing/billing.schemas';
import { CONSUMER_DOCUMENT_NUMBER } from '../catalog/arca-codes';
import type { BillingIvaCondition } from '../catalog/voucher-values';

import { activeSavedClient, type SavedClientChoice } from './saved-client-choice';

/**
 * El numero de documento que el asistente pasa a la entrada del CLI. A consumidor final no se pregunta, pero va 0
 * como con `--cf`: sin numero, la solicitud a ARCA saldria sin `DocNro` y la vista previa no diria "Consumidor final"
 * (REV-61). En los demas tipos, el numero que se cargo.
 */
export function receiverDocumentNumber(receiver: {
  readonly documentNumber?: number;
  readonly documentType?: BillingCommandInput['documentType'];
}): number | undefined {
  return receiver.documentType === 'consumidor-final' ? CONSUMER_DOCUMENT_NUMBER : receiver.documentNumber;
}

/** Lo que el padron dijo del CUIT del receptor, para no volver a consultarlo si el usuario vuelve atras. */
export interface ReceiverFromPadron {
  readonly address?: string;
  readonly cuit: number;
  readonly ivaCondition?: BillingIvaCondition;
  readonly name?: string;
}

/**
 * Nombre, domicilio y origen del IVA para la entrada del CLI: el PDF y la vista previa los muestran. Con un cliente
 * guardado que sigue siendo el receptor, su nombre, su domicilio y el vínculo (`savedClient`), como con `--cliente`.
 * `identity` es el documento que va a ARCA (`resolveReceiverIdentity`): si el del consumidor final reemplaza al del
 * cliente (uno sin documento con el DNI cargado), `--cliente` no lo puede expresar (`--cliente` y `--dni` son dos
 * receptores), así que va sin vínculo y con su nombre y domicilio escritos, como el comando expandido.
 */
export function receiverInputFields(
  state: {
    readonly documentNumber?: number;
    readonly documentType?: BillingCommandInput['documentType'];
    readonly ivaCondition?: BillingIvaCondition;
    readonly receiver?: ReceiverFromPadron;
    readonly savedClient?: SavedClientChoice;
  },
  identity?: { readonly documentNumber?: number; readonly documentType?: BillingCommandInput['documentType'] },
): Pick<BillingCommandInput, 'ivaConditionSource' | 'receiverAddress' | 'receiverName' | 'savedClient'> {
  const saved = activeSavedClient(state);

  if (saved) {
    const sameReceiver =
      identity === undefined ||
      (identity.documentType === saved.documentType &&
        (saved.documentType === 'consumidor-final' || identity.documentNumber === saved.documentNumber));

    return {
      ivaConditionSource: undefined,
      receiverAddress: saved.address,
      receiverName: saved.name,
      savedClient: sameReceiver ? saved.link : undefined,
    };
  }

  const receiver =
    state.documentType === 'cuit' && state.receiver?.cuit === state.documentNumber ? state.receiver : undefined;

  return {
    ivaConditionSource: receiver?.ivaCondition && receiver.ivaCondition === state.ivaCondition ? 'padron' : undefined,
    receiverAddress: receiver?.address,
    receiverName: receiver?.name,
  };
}
