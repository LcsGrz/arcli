import { asArray } from '../../lib/arrays/as-array';
import type { IssuedVoucher } from '../vouchers/voucher-history';

import { ARCA_REJECTIONS, suggestFromRejections } from './arca-rejections';
import type { BillingAuthorizationAnswer } from './authorization-answer';
import type { BillingResponseSummary } from './billing.types.internal';
import {
  describeRejection,
  NO_DETAIL_TEXT,
  readCae,
  readCaeExpiration,
  readErrorCode,
  readRejectedCae,
  readResponseText,
  resolveEmissionStatus,
  WSFE_INTERNAL_ERRORS,
} from './emission-response';

export function createDryRunResponse(): BillingResponseSummary {
  return {
    cae: null,
    caeVencimiento: null,
    errors: [],
    events: [],
    observaciones: [],
    observacion: null,
    raw: null,
    resultado: null,
    suggestions: [],
    // Sin emision no hay resultado de ARCA: `estado` lo dice, en lugar de un "observado" que no paso.
    status: 'previsualizacion',
  };
}

export function mapBillingResponse(answer: BillingAuthorizationAnswer): BillingResponseSummary {
  // Nada de esto puede costar el CAE: se acepta suelto, en lista, nulo o de otro tipo (ERR-16).
  const events = asArray<unknown>(answer.events)
    .filter((item) => item !== null)
    .map(toItem);
  // Uno nulo tambien cuenta: ARCA informo un error, aunque no se lea.
  const errors = asArray<unknown>(answer.errors).map(toItem);
  const observations = asArray<unknown>(answer.observations);
  const observaciones = observations.map(readMessage).filter(Boolean);
  const resultado = readResponseText(answer.result)?.trim() ?? null;
  // Sin el resultado del comprobante vale el de la cabecera, que con uno solo es el mismo.
  const rejected = (resultado ?? readResponseText(answer.headerResult)?.trim()) === 'R';
  // El SDK solo devuelve el CAE con `A`; el JSON publico promete null.
  const readAnswerCae = rejected ? readRejectedCae : readCae;
  const cae = readAnswerCae(answer.cae) ?? readAnswerCae(answer.detailCae);
  const reasonOf = (item: unknown) => ({ code: readCode(item), message: readMessage(item) || readText(item) });
  const status = resolveEmissionStatus({
    cae,
    errors: errors.map(reasonOf),
    hasObservations: observaciones.length > 0,
    internalErrors: WSFE_INTERNAL_ERRORS,
    rejected,
    result: resultado,
  });

  return {
    get arcaNumber() {
      return answer.voucherNumber;
    },
    cae,
    caeVencimiento: readCaeExpiration(answer.caeExpiration || (cae === null ? undefined : answer.detailCaeExpiration)),
    errors,
    events,
    observaciones,
    observacion: observaciones.join(' | ') || null,
    raw: answer.raw,
    ...(status === 'rechazado' ? { rejection: describeRejection([...errors, ...observations].map(reasonOf)) } : {}),
    resultado,
    suggestions: buildResponseSuggestions({ emitted: status !== 'rechazado', errors, observations }),
    status,
  };
}

/**
 * Lo que habria contestado ARCA, con lo que informa al consultar un comprobante. Con CAE esta autorizado. Sin respuesta
 * cruda: la de la emision no llego, y otra no la reemplaza.
 */
export function confirmedBillingResponse(
  cae: string,
  { caeExpiration, observations }: Pick<IssuedVoucher, 'caeExpiration' | 'observations'>,
): BillingResponseSummary {
  return mapBillingResponse({
    cae,
    caeExpiration,
    detailCae: undefined,
    detailCaeExpiration: undefined,
    errors: undefined,
    events: undefined,
    headerResult: undefined,
    observations: observations?.map((Msg) => ({ Msg })),
    raw: null,
    result: 'A',
    voucherNumber: undefined,
  });
}

/** Lo que no es `{ Code, Msg }` (un texto suelto, un nulo), con la forma que tiene en el JSON. */
function toItem(item: unknown): unknown {
  return typeof item === 'object' && item !== null
    ? item
    : { codigo: null, mensaje: readResponseText(item) ?? NO_DETAIL_TEXT };
}

function readCode(item: unknown): number | undefined {
  return typeof item === 'object' && item && 'Code' in item ? readErrorCode(item.Code) : undefined;
}

function readMessage(item: unknown): string {
  return typeof item === 'object' && item && 'Msg' in item ? (readResponseText(item.Msg) ?? '') : '';
}

/** El texto de un error que no vino como `{ Code, Msg }` (ver `toItem`). */
function readText(item: unknown): string {
  return typeof item === 'object' && item && 'mensaje' in item ? (readResponseText(item.mensaje) ?? '') : '';
}

/** Lo que sugiere la tabla de rechazos (`arca-rejections.ts`) para los codigos y mensajes de errores y observaciones. */
function buildResponseSuggestions(options: {
  readonly emitted: boolean;
  readonly errors: readonly unknown[];
  readonly observations: readonly unknown[];
}): string[] {
  const emittedWithError = options.emitted && options.errors.length > 0;
  const items = emittedWithError ? options.observations : [...options.errors, ...options.observations];

  return suggestFromRejections({
    codes: items.map(readCode).filter((code): code is number => code !== undefined),
    emitted: options.emitted,
    emittedWithError,
    messages: items.map(readMessage).filter(Boolean),
    table: ARCA_REJECTIONS,
  });
}
