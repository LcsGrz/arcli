import { InputValidationError } from '../../lib/errors/app-error';
import type { ClientData, StoredClient } from '../clients/client-store';
import {
  assertSaveClientAliasFree,
  assertSaveClientApplies,
  consumerWithoutDocumentError,
  resolveSaveClientRequest,
  SAVE_CLIENT_NAMES,
  type SourcedSaveClientRequest,
} from '../clients/client-to-save';

import { documentTypeCode, ivaConditionCode } from './arca-codes';
import type { BatchItemError } from './billing.batch';
import { toBatchItemError } from './billing.batch';
import type { BillingInputLayers } from './billing.input-groups';
import type { BillingCommandInput } from './billing.schemas';

/**
 * Guardar el receptor de A, B y C (con FCE, recibos y notas por período) como cliente (CLIENTES-1 PR 5): el pedido de
 * cada comprobante, lo que se valida antes de ARCA y los datos que se guardan. Reglas propias de ARCLI.
 */

/**
 * El pedido del comprobante (`--guardar-cliente` gana a la clave `guardarCliente`), con lo que se mira antes del
 * receptor: no con `--cliente` ni en una nota sobre un asociado. Sin pedido, nada.
 */
export function resolveBillingSaveClientRequest(
  layers: Pick<BillingInputLayers, 'file' | 'flags'>,
  hasAssociatedVoucher: boolean,
): SourcedSaveClientRequest | undefined {
  const request = resolveSaveClientRequest({ file: layers.file.guardarCliente, flag: layers.flags.guardarCliente });

  if (request) {
    const savedClient = Boolean(layers.flags.cliente?.trim() || layers.file.cliente?.trim());

    assertSaveClientApplies(request, { hasAssociatedVoucher, savedClient });
  }

  return request;
}

/**
 * Con el receptor ya resuelto: un consumidor final sin documento no se guarda, y el alias no puede ser de otro cliente
 * (`existing`, los guardados que se buscaron antes; sin ellos se mira al guardar). Devuelve lo que va en la entrada.
 */
export function checkBillingSaveClient(
  request: SourcedSaveClientRequest | undefined,
  /** Antes de validar con el esquema: sin tipo es consumidor final, el por defecto. */
  receiver: { readonly documentNumber?: number; readonly documentType?: string },
  existing: readonly StoredClient[] | undefined,
): BillingCommandInput['saveClient'] {
  if (!request) {
    return undefined;
  }

  const documentType = receiver.documentType ?? 'consumidor-final';

  if (documentType === 'consumidor-final' || receiver.documentNumber === undefined) {
    throw consumerWithoutDocumentError(request);
  }

  assertSaveClientAliasFree(request, existing, String(receiver.documentNumber));

  return request.alias === undefined ? {} : { alias: request.alias };
}

/** El receptor de un comprobante, para comparar dentro de un lote. */
const receiverKey = (input: BillingCommandInput) => `${input.documentType}:${input.documentNumber ?? ''}`;

/**
 * En un lote (diseño P4): un alias es de un solo receptor. Con `--guardar-cliente <alias>` y más de un receptor
 * distinto, o la misma clave `guardarCliente` con alias en comprobantes de receptores distintos, cada uno que no es el
 * primero con ese alias queda con su error, antes de emitir. `fromFlag`: el alias vino de `--guardar-cliente`.
 */
export function batchSaveClientErrors(
  inputs: readonly BillingCommandInput[],
  inputIndexes: readonly number[],
  fromFlag: boolean,
): BatchItemError[] {
  const firstByAlias = new Map<string, string>();
  const errors: BatchItemError[] = [];

  inputs.forEach((input, position) => {
    const alias = input.saveClient?.alias;

    if (alias === undefined) {
      return;
    }

    const key = receiverKey(input);
    const first = firstByAlias.get(alias);

    if (first === undefined) {
      firstByAlias.set(alias, key);

      return;
    }

    if (first !== key) {
      errors.push(toBatchItemError(inputIndexes[position] ?? position + 1, aliasForOneReceiverError(alias, fromFlag)));
    }
  });

  return errors;
}

function aliasForOneReceiverError(alias: string, fromFlag: boolean): InputValidationError {
  const name = fromFlag ? SAVE_CLIENT_NAMES.flag : SAVE_CLIENT_NAMES.file;

  return new InputValidationError(
    fromFlag
      ? `\`--guardar-cliente ${alias}\` guarda un solo cliente con ese alias, y este lote factura a más de un receptor.`
      : `El alias "${alias}" de ${name} ya es de otro receptor de este lote.`,
    { campo: 'guardarCliente' },
    fromFlag
      ? 'Usá `--guardar-cliente` sin alias (guarda cada receptor nuevo), o la clave `guardarCliente` en cada comprobante.'
      : 'Usá un alias distinto para cada receptor.',
  );
}

/**
 * Los datos del cliente que se guarda, los que usó el comprobante: documento, condición de IVA y, si estaban, nombre y
 * domicilio (los escritos o, si no, los que trajo el padrón, sin consultarlo de nuevo). Si se consultó el padrón, cuándo
 * (`padronConsultadoEl`, como `clientes agregar`).
 */
export function clientDataFromBillingInput(
  input: Pick<
    BillingCommandInput,
    | 'documentNumber'
    | 'documentType'
    | 'ivaCondition'
    | 'ivaConditionSource'
    | 'receiverAddress'
    | 'receiverFromPadron'
    | 'receiverName'
    | 'saveClient'
  >,
  now: Date,
  written: { readonly alias?: string; readonly address?: string; readonly name?: string } = {},
): ClientData {
  const padron = input.ivaConditionSource === 'padron' || (input.receiverFromPadron?.length ?? 0) > 0;
  const hasDocument = input.documentType !== 'consumidor-final' && input.documentNumber !== undefined;
  const alias = written.alias ?? input.saveClient?.alias;
  const nombre = text(written.name) ?? text(input.receiverName);
  const domicilio = text(written.address) ?? text(input.receiverAddress);

  return {
    ...(alias === undefined ? {} : { alias }),
    condicionIva: ivaConditionCode(input.ivaCondition),
    ...(domicilio === undefined ? {} : { domicilio }),
    ...(nombre === undefined ? {} : { nombre }),
    ...(hasDocument
      ? { numeroDocumento: String(input.documentNumber), tipoDocumento: documentTypeCode(input.documentType) }
      : {}),
    ...(padron ? { padronConsultadoEl: now.toISOString() } : {}),
  };
}

function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim();

  return trimmed ? trimmed : undefined;
}
