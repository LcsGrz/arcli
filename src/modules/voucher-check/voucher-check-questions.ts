import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import { findRuleFailure } from '../../lib/rules/rules';
import { documentTypeCode } from '../billing/arca-codes';
import { VOUCHER_SHORTCUTS } from '../billing/voucher-kind-map';

import {
  assertCheckableDate,
  assertTotalFormat,
  fromQr,
  MAX_VOUCHER_TYPE,
  parseAuthorizationCode,
  parseReceiverDni,
  parseVoucher,
  resolveType,
  VOUCHER_CHECK_RECEIVER_RULES,
  type VoucherCheckRequest,
} from './voucher-check';

/*
 * Las preguntas de "Constatar un comprobante recibido" en el asistente (SDK-10, PR 2): cada dato con las mismas reglas
 * y textos que los flags de `arcli constatar`. Lo que el asistente arma se constata con `resolveVoucherCheckRequest`,
 * igual que el comando.
 */

/** Los atajos que se ofrecen en la lista de tipos, los mismos que nombra el error del tipo. */
export const VOUCHER_CHECK_OFFERED_SHORTCUTS: readonly string[] = VOUCHER_SHORTCUTS;

/**
 * El código de ARCA de la pregunta "Otro, por código": solo el número (un atajo se elige en la lista). El error no
 * habla de atajos, porque la pregunta pide un código.
 */
export function parseVoucherCheckTypeCode(raw: string): string {
  const value = raw.trim();

  if (!/^\d{1,3}$/.test(value) || Number(value) < 1) {
    throw new InputValidationError(
      `El tipo de comprobante "${raw}" no es válido. Escribí el código de ARCA, un número de 1 a ${MAX_VOUCHER_TYPE}, como 51.`,
    );
  }

  return String(Number(value));
}

/** El punto de venta y el número del comprobante (`3-1234`), con los textos de los flags. */
export const parseVoucherCheckNumber = parseVoucher;

/** La fecha del comprobante (`yyyymmdd`), ya escrita en un formato válido: desde cuándo constata ARCA. */
export function parseVoucherCheckDate(raw: string, now: Date): string {
  const date = parseDateInputAsArcaDate(raw, 'day', now);

  assertCheckableDate(date);

  return date;
}

/** El importe total: como `-m`, con el 0 incluido y el límite de WSCDC. */
export function parseVoucherCheckTotal(raw: string): number {
  const parsed = parseArgentineAmount(raw, { allowZero: true });

  if (!parsed.ok) {
    throw new InputValidationError(`El importe "${raw}" no es válido: ${parsed.reason}.`);
  }

  assertTotalFormat(parsed.value);

  return parsed.value;
}

/** El CAE (el asistente no pregunta CAEA: con CAEA se usa el comando). */
export function parseVoucherCheckCae(raw: string): string {
  return parseAuthorizationCode(raw, 'CAE');
}

/** El DNI del receptor, de 6 a 8 dígitos. */
export const parseVoucherCheckDni = parseReceiverDni;

/** La dirección del QR, con los mismos controles que `--qr`. */
export const parseVoucherCheckQr: (raw: string) => VoucherCheckRequest = fromQr;

/** Un documento del receptor que se puede informar. */
export type VoucherCheckReceiverDocument = 'cuil' | 'cuit' | 'dni';

export interface VoucherCheckReceiverOption {
  /** `null` es sin receptor. */
  readonly document: VoucherCheckReceiverDocument | null;
  /** Por qué no se puede elegir, con el texto de la pregunta de la regla; sin definir, se puede. */
  readonly unavailable?: string;
}

/**
 * Qué documento del receptor se puede informar para ese tipo (atajo o código) e importe en pesos: sin receptor, CUIT,
 * CUIL o DNI, con las reglas de `VOUCHER_CHECK_RECEIVER_RULES`.
 */
export function voucherCheckReceiverOptions(kind: string, totalInPesos: number): VoucherCheckReceiverOption[] {
  const { voucherType } = resolveType(kind);
  const documents: ReadonlyArray<VoucherCheckReceiverDocument | null> = [null, 'cuit', 'cuil', 'dni'];

  return documents.map((document) => {
    const receiver = document === null ? null : { documentNumber: '', documentType: documentTypeCode(document) };
    const found = findRuleFailure(VOUCHER_CHECK_RECEIVER_RULES, { receiver, totalInPesos, voucherType }, undefined);

    return found ? { document, unavailable: found.failure.question ?? found.failure.message } : { document };
  });
}
