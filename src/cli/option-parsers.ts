import { InputValidationError } from '../lib/errors/app-error';
import { describeInvalidInput } from '../lib/errors/input-issue';
import { parseCountryCuit } from '../lib/identity/country-cuit';
import { type CuitParseResult, parseCuit } from '../lib/identity/cuit';
import { parsePassport, passportDigitsSuggestion } from '../lib/identity/passport';
import { amountFlagReason, parseArgentineAmount } from '../lib/numbers/argentine-amount';
import { parseDocumentNumber, parseStrictInteger, POSITIVE_INTEGER_REASON } from '../lib/numbers/strict-integer';
import { expandTypedPath } from '../lib/paths/dropped-path';

/** Montos como en Argentina: punto para miles y coma para decimales. Mayores a 0, salvo con `allowZero`. */
export function amountOption(
  flag: string,
  maxDecimals?: number,
  options: { readonly allowZero?: boolean } = {},
): (value: string) => number {
  return (value) => {
    const result = parseArgentineAmount(value, { allowZero: options.allowZero, maxDecimals });

    if (!result.ok) {
      throw new InputValidationError(describeInvalidInput(`\`${flag}\``, amountFlagReason(result.reason), value));
    }

    return result.value;
  };
}

/** Entero solo con digitos: `--pv 3a` es un error, no un 3. El 0 pasa de aca y lo rechaza la regla de cada dato. */
export function integerOption(flag: string): (value: string) => number {
  return (value) => {
    const parsed = parseStrictInteger(value);

    if (parsed === undefined) {
      throw new InputValidationError(describeInvalidInput(`\`${flag}\``, POSITIVE_INTEGER_REASON, value));
    }

    return parsed;
  };
}

function digitsOption(flag: string, parse: (value: string) => CuitParseResult): (value: string) => string {
  return (value) => {
    const result = parse(value);

    if (!result.ok) {
      throw new InputValidationError(describeInvalidInput(`\`${flag}\``, result.reason, value));
    }

    return result.value;
  };
}

/** CUIT o CUIL: acepta guiones y puntos (`20-33333333-4`) y chequea el digito verificador. */
export const cuitOption = (flag: string): ((value: string) => string) => digitsOption(flag, parseCuit);

/** El CUIT del país de una E, con o sin guiones: que exista en la tabla de ARCA se mira al facturar. */
export function countryCuitOption(flag: string): (value: string) => number {
  const readDigits = digitsOption(flag, parseCountryCuit);

  return (value) => Number(readDigits(value));
}

/** La ruta de un archivo o de una carpeta, en un flag o en un argumento: con `~` y sin las comillas de afuera. */
export const pathOption = (value: string): string => expandTypedPath(value);

/** CUIT, CUIL o DNI: acepta guiones, puntos y espacios (`20-11111111-2`). `reason` es el motivo de su regla. */
export function documentNumberOption(
  flag: string,
  reason: string,
  parse: (value: string) => number | undefined = parseDocumentNumber,
): (value: string) => number {
  return (value) => {
    const parsed = parse(value);

    if (parsed === undefined) {
      throw new InputValidationError(describeInvalidInput(`\`${flag}\``, reason, value));
    }

    return parsed;
  };
}

/** Un pasaporte: con letras, el error muestra el flag con sus dígitos (no se sacan solas). */
export function passportOption(flag: string): (value: string) => number {
  return (value) => {
    const result = parsePassport(value);

    if (!result.ok) {
      throw new InputValidationError(
        describeInvalidInput(`\`${flag}\``, result.reason, value),
        undefined,
        result.digits && passportDigitsSuggestion(`${flag} ${result.digits}`),
      );
    }

    return Number(result.value);
  };
}

/** Un flag que se puede repetir: cada valor se suma a los anteriores. */
export function repeatable<T>(parse: (value: string) => T): (value: string, previous: unknown) => unknown {
  return (value, previous) => [...(Array.isArray(previous) ? (previous as T[]) : []), parse(value)];
}
