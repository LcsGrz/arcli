import { InputValidationError } from '../../lib/errors/app-error';
import { documentTypeCode, ivaConditionCode } from '../catalog/arca-codes';
import { clientText } from '../clients/client-rules';
import type { ClientData, StoredClient } from '../clients/client-store';
import {
  assertNotWithSavedClient,
  assertSaveClientAliasFree,
  assertSaveClientApplies,
  consumerWithoutDocumentError,
  resolveSaveClientRequest,
  SAVE_CLIENT_NAMES,
  type SaveClientSkipReason,
  type SourcedSaveClientRequest,
} from '../clients/client-to-save';
import { writtenClientRef } from '../clients/saved-client';

import type { BatchItemError } from './billing.batch';
import { toBatchItemError } from './billing.batch';
import type { BillingInputLayers } from './billing.input-groups';
import type { BillingCommandInput } from './billing.schemas';

/**
 * Guardar el receptor de A, B y C (con FCE, recibos y notas por período) como cliente (CLIENTES-1 PR 5): el pedido de
 * cada comprobante, lo que se valida antes de ARCA y los datos que se guardan. Reglas propias de ARCLI.
 */

/**
 * H3, antes de buscar el cliente guardado: `--cliente` (o la clave `cliente` de un comprobante suelto de `--cargar`) y
 * el pedido de guardar el receptor (`--guardar-cliente` o la clave `guardarCliente`) son un error de entrada, exista o
 * no ese cliente. En un lote, la clave `cliente` con `--guardar-cliente` sin alias se saltea (B): lo mira cada
 * comprobante. `source`, el JSON de `--cargar` sin validar.
 */
export function assertBillingSaveClientNotWithSavedClient(
  flags: Pick<BillingInputLayers['flags'], 'cliente' | 'guardarCliente'>,
  source: unknown,
): void {
  assertNotWithSavedClient({ cliente: flags.cliente, from: 'flag', guardarCliente: flags.guardarCliente });

  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    return;
  }

  const item = source as { readonly cliente?: unknown; readonly guardarCliente?: unknown };
  const written =
    typeof item.guardarCliente === 'boolean' || typeof item.guardarCliente === 'string'
      ? item.guardarCliente
      : undefined;

  // `guardarCliente: false` excluye el comprobante aunque esté el flag.
  if (written === false) {
    return;
  }

  const fromFlag = flags.guardarCliente !== undefined;

  assertNotWithSavedClient({
    cliente: flags.cliente ?? (typeof item.cliente === 'string' ? item.cliente : undefined),
    from: fromFlag ? 'flag' : 'file',
    guardarCliente: fromFlag ? flags.guardarCliente : written,
  });
}

/**
 * El pedido de un comprobante, con lo que se mira antes del receptor. `request`, lo que pidió (el flag gana a la clave,
 * salvo `guardarCliente: false`); `lenient`, si lo que no se puede guardar se saltea en lugar de ser un error;
 * `skipped`, por qué ya se salteó.
 */
export interface BillingSaveClientStart {
  readonly lenient?: boolean;
  readonly request?: SourcedSaveClientRequest;
  readonly skipped?: SaveClientSkipReason;
}

/**
 * El pedido del comprobante y lo que no aplica, antes del receptor: no con `--cliente` ni en una nota sobre un
 * asociado. En un lote con `--guardar-cliente` sin alias, y sin la clave `guardarCliente` en el comprobante (decidido el
 * 5/12), un comprobante con la clave `cliente` o una nota con asociado se saltea en lugar de cortar el lote. Con
 * `--cliente` en la línea es siempre un error. Sin pedido, nada.
 */
export function resolveBillingSaveClientRequest(
  layers: Pick<BillingInputLayers, 'file' | 'flags'>,
  hasAssociatedVoucher: boolean,
  batch = false,
): BillingSaveClientStart {
  const request = resolveSaveClientRequest({ file: layers.file.guardarCliente, flag: layers.flags.guardarCliente });

  if (!request) {
    return {};
  }

  const lenient = batch && request.alias === undefined && layers.file.guardarCliente === undefined;

  if (lenient && !layers.flags.cliente?.trim()) {
    if (layers.file.cliente?.trim()) {
      return { skipped: 'cliente' };
    }

    if (hasAssociatedVoucher) {
      return { skipped: 'asociado' };
    }
  }

  const savedClient = writtenClientRef(layers) !== undefined;

  assertSaveClientApplies(request, { hasAssociatedVoucher, savedClient });

  return lenient ? { lenient, request } : { request };
}

