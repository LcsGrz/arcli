import { asArray } from '../../lib/arrays/as-array';
import { suggestFromRejections } from '../billing/arca-rejections';
import type { AuthorizationAnswer, ExportAuthorizationAnswer } from '../billing/authorization-answer';
import {
  describeRejection,
  NO_DETAIL_TEXT,
  readCae,
  readCaeExpiration,
  readErrorCode,
  readRejectedCae,
  readResponseText,
  resolveEmissionStatus,
  ReusedRequestIdError,
  WSFEX_INTERNAL_ERRORS,
} from '../billing/emission-response';

import { EXPORT_REJECTIONS } from './export.rejections';
import type { ExportResponseError, ExportResponseSummary, ExportVoucherPayload } from './export.types';

/** El codigo sale como vino: ARCA manda un numero. */
interface RawEvent {
  readonly EventCode?: number;
  readonly EventMsg?: unknown;
}

/**
 * WSFEX informa los errores en `FEXErr` y los avisos en `FEXEvents`, con el codigo en 0 cuando no hay nada que
 * decir: en la autorizacion exitosa manda `ErrCode: 0` con `ErrMsg: "OK"`, que no es un error.
 */
function toEventEntry(event: unknown): ExportResponseError[] {
  if (typeof event !== 'object' || event === null) {
    return toTextEntry(event);
  }

  const { EventCode: code, EventMsg } = event as RawEvent;

  // Sin codigo se muestra el texto, como en A, B y C; sin codigo ni texto no hay evento.
  if (!code) {
    return code === 0 ? [] : toTextEntry(EventMsg);
  }

  return [{ code, message: readResponseText(EventMsg)?.trim() || NO_DETAIL_TEXT }];
}

/**
 * Un error de `FEXErr`. Sin codigo (ausente, nulo o ilegible) tambien se cuenta, como en A, B y C; `ErrCode: 0` es "OK".
 */
function toErrorEntry(error: unknown): ExportResponseError[] {
  if (typeof error !== 'object' || error === null) {
    return toTextEntry(error);
  }

  const { ErrCode, ErrMsg } = error as { readonly ErrCode?: unknown; readonly ErrMsg?: unknown };

  if (Number(readResponseText(ErrCode) ?? NaN) === 0) {
    return [];
  }

  const code = readErrorCode(ErrCode);

  return [{ ...(code === undefined ? {} : { code }), message: readResponseText(ErrMsg)?.trim() || NO_DETAIL_TEXT }];
}

/** Un texto donde va un bloque: se muestra, sin codigo. */
function toTextEntry(item: unknown): ExportResponseError[] {
  const message = typeof item === 'object' ? null : readResponseText(item)?.trim();

  return message ? [{ message }] : [];
}

/**
 * Los codigos de un motivo de `Motivos_Obs`, que es un texto (String(C40) en WSFEX v3.1.0, sin ejemplos: el formato
 * real no esta verificado contra ARCA). Cuenta el numero con que empieza (`15`, `1560: El campo…`) y los que siguen a
 * un separador (`14;15`, `14, 15`, `14 | 15`) o a `Obs` (`Obs 15: …`), si despues viene el final, otro separador, `:` o
 * ` - `. Un numero en medio de una frase (`El importe 15000…`, `Item 3, 15 unidades`) no es un codigo.
 */
function readObservationCodes(text: string): number[] {
  const leading = /^\s*(\d+)\b/.exec(text)?.[1];
  const listed = [...text.matchAll(/(?:[;,|]|\bobs\.?)\s*(\d+)\s*(?=$|[;,|:]|-\s)/gi)].map((match) => match[1]);

  return [...new Set([leading, ...listed])].flatMap((code) => readErrorCode(code) ?? []);
}

export function createDryRunExportResponse(): ExportResponseSummary {
  return {
    cae: null,
    caeVencimiento: null,
    errors: [],
    events: [],
    observacion: null,
    observaciones: [],
    raw: null,
    resultado: null,
    // Sin emision no hay resultado de ARCA: `estado` lo dice, en lugar de un "observado" que no paso.
    status: 'previsualizacion',
    suggestions: [],
  };
}

