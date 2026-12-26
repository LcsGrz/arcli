import { formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { dateInputHint } from '../../lib/dates/date-input-text';
import { parseDateInputAsArcaDate, relativeDateTooFarReason } from '../../lib/dates/relative-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { describeInvalidCbu, parseCbu } from '../../lib/identity/cbu';
import { describeInvalidCbuAlias, parseCbuAlias } from '../../lib/identity/cbu-alias';
import { parseCuit } from '../../lib/identity/cuit';
import { parseDni, parseDniNumber } from '../../lib/identity/dni';
import { parsePassport } from '../../lib/identity/passport';
import { EXCHANGE_RATE_DECIMALS, parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import {
  isPositiveInteger,
  parseStrictInteger,
  POSITIVE_INTEGER_REASON,
  withoutDocumentSeparators,
} from '../../lib/numbers/strict-integer';
import { findRuleFailure } from '../../lib/rules/rules';
import { currencyCodeLengthReason } from '../../lib/text/currency-code';
import { foreignExchangeRateReason } from '../billing/billing.currency';
import { BILLING_DATE_WINDOW_RULE } from '../billing/billing.rules';
import {
  amountLimitProblem,
  associatedNumberLimitProblem,
  associatedPointOfSaleLimitProblem,
  pointOfSaleLimitProblem,
  RECEIVER_NAME_MAX,
} from '../billing/billing.schemas';
import type { ExportType } from '../catalog/export-values';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import type { BillingConcept } from '../catalog/voucher-values';
import { assertExportVoucherDate } from '../export/export.dates';
import { exportItemPriceProblem, unsupportedUnitProblem } from '../export/export.items';
import { EXPORT_ASSOCIATED_POINT_OF_SALE_LABEL, exportPointOfSaleLimitProblem } from '../export/export.numbering';

/** Un monto como en los flags, hasta los 13 enteros que acepta ARCA; `label` nombra el dato en el error. */
export function amountValidator(label: string): (value: string) => string | true {
  return (value) => {
    const result = parseArgentineAmount(value);

    return result.ok ? (amountLimitProblem(label, result.value) ?? true) : describeInvalidInput(label, result.reason);
  };
}

export const validateAmount = amountValidator('El monto');

export function validateCuit(value: string): string | true {
  const result = parseCuit(value);

  return result.ok ? true : describeInvalidInput('El CUIT', result.reason);
}

export function validateCuil(value: string): string | true {
  const result = parseCuit(value);

  return result.ok ? true : describeInvalidInput('El CUIL', result.reason);
}

export function validateDni(value: string): string | true {
  // Se controla el numero que se factura (`normalizeDocumentNumber`), como `--dni`.
  const result = parseDni(parseDniNumber(value) ?? '');

  return result.ok ? true : describeInvalidInput('El DNI', result.reason);
}

export function validatePassport(value: string): string | true {
  const result = parsePassport(value);

  return result.ok ? true : describeInvalidInput('El pasaporte', result.reason);
}

/** Opcional: vacío vale. */
export function validateReceiverName(value: string): string | true {
  return value.trim().length <= RECEIVER_NAME_MAX
    ? true
    : describeInvalidInput('El nombre', `tiene que tener hasta ${RECEIVER_NAME_MAX} caracteres`);
}

export function validateCbu(value: string): string | true {
  const result = parseCbu(value);

  return result.ok ? true : describeInvalidCbu(result.reason);
}

/** Como `--alias`: vacio vale (no se informa); si no, de 6 a 20 letras, números, puntos o guiones. */
export function validateOptionalCbuAlias(value: string): string | true {
  if (!value.trim()) {
    return true;
  }

  const result = parseCbuAlias(value);

  return result.ok ? true : describeInvalidCbuAlias(result.reason);
}

export function normalizeDocumentNumber(value: string): number {
  return Number(withoutDocumentSeparators(value));
}

/**
 * Las fechas reciben `now` de quien pregunta: el núcleo no lee el reloj.
 *
 * Una fecha como en los flags: escrita a mano (`5`, `15/11`, `15/11/2026`) o relativa (`hoy`, `ayer`, `mañana`, `+N`, `-N`).
 * El error da los formatos de `dateInputHint`, sin flags (el de una palabra de mes nombra `--sd`, TUI-18), salvo un `+N`
 * demasiado lejano, que dice el tope.
 */
export function validateDate(value: string, now: Date): string | true {
  try {
    parseDateInputAsArcaDate(value, 'day', now);

    return true;
  } catch (error) {
    if (error instanceof InputValidationError) {
      const tooFar = relativeDateTooFarReason(value);

      return tooFar ? `La fecha ${tooFar}.` : `Fecha inválida. ${dateInputHint()}`;
    }

    throw error;
  }
}

/** Fecha del comprobante: la misma ventana que el CLI (`--fecha`), que depende del concepto y del comprobante. */
export function validateBillingDate(
  value: string,
  concept: BillingConcept,
  voucherKind: VoucherKindDefinition,
  now: Date,
): string | true {
  const valid = validateDate(value, now);

  if (valid !== true) {
    return valid;
  }

  const found = findRuleFailure(
    [BILLING_DATE_WINDOW_RULE],
    { billingDate: formatArcaDateAsArgentineDate(parseDateInputAsArcaDate(value, 'day', now)), concept },
    { today: formatDateAsArcaDate(now), voucherKind },
  );

  return found ? (found.failure.question ?? found.failure.message) : true;
}

/**
 * Fecha de la factura o nota E: la misma ventana que `--fecha` en `arcli fe` (`assertExportVoucherDate`, error 1500),
 * que en servicios no pasa del fin de mes.
 */
export function validateExportVoucherDate(value: string, exportType: ExportType, now: Date): string | true {
  const valid = validateDate(value, now);

  if (valid !== true) {
    return valid;
  }

  try {
    assertExportVoucherDate({
      exportType,
      today: formatDateAsArcaDate(now),
      voucherDate: parseDateInputAsArcaDate(value, 'day', now),
    });

    return true;
  } catch (error) {
    if (error instanceof InputValidationError) {
      return error.message;
    }

    throw error;
  }
}

/** Fecha opcional: vacia vale (va la de por defecto); si no, tiene que ser una fecha valida. */
export function validateOptionalDate(value: string, now: Date): string | true {
  return value.trim() ? validateDate(value, now) : true;
}

/**
 * Un entero mayor a 0 (punto de venta, numero de comprobante, actividad); `label` nombra el dato en el error.
 * `limitProblem` es el tope de ARCA, si lo tiene, con su mensaje.
 */
export function validatePositiveInteger(
  label: string,
  limitProblem: (value: number) => string | undefined = () => undefined,
): (value: string) => string | true {
  return (value) => {
    const parsed = parseStrictInteger(value);

    return isPositiveInteger(parsed) ? (limitProblem(parsed) ?? true) : `${label} ${POSITIVE_INTEGER_REASON}.`;
  };
}

export const validatePointOfSale = validatePositiveInteger('El punto de venta');

/** El punto de venta con el que se emite, con el tope de cada servicio: el que rechazan `--pv` y el JSON. */
export const validateIssuingPointOfSale = {
  wsfe: validatePositiveInteger('El punto de venta', (value) =>
    pointOfSaleLimitProblem('El punto de venta', value, 10_004),
  ),
  wsfex: validatePositiveInteger('El punto de venta', (value) =>
    exportPointOfSaleLimitProblem('El punto de venta', value),
  ),
} as const;

/** Punto de venta y numero de un comprobante escritos a mano. */
export interface VoucherNumberValidators {
  readonly number: (value: string) => string | true;
  readonly pointOfSale: (value: string) => string | true;
}

/** Los de un comprobante que se busca: sin tope, como en las consultas. */
export const validateSearchedVoucher: VoucherNumberValidators = {
  number: validatePositiveInteger('El número'),
  pointOfSale: validatePointOfSale,
};

/** Los del asociado de una nota A, B, C o FCE, con los topes de `--apv` y `--ar`. */
export const validateAssociatedVoucher: VoucherNumberValidators = {
  number: validatePositiveInteger('El número', associatedNumberLimitProblem),
  pointOfSale: validatePositiveInteger('El punto de venta', associatedPointOfSaleLimitProblem),
};

/** Los del asociado de una nota E, con el tope de `--apv`. El numero no tiene tope, como `--ar`. */
export const validateExportAssociatedVoucher: VoucherNumberValidators = {
  number: validateSearchedVoucher.number,
  pointOfSale: validatePositiveInteger('El punto de venta', (value) =>
    exportPointOfSaleLimitProblem(EXPORT_ASSOCIATED_POINT_OF_SALE_LABEL, value),
  ),
};

/** Monto opcional: vacio es "no", si no tiene que ser un monto valido. */
export function optionalAmountValidator(label: string): (value: string) => string | true {
  const validate = amountValidator(label);

  return (value) => (value.trim() === '' ? true : validate(value));
}

export function validateExchangeRate(value: string): string | true {
  const result = parseArgentineAmount(value, { maxDecimals: EXCHANGE_RATE_DECIMALS });

  if (!result.ok) {
    return describeInvalidInput('La cotización', result.reason);
  }

  const reason = foreignExchangeRateReason(result.value);

  return reason ? `La cotización ${reason}. Escribí la que acordaste, por ejemplo 1200 o 1.185,50.` : true;
}

/** Cantidad o precio de un item de la E, como `--item`: hasta seis decimales y mayor a 0. */
export function validateItemNumber(label: string): (value: string) => string | true {
  return (value) => {
    const parsed = parseArgentineAmount(value, { maxDecimals: EXCHANGE_RATE_DECIMALS });

    if (!parsed.ok) {
      return describeInvalidInput(label, parsed.reason);
    }

    return true;
  };
}

/**
 * El precio de un item de la E, como en `--item`: hasta seis decimales, con signo, y contra su unidad
 * (`exportItemPriceProblem`): 0 o mas (1800), negativo en la bonificacion (99) y libre en la sena o anticipo (97, 1810).
 */
export function validateExportItemPrice(item: {
  readonly description: string;
  readonly quantity: number;
  readonly unit: number;
}): (value: string) => string | true {
  return (value) => {
    const parsed = parseArgentineAmount(value, { allowNegative: true, maxDecimals: EXCHANGE_RATE_DECIMALS });

    if (!parsed.ok) {
      return describeInvalidInput('El precio', parsed.reason);
    }

    return exportItemPriceProblem({ ...item, unitPrice: parsed.value }) ?? true;
  };
}

/**
 * La unidad de un item de la E escrita por codigo, si no se tiene la tabla de ARCA para compararla: un entero positivo.
 * La 0 no (`unsupportedUnitProblem`, ARCA 1775). Si no esta en la tabla, ARCA la rechaza al emitir (1790).
 */
export function validateExportUnitCode(value: string): string | true {
  const unit = parseStrictInteger(value);
  const problem = unit === undefined ? undefined : unsupportedUnitProblem(unit);

  return problem ?? validatePositiveInteger('La unidad')(value);
}

/** Un codigo de moneda escrito a mano, si no se tiene la tabla de ARCA para compararlo. */
export function validateCurrencyCode(value: string): string | true {
  const code = value.trim();
  const reason =
    currencyCodeLengthReason(code) ?? (/^[a-z0-9]+$/i.test(code) ? undefined : 'solo puede tener letras y números');

  return reason
    ? `${describeInvalidInput('La moneda', reason)} Va el ISO, como EUR, o el código de ARCA, como 060.`
    : true;
}
