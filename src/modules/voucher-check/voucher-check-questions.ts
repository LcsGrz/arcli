import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import { findRuleFailure } from '../../lib/rules/rules';
import { documentTypeCode } from '../catalog/arca-codes';
import { MAX_VOUCHER_TYPE, parseVoucherTypeCode } from '../catalog/voucher-types';

import {
  assertCheckableDate,
  assertTotalFormat,
  parseAuthorizationCode,
  resolveType,
  VOUCHER_CHECK_RECEIVER_RULES,
} from './voucher-check';

/*
 * Las preguntas de "Constatar un comprobante recibido" en el asistente (SDK-10, PR 2): lo que solo tienen las
 * preguntas (un texto propio, el 0 del monto, las opciones del receptor). Lo demás lo leen con las funciones de
 * `voucher-check.ts`, las mismas de los flags. Lo que el asistente arma se constata con `resolveVoucherCheckRequest`.
 */

/**
 * El código de ARCA de la pregunta "Otro, por código": solo el número (un atajo se elige en la lista). El error no
 * habla de atajos, porque la pregunta pide un código.
 */
export function parseVoucherCheckTypeCode(raw: string): string {
  const code = parseVoucherTypeCode(raw);

  if (code === undefined) {
    throw new InputValidationError(
      `El tipo de comprobante "${raw}" no es válido. Escribí el código de ARCA, un número de 1 a ${MAX_VOUCHER_TYPE}, como 81.`,
    );
  }

  return String(code);
}

/** La fecha del comprobante (`yyyymmdd`), ya escrita en un formato válido: desde cuándo constata ARCA. */
export function parseVoucherCheckDate(raw: string, now: Date): string {
  const date = parseDateInputAsArcaDate(raw, 'day', now);

  assertCheckableDate(date);

  return date;
}

/** El monto total: como `-m`, con el 0 incluido y el límite de WSCDC. */
export function parseVoucherCheckTotal(raw: string): number {
  const parsed = parseArgentineAmount(raw, { allowZero: true });

  if (!parsed.ok) {
    throw new InputValidationError(`El monto "${raw}" no es válido: ${parsed.reason}.`);
  }

  assertTotalFormat(parsed.value);

  return parsed.value;
}

/** El CAE (al cargar los datos no se pregunta el CAEA: con CAEA se usa el comando o el QR). */
export function parseVoucherCheckCae(raw: string): string {
  return parseAuthorizationCode(raw, 'CAE');
}

/** Un documento del receptor que se puede informar. */
export type VoucherCheckReceiverDocument = 'cuil' | 'cuit' | 'dni';

export interface VoucherCheckReceiverOption {
  /** `null` es sin receptor. */
  readonly document: VoucherCheckReceiverDocument | null;
  /** Por qué no se puede elegir, con el texto de la pregunta de la regla; sin definir, se puede. */
  readonly unavailable?: string;
}

/**
 * Qué documento del receptor se puede informar para ese tipo (atajo o código) y monto en pesos: sin receptor, CUIT,
 * CUIL o DNI, con las reglas de `VOUCHER_CHECK_RECEIVER_RULES`. El motivo es siempre el texto de la pregunta, que no
 * nombra flags: una regla sin él es un error del módulo.
 */
export function voucherCheckReceiverOptions(kind: string, totalInPesos: number): VoucherCheckReceiverOption[] {
  const { voucherType } = resolveType(kind);
  const documents: ReadonlyArray<VoucherCheckReceiverDocument | null> = [null, 'cuit', 'cuil', 'dni'];

  return documents.map((document) => {
    const receiver = document === null ? null : { documentNumber: '', documentType: documentTypeCode(document) };
    const found = findRuleFailure(VOUCHER_CHECK_RECEIVER_RULES, { receiver, totalInPesos, voucherType }, undefined);

    if (!found) {
      return { document };
    }

    if (found.failure.question === undefined) {
      throw new Error(`La regla ${found.rule.id} no tiene el texto de la pregunta.`);
    }

    return { document, unavailable: found.failure.question };
  });
}