/** Lo mismo que `confirmedBillingResponse`. Las observaciones de ARCA (`Motivos_Obs`) no estan en la consulta que leemos. */
export function confirmedExportResponse(cae: string, caeExpiration: string | undefined): ExportResponseSummary {
  return mapExportResponse({
    cae,
    caeExpiration,
    errors: undefined,
    events: undefined,
    observations: undefined,
    raw: null,
    result: 'A',
    voucherNumber: undefined,
  });
}

/**
 * Corta si la respuesta es de otro comprobante. El `Id` de solicitud es del emisor, no del punto de venta: con uno que ya
 * uso otra E, ARCA contesta aprobado, sin error y con el CAE de esa (probado en testing). Si la otra tiene ademas el
 * mismo numero, lo unico que lo dice es `Reproceso`. Sin CAE no hay uno ajeno que tomar: un rechazo sigue siendo un
 * rechazo.
 */
export function assertAnswersSent({ answered, cae }: ExportAuthorizationAnswer, sent: ExportVoucherPayload): void {
  if (!answered || readRejectedCae(cae) === null) {
    return;
  }

  const { arcaType, number, pointOfSale, wasAuthorizedBefore } = answered;
  const isOther = (value: number | undefined, expected: number) => value !== undefined && value !== expected;

  if (isOther(arcaType, sent.Cbte_Tipo) || isOther(pointOfSale, sent.Punto_vta) || isOther(number, sent.Cbte_nro)) {
    const other = [
      arcaType && `tipo ${arcaType}`,
      pointOfSale && `punto de venta ${pointOfSale}`,
      number && `número ${number}`,
    ];

    throw new ReusedRequestIdError(`ARCA contestó con otro comprobante (${other.filter(Boolean).join(', ')})`);
  }

  if (wasAuthorizedBefore) {
    throw new ReusedRequestIdError('ARCA contestó con un comprobante que ya había autorizado con ese ID de solicitud');
  }
}

/** WSFEX informa el rechazo en `Resultado` y los errores duros en `FEXErr`, sin lanzar excepcion. */
export function mapExportResponse(answer: AuthorizationAnswer): ExportResponseSummary {
  // Nada de esto puede costar el CAE: se acepta suelto, en lista, nulo o de otro tipo (ERR-16).
  const errors = asArray<unknown>(answer.errors).flatMap(toErrorEntry);
  const events = asArray<unknown>(answer.events).flatMap(toEventEntry);
  const observaciones = asArray<unknown>(answer.observations).flatMap(
    (motivo) => readResponseText(motivo)?.trim() ?? [],
  );
  const resultado = readResponseText(answer.result)?.trim() ?? null;
  const cae = (resultado === 'R' ? readRejectedCae : readCae)(answer.cae);
  const status = resolveEmissionStatus({
    cae,
    errors,
    hasObservations: observaciones.length > 0,
    internalErrors: WSFEX_INTERNAL_ERRORS,
    rejected: resultado === 'R',
    result: resultado,
  });
  const emitted = status !== 'rechazado';
  const emittedWithError = emitted && errors.length > 0;
  // Con CAE y un error, las sugerencias del error no cuentan: como en A, B y C (`billing-response.ts`).
  const errorsToSuggest = emittedWithError ? [] : errors;
  const suggestions = suggestFromRejections({
    codes: [...observaciones.flatMap(readObservationCodes), ...errorsToSuggest.map((error) => error.code)].filter(
      (code): code is number => code !== undefined,
    ),
    emitted,
    emittedWithError,
    messages: [...observaciones, ...errorsToSuggest.map((error) => error.message)],
    table: EXPORT_REJECTIONS,
  });

  return {
    get arcaNumber() {
      return answer.voucherNumber;
    },
    cae,
    caeVencimiento: cae === null ? null : readCaeExpiration(answer.caeExpiration),
    errors,
    events,
    observacion: observaciones.join(' | ') || null,
    observaciones,
    raw: answer.raw,
    ...(emitted
      ? {}
      : {
          rejection: describeRejection([
            ...errors,
            ...observaciones.map((message) => ({ code: readObservationCodes(message)[0], message })),
          ]),
        }),
    resultado,
    status,
    suggestions,
  };
}
