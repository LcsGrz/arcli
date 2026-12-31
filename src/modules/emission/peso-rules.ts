import { InputValidationError } from '../../lib/errors/app-error';
import { DEFAULT_EXCHANGE_RATE } from '../catalog/currency-defaults';

/** Las reglas de un comprobante en pesos, para A, B, C, FCE y la E. Que la moneda sea el peso lo sabe quien llama. */

/** El pago en la misma moneda (`CanMisMonExt`) no va en pesos: error 10241 en WSFEv1 v4.8 y 1605 en WSFEX. */
export function assertNotSameCurrencyInPesos(sameCurrency: boolean | undefined): void {
  if (sameCurrency) {
    throw new InputValidationError('`--misma-moneda` solo aplica a comprobantes en moneda extranjera.');
  }
}

/**
 * En pesos la cotizacion es 1 (10039 en WSFEv1); sin cotizacion escrita, nada. `fix` dice como arreglarlo segun de donde
 * vino el dato; `question` es el texto del asistente, que no nombra flags.
 */
export function pesoRateFailure(
  rate: number | undefined,
  fix = 'Sacá `--cotizacion-moneda` o usá `--cm 1`.',
): { readonly message: string; readonly question: string } | undefined {
  if (rate === undefined || rate === DEFAULT_EXCHANGE_RATE) {
    return undefined;
  }

  const question = 'En pesos la cotización tiene que ser 1.';

  return { message: `${question} ${fix}`, question };
}
