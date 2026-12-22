import Big from 'big.js';

/** Decimales de un importe en ARCA. */
export const AMOUNT_DECIMALS = 2;

/** Decimales de una cotizacion en ARCA (MonCotiz). */
export const EXCHANGE_RATE_DECIMALS = 6;

export type ArgentineAmountResult =
  { readonly ok: true; readonly value: number } | { readonly ok: false; readonly reason: string };

/** El motivo de un monto o una cotizacion en 0 o negativos. */
const GREATER_THAN_ZERO_REASON = 'tiene que ser mayor a 0';

/** El motivo de un numero que tiene que ser mayor a 0 y no lo es, o `undefined`. */
export function greaterThanZeroReason(value: number): string | undefined {
  return value > 0 ? undefined : GREATER_THAN_ZERO_REASON;
}

function decimalsReason(maxDecimals: number): string {
  return `usá hasta ${maxDecimals} decimales`;
}

/** El motivo de un numero (el JSON de `--cargar`) con decimales de mas, o `undefined`: el de `parseArgentineAmount`. */
export function tooManyDecimalsReason(value: number, maxDecimals: number): string | undefined {
  return Number.isFinite(value) && !hasAtMostDecimals(value, maxDecimals) ? decimalsReason(maxDecimals) : undefined;
}

const FORMAT_HINT = 'usá punto para miles y coma para decimales, por ejemplo 15000, 15.000 o 1.500,50';

/**
 * Un espacio en el medio no se saca: PowerShell cambia la coma sin comillas por un espacio (`1500,50` llega `1500 50`)
 * y sacarlo daria 150050. Tampoco se adivina: `1500 5` puede ser `1500,5` o `1500,05`.
 */
export const SPACED_AMOUNT_REASON = 'no puede tener espacios entre los números';

/** El motivo de un monto mal escrito en la terminal (un flag o `config establecer`). Con un espacio en el medio, lo mas probable es PowerShell y la coma. */
export function amountFlagReason(reason: string): string {
  return reason === SPACED_AMOUNT_REASON
    ? `${reason}. En PowerShell, un monto con coma va entre comillas: "1500,50"`
    : reason;
}

/** El motivo por el que no sirve un importe que ya es un numero (el JSON de `--cargar`): los de `parseArgentineAmount`. */
export function amountReason(value: number, maxDecimals = AMOUNT_DECIMALS): string | undefined {
  return tooManyDecimalsReason(value, maxDecimals) ?? greaterThanZeroReason(value);
}

/**
 * Interpreta un monto escrito como en Argentina: el punto separa miles y la coma separa decimales.
 * `15000`, `15.000`, `1500,50` y `1.500,50` son validos; `1500.50` no, porque un grupo de miles
 * siempre tiene 3 digitos. Acepta un `$` adelante y espacios alrededor, no entre los numeros.
 */
export function parseArgentineAmount(
  raw: string,
  options: {
    /** El 0 vale: lo que se consulta y no se emite (WSCDC, `ImpTotal` >= 0). Al emitir, un monto es mayor a 0. */
    readonly allowZero?: boolean;
    /**
     * Con signo: un `-` adelante (`-10`, `-$ 10` o `$ -10`) da un negativo, y el 0 vale. Solo el precio de un item de la
     * E, que puede ser una bonificacion o un anticipo que se descuenta (1810, WSFEX v3.1.0).
     */
    readonly allowNegative?: boolean;
    readonly maxDecimals?: number;
  } = {},
): ArgentineAmountResult {
  const maxDecimals = options.maxDecimals ?? AMOUNT_DECIMALS;
  const unsigned = raw
    .trim()
    .replace(/^[-$\s]+/, (prefix) => prefix.replace(/\s/g, ''))
    .replace(/^\$/, '');
  const negative = unsigned.startsWith('-');
  const value = negative ? unsigned.slice(1).replace(/^\$/, '') : unsigned;

  if (/[\d.,]\s+[\d.,]/.test(value)) {
    return { ok: false, reason: SPACED_AMOUNT_REASON };
  }

  const match = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/.exec(value);

  if (!match) {
    return { ok: false, reason: /^\d+\.\d{1,2}$/.test(value) ? 'usá coma para los decimales' : FORMAT_HINT };
  }

  const [, integerPart = '', decimalPart = ''] = match;

  if (decimalPart.length > maxDecimals) {
    return { ok: false, reason: decimalsReason(maxDecimals) };
  }

  const amount = Number(`${integerPart.replace(/\./g, '')}.${decimalPart || '0'}`);

  if (options.allowNegative && Number.isFinite(amount)) {
    return { ok: true, value: negative && amount !== 0 ? -amount : amount };
  }

  if (!Number.isFinite(amount) || negative || (amount === 0 && !options.allowZero)) {
    return { ok: false, reason: options.allowZero ? 'tiene que ser 0 o más' : GREATER_THAN_ZERO_REASON };
  }

  return { ok: true, value: amount };
}

