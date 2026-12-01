import Big from 'big.js';

import { arcaDateToIsoDate, isoDateToArcaDate, isValidArcaDate } from '../../lib/dates/arca-date';
import { EXCHANGE_RATE_DECIMALS } from '../../lib/numbers/argentine-amount';

import type { RecordDocument } from './voucher-record-store';

/*
 * Los valores de los mapeos de LIBRO-1 (voucher-record.mapping.ts): pesos y centavos exactos, texto con 6 decimales,
 * fechas de ARCA e ISO, lo vacío como "no se sabe" y los crudos sin credenciales.
 */

/** Sin las claves en `undefined`: lo que no se sabe no aparece. */
export function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

/** Pesos a centavos exactos: `4.35 * 100` en double da 434.99999999999994. */
export const toCents = (amount: number) => new Big(amount).times(100).round(0, Big.roundHalfUp).toNumber();
export const optionalCents = (amount: number | undefined) => (amount === undefined ? undefined : toCents(amount));
export const fromCents = (cents: number) => new Big(cents).div(100).toNumber();
export const optionalPesos = (cents: number | undefined) => (cents === undefined ? undefined : fromCents(cents));

/** El texto decimal con 6 decimales del esquema (`"1515.500000"`). */
export const toSixDecimals = (value: number) => new Big(value).toFixed(EXCHANGE_RATE_DECIMALS);
export const optionalSixDecimals = (value: number | undefined) =>
  value === undefined ? undefined : toSixDecimals(value);
export const fromDecimalText = (value: string | undefined) => (value === undefined ? undefined : Number(value));

/**
 * Una fecha de ARCA (`yyyymmdd`) en ISO; una que no existe (vacía, `0`, `00000000`, `20261131`) no se sabe: si no, la
 * validación del adaptador tiraría abajo todo un `saveAll` por un dato que ARCA no informó.
 */
export function isoDate(value: string | null | undefined): string | undefined {
  return value && isValidArcaDate(value) ? arcaDateToIsoDate(value) : undefined;
}

export const arcaDate = (value: string | undefined) => (value === undefined ? undefined : isoDateToArcaDate(value));

/** Lo vacío no se guarda: queda NULL, nunca `''`. */
export const text = (value: string | null | undefined) =>
  value === null || value === undefined || value === '' ? undefined : value;

/** `CanMisMonExt`: `S` o `N`; otra cosa no se sabe. */
export function sameCurrency(value: string | undefined): boolean | undefined {
  return value === 'S' ? true : value === 'N' ? false : undefined;
}

/** Las claves que llevan las credenciales de ARCA (`Auth` con `Token` y `Sign`): nunca se guardan. */
const CREDENTIAL_KEYS = new Set(['auth', 'sign', 'token']);

const isPlainObject = (value: object): boolean => {
  const prototype = Object.getPrototypeOf(value) as unknown;

  return prototype === Object.prototype || prototype === null;
};

/**
 * Un crudo sin el `Auth`, el token ni el sign, a cualquier profundidad. Lo usan los mapeos y, por las dudas, el
 * adaptador antes de escribir `documentos`. Recorre solo objetos planos y listas: una fecha queda en ISO y un binario
 * (`Buffer`, `Uint8Array`) en base64, como los guardaría JSON sin perderlos; cualquier otra cosa queda como está.
 */
export function withoutCredentials(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutCredentials);
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64');
  }

  if (typeof value !== 'object' || value === null || !isPlainObject(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !CREDENTIAL_KEYS.has(key.toLowerCase()))
      .map(([key, entry]) => [key, withoutCredentials(entry)]),
  );
}

/** La solicitud enviada y, si la hay, la respuesta cruda de ARCA. */
export function emissionDocuments(solicitud: object, operacion: string, raw: unknown): RecordDocument[] {
  return [
    { clase: 'solicitud', contenido: withoutCredentials(solicitud), operacion },
    ...(raw === null || raw === undefined
      ? []
      : [{ clase: 'respuesta', contenido: withoutCredentials(raw), operacion }]),
  ];
}
