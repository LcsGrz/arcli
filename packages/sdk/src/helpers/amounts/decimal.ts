import { ArcaError } from '../../arca/transport/errors.js';

/** Un número decimal exacto: `units / 10^scale`. */
export interface Decimal {
  readonly scale: number;
  readonly units: bigint;
}

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });

/** Un importe, una cantidad o un porcentaje, sin signo. Un `number` vale por cómo se escribe: 0,1 es 0,1. */
export function readDecimal(value: number | string, name: string, maxDecimals: number): Decimal {
  const [, integer = '', fraction = ''] = /^(\d{1,15})(?:\.(\d+))?$/.exec(String(value)) ?? [];

  if (integer === '') {
    throw invalid(`${name} tiene que ser un número sin signo, con punto para los decimales: 1500.50.`);
  }

  if (fraction.length > maxDecimals) {
    throw invalid(`${name} puede tener hasta ${maxDecimals} decimales.`);
  }

  return { scale: fraction.length, units: BigInt(integer + fraction) };
}

export function multiply(left: Decimal, right: Decimal): Decimal {
  return { scale: left.scale + right.scale, units: left.units * right.units };
}

/** `numerator / denominator`, los dos sin signo, al entero más cercano; la mitad exacta, al par, como pide ARCA. */
export function divideHalfEven(numerator: bigint, denominator: bigint): bigint {
  const floor = numerator / denominator;
  const twice = (numerator % denominator) * 2n;
  const up = twice > denominator || (twice === denominator && floor % 2n === 1n);

  return up ? floor + 1n : floor;
}

export function toCents({ scale, units }: Decimal): bigint {
  return divideHalfEven(units * 100n, 10n ** BigInt(scale));
}

/** Los centavos como importe. Hasta 13 enteros, lo que admite ARCA, un `number` los tiene exactos. */
export function fromCents(cents: bigint): number {
  return Number(cents) / 100;
}

/**
 * Reparte `total` según `weights`, sin que sobre ni falte un centavo: cada parte va para abajo y los centavos que faltan
 * van a las que más cerca estaban del siguiente. `total` no puede pasar la suma de `weights`.
 */
export function distribute(total: bigint, weights: readonly bigint[]): readonly bigint[] {
  const sum = weights.reduce((accumulated, weight) => accumulated + weight, 0n);

  if (sum === 0n) {
    return weights.map(() => 0n);
  }

  const parts = weights.map((weight, index) => ({
    floor: (total * weight) / sum,
    index,
    remainder: (total * weight) % sum,
  }));
  const missing = total - parts.reduce((accumulated, { floor }) => accumulated + floor, 0n);
  const raised = new Set(
    parts
      .toSorted((left, right) => Number(right.remainder - left.remainder) || left.index - right.index)
      .slice(0, Number(missing))
      .map(({ index }) => index),
  );

  return parts.map(({ floor, index }) => (raised.has(index) ? floor + 1n : floor));
}