/**
 * Con el receptor ya resuelto: un consumidor final sin documento no se guarda (en el lote de `--guardar-cliente` sin
 * alias, se saltea), uno con pasaporte se saltea siempre (`SaveClientSkipReason`), y el alias no puede ser de otro
 * cliente (`existing`, los guardados que se buscaron antes; sin ellos se mira al guardar). Devuelve lo que va en la entrada.
 */
export function checkBillingSaveClient(
  start: BillingSaveClientStart,
  /** Antes de validar con el esquema: sin tipo es consumidor final, el por defecto. */
  receiver: { readonly documentNumber?: number; readonly documentType?: string },
  existing: readonly StoredClient[] | undefined,
): Pick<BillingCommandInput, 'saveClient' | 'saveClientSkipped'> {
  const { request } = start;

  if (start.skipped) {
    return { saveClientSkipped: start.skipped };
  }

  if (!request) {
    return {};
  }

  const documentType = receiver.documentType ?? 'consumidor-final';

  if (documentType === 'consumidor-final') {
    if (start.lenient) {
      return { saveClientSkipped: 'consumidor-final' };
    }

    throw consumerWithoutDocumentError(request);
  }

  if (documentType === 'pasaporte') {
    return { saveClientSkipped: 'pasaporte' };
  }

  // Otro tipo sin número no es un consumidor final: el error es el número que falta, que da la validación del
  // documento (`validateDocumentIdentity`) antes de ARCA. Hasta entonces no hay receptor que guardar ni alias que mirar.
  if (receiver.documentNumber === undefined) {
    return {};
  }

  const document = String(receiver.documentNumber);

  assertSaveClientAliasFree(
    request,
    existing,
    existing?.find((client) => client.numeroDocumento === document),
  );

  return { saveClient: request.alias === undefined ? {} : { alias: request.alias } };
}

/**
 * En un lote (diseño P4): un alias es de un solo receptor, y un receptor tiene un solo alias. El receptor es su número de
 * documento (un CUIT y un CUIL con el mismo número son el mismo, como en la base de clientes). Con `--guardar-cliente
 * <alias>` y más de un receptor, la misma clave `guardarCliente` con alias en receptores distintos, o un receptor con dos
 * alias, cada comprobante que choca con uno anterior queda con su error, antes de emitir. `fromFlag`: el alias vino de
 * `--guardar-cliente`.
 */
export function batchSaveClientErrors(
  inputs: readonly BillingCommandInput[],
  inputIndexes: readonly number[],
  fromFlag: boolean,
): BatchItemError[] {
  const receiverByAlias = new Map<string, string>();
  const aliasByReceiver = new Map<string, string>();
  const errors: BatchItemError[] = [];

  inputs.forEach((input, position) => {
    const alias = input.saveClient?.alias;

    if (alias === undefined) {
      return;
    }

    const receiver = String(input.documentNumber ?? '');
    const otherReceiver = receiverByAlias.get(alias);
    const otherAlias = aliasByReceiver.get(receiver);
    const index = inputIndexes[position] ?? position + 1;

    if (otherReceiver !== undefined && otherReceiver !== receiver) {
      errors.push(toBatchItemError(index, aliasForOneReceiverError(alias, fromFlag)));

      return;
    }

    if (otherAlias !== undefined && otherAlias !== alias) {
      errors.push(toBatchItemError(index, twoAliasesError(receiver, otherAlias, alias)));

      return;
    }

    receiverByAlias.set(alias, receiver);
    aliasByReceiver.set(receiver, alias);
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

function twoAliasesError(document: string, first: string, second: string): InputValidationError {
  return new InputValidationError(
    `El receptor ${document} ya va con el alias "${first}" en este lote: no puede guardarse también como "${second}".`,
    { campo: 'guardarCliente' },
    'Usá el mismo alias en todos sus comprobantes, o `true` sin alias.',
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
  const nombre = clientText(written.name) ?? clientText(input.receiverName);
  const domicilio = clientText(written.address) ?? clientText(input.receiverAddress);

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
