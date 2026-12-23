import { lowerFirst } from '../../lib/text/title-case';
import { isIvaConditionAllowed } from '../billing/billing.iva-receptor';
import { savedConditionDoesNotFit } from '../billing/billing.saved-client';
import type { BillingCommandInput } from '../billing/billing.schemas';
import { ivaConditionFromCode, ivaConditionLabel } from '../catalog/arca-codes';
import type { VoucherKindDefinition, VoucherLetter } from '../catalog/voucher-kind.types';
import { formatVoucherSubject } from '../catalog/voucher-names';
import type { BillingIvaCondition } from '../catalog/voucher-values';
import { type BillingHabitual, billingHabitualOf } from '../clients/client-habitual';
import { clientCommandRef } from '../clients/client-rules';
import type { StoredClient } from '../clients/client-store';
import { clientDocumentType, isForeignClient, type SavedClientLink, savedClientLink } from '../clients/saved-client';

import { receiverChoices } from './choices';

/*
 * Un cliente guardado en el asistente (CLIENTES-1 PR 4, docs/backlog/diseno-clientes-1-4.md §2): lo que carga en el
 * receptor de A, B, C, FCE, recibos y notas por período, y lo que hace falta después para el vínculo de lo emitido y el
 * comando equivalente con `--cliente` (P1 a: solo los flags de lo que se cambió a mano).
 */

/**
 * De dónde salió: la lista de "Cliente guardado", el documento escrito que ya estaba guardado (P4 b) o "Emitir una
 * factura a este cliente" del menú Clientes.
 */
export type SavedClientOrigin = 'documento' | 'lista' | 'menu';

/** Lo que el asistente toma del cliente, como lo vio al elegirlo. */
export interface SavedClientChoice {
  readonly address?: string;
  readonly documentNumber?: number;
  /** Sin documento argentino, consumidor final. */
  readonly documentType: BillingCommandInput['documentType'];
  readonly from: SavedClientOrigin;
  /**
   * Sus valores habituales de A, B y C, como los ve `--cliente`: para precargarlos (`billingHabitualFor` dice cuáles
   * sirven para el comprobante) y para que el comando equivalente pise los que se cambiaron.
   */
  readonly habitual: BillingHabitual;
  /** La condición guardada; sin ella, se pregunta. */
  readonly ivaCondition?: BillingIvaCondition;
  readonly link: SavedClientLink;
  readonly name?: string;
  /** Cómo lo nombra el comando equivalente (`--cliente acme`): su alias, su documento o su id. */
  readonly ref: string;
}

export function savedClientChoice(client: StoredClient, from: SavedClientOrigin): SavedClientChoice {
  const documentType = clientDocumentType(client) ?? 'consumidor-final';

  return {
    address: client.domicilio,
    documentNumber: client.numeroDocumento === undefined ? undefined : Number(client.numeroDocumento),
    documentType,
    from,
    habitual: billingHabitualOf(client),
    ivaCondition: ivaConditionFromCode(client.condicionIva),
    link: savedClientLink(client),
    name: client.nombre ?? client.nombreFantasia,
    ref: client.alias ?? client.numeroDocumento ?? client.id,
  };
}

/**
 * Si el cliente va en la lista de "Cliente guardado" de esta letra: nunca uno del exterior (va en la E) y, como el
 * receptor escrito a mano, con un documento que la letra admite (la A y la FCE, solo CUIT). La condición se mira al
 * elegirlo (`savedClientConditionProblem`).
 */
export function savedClientFitsReceiver(
  client: StoredClient,
  letter: VoucherLetter,
  electronicCredit = false,
): boolean {
  if (isForeignClient(client)) {
    return false;
  }

  const documentType = clientDocumentType(client) ?? 'consumidor-final';

  return receiverChoices(letter, electronicCredit).some((choice) => choice.value === documentType);
}

/**
 * La condición guardada que no sirve para el comprobante: el error y la sugerencia de `--cliente` (decidido el 4/12),
 * para mostrarlos y volver a la lista. Sin condición guardada, o si sirve, nada: la que falta se pregunta. Uno sin
 * documento va como consumidor final, que solo admite esa condición (`validateDocumentIdentity`): con otra guardada,
 * `--cliente` tampoco lo emite.
 */
export function savedClientConditionProblem(
  client: StoredClient,
  voucherKind: VoucherKindDefinition,
): { readonly error: string; readonly suggestion: string } | undefined {
  const saved = ivaConditionFromCode(client.condicionIva);

  if (saved === undefined) {
    return undefined;
  }

  if (!isIvaConditionAllowed(voucherKind.letter, saved)) {
    return savedConditionDoesNotFit(client, voucherKind.shortcut);
  }

  return withoutDocumentProblem(client, formatVoucherSubject(voucherKind));
}

/**
 * Sin documento y con una condición guardada que no es consumidor final: ninguna factura le sirve (la A y la FCE piden
 * CUIT, y la B y la C usan consumidor final solo con esa condición). "Emitir una factura a este cliente" del menú
 * Clientes lo dice una vez, antes de ofrecer comprobantes.
 */
export function savedClientWithoutInvoice(
  client: StoredClient,
): { readonly error: string; readonly suggestion: string } | undefined {
  return isForeignClient(client) ? undefined : withoutDocumentProblem(client, 'una factura');
}

/**
 * La regla de `validateDocumentIdentity` con un cliente sin documento: va como consumidor final, que solo admite esa
 * condición. La sugerencia es la del comando (`--ir-cf`) o agregarle el documento.
 */
function withoutDocumentProblem(
  client: StoredClient,
  subject: string,
): { readonly error: string; readonly suggestion: string } | undefined {
  const saved = ivaConditionFromCode(client.condicionIva);

  if (clientDocumentType(client) !== undefined || saved === undefined || saved === 'consumidor-final') {
    return undefined;
  }

  const ref = client.alias ?? client.id;
  const name = client.nombre ?? client.nombreFantasia;
  const label = ivaConditionLabel(client.condicionIva) ?? '';

  return {
    error: `El cliente "${ref}"${name ? ` (${name})` : ''} no tiene documento y es ${lowerFirst(label)}: sin documento va como consumidor final, y ${subject} usa consumidor final solo con esa condición.`,
    suggestion: `Agregale el documento con \`arcli clientes editar ${clientCommandRef(client)}\` y \`--cuit\`, \`--cuil\` o \`--dni\` o, para facturarle como consumidor final, usá \`--cliente ${clientCommandRef(client)} --ir-cf\`.`,
  };
}

interface ReceiverState {
  readonly documentNumber?: number;
  readonly documentType?: BillingCommandInput['documentType'];
  readonly savedClient?: SavedClientChoice;
}

/**
 * El cliente guardado, si el receptor sigue siendo él: con "No, editar datos" se puede cambiar el receptor, y entonces
 * lo emitido ya no es de ese cliente.
 */
export function activeSavedClient(state: ReceiverState): SavedClientChoice | undefined {
  const choice = state.savedClient;

  if (!choice || state.documentType !== choice.documentType) {
    return undefined;
  }

  return choice.documentType === 'consumidor-final' || state.documentNumber === choice.documentNumber
    ? choice
    : undefined;
}

/**
 * La condición guardada, si se usa sin preguntar: la del cliente que sigue siendo el receptor, si sirve para la letra.
 */
export function savedIvaConditionFor(state: ReceiverState, letter: VoucherLetter): BillingIvaCondition | undefined {
  const saved = activeSavedClient(state)?.ivaCondition;

  return saved !== undefined && isIvaConditionAllowed(letter, saved) ? saved : undefined;
}