/**
 * Redondea a centavos con Big y mitad hacia arriba, como los importes de billing: `1.005` da `1.01`, que con
 * `Math.round(value * 100)` daba `1` por el punto flotante. Con signo, la mitad se aleja del cero (`-1.005` da
 * `-1.01`), simetrico a los positivos, igual que `Big.roundHalfUp` en billing. Un valor no finito sale igual.
 */
export function roundToCents(value: number): number {
  return Number.isFinite(value) ? new Big(value).round(AMOUNT_DECIMALS, Big.roundHalfUp).toNumber() : value;
}

/** Escribe un numero como lo lee `parseArgentineAmount`: `1234.5` pasa a `1234,50`. */
export function formatArgentineAmountInput(value: number): string {
  const [integer = '', decimals] = String(value).split('.');

  return decimals ? `${integer},${decimals.padEnd(AMOUNT_DECIMALS, '0')}` : integer;
}

const AMOUNT_FORMATTER = new Intl.NumberFormat('es-AR', {
  maximumFractionDigits: AMOUNT_DECIMALS,
  minimumFractionDigits: AMOUNT_DECIMALS,
});

/** Importe para leer, sin simbolo: `1500` pasa a `1.500` y `1500.5` a `1.500,50`. Sin centavos no se muestra `,00`. */
export function formatArgentineAmount(value: number): string {
  return AMOUNT_FORMATTER.format(value).replace(/,00$/, '');
}

/**
 * Importe con centavos siempre, `,00` incluido: `1500` pasa a `1.500,00`. Para un documento fiscal, como las leyendas
 * del PDF, donde el importe va con dos decimales como en los comprobantes de ARCA.
 */
export function formatArgentineAmountWithCents(value: number): string {
  return AMOUNT_FORMATTER.format(value);
}

const NUMBER_FORMATTER = new Intl.NumberFormat('es-AR');

/**
 * Un numero que no es un importe (un documento, una cantidad), con punto para los miles: `20123456` pasa a
 * `20.123.456`. Con decimales, hasta 3 y redondeados, como `Intl.NumberFormat('es-AR')` por defecto.
 */
export function formatArgentineNumber(value: number): string {
  return NUMBER_FORMATTER.format(value);
}

/** Un porcentaje como se lee, con coma para los decimales: `10.5` pasa a `10,5%` y `21` a `21%`. */
export function formatArgentinePercentage(rate: number | string): string {
  return `${String(rate).replace('.', ',')}%`;
}

const EXCHANGE_RATE_FORMATTER = new Intl.NumberFormat('es-AR', {
  maximumFractionDigits: EXCHANGE_RATE_DECIMALS,
  minimumFractionDigits: AMOUNT_DECIMALS,
});

/** Cotizacion para leer: es un precio, asi que lleva 2 decimales o mas: `1.250`, `1.250,50`, `1.250,123456`. */
export function formatExchangeRate(value: number): string {
  return EXCHANGE_RATE_FORMATTER.format(value).replace(/,00$/, '');
}

/** Importe en pesos para leer: `$ 1.500` o `$ 1.500,50`, con el espacio que usa la plantilla del PDF. */
export function formatArgentineMoney(value: number): string {
  return `$ ${formatArgentineAmount(value)}`;
}

/** `true` si el numero no tiene mas de `decimals` decimales: 100.55 si, 100.555 no. */
export function hasAtMostDecimals(value: number, decimals: number): boolean {
  return Number.isFinite(value) && new Big(value).round(decimals, Big.roundDown).eq(value);
}
