import Big from 'big.js';

/*
 * Importes en otra moneda pasados a pesos, en centavos enteros. La cuenta va en decimal exacto (Big), no en punto
 * flotante: `Math.round(45 * 1450.1)` da 65254 porque el producto queda en 65254,4999…, y USD 0,45 a 1450,10 son
 * exactamente $ 652,545. La cotización llega como la guarda ARCLI (texto con hasta 6 decimales, `"1450.100000"`) o
 * como número.
 */

/** Centavos de otra moneda en centavos de pesos: por la cotización, con el medio centavo exacto para arriba. */
export function centsInPesos(cents: number, exchangeRate: number | string): number {
  return new Big(cents).times(exchangeRate).round(0, Big.roundHalfUp).toNumber();
}

/**
 * Las partes de un importe (neto, exento…), en centavos de otra moneda, pasadas a pesos sin que dejen de sumar
 * `total`: cada parte es su conversión exacta redondeada para abajo o para arriba (método del resto mayor). Primero
 * cada parte va para abajo; los centavos que faltan para el total van, de a uno, a las partes con más resto (empate:
 * la parte más grande y, si no, la primera en `parts`). Así:
 *
 * - si redondear cada parte por su lado ya da el total, queda eso mismo (las que suben son las de resto ≥ 0,5);
 * - si no, el centavo que sobra o falta lo absorbe la parte que más cerca estaba de redondear para el otro lado, y
 *   ninguna queda a un centavo o más de su conversión exacta;
 * - una parte en 0 queda en 0 (no tiene resto) y ninguna queda negativa.
 *
 * `total`, en centavos de pesos, es por defecto `centsInPesos` de la suma de las partes; otro tiene que quedar a menos
 * de un centavo de la suma exacta (por ejemplo, el total del comprobante menos su IVA, cada uno con `centsInPesos`).
 * Las partes van sin signo (centavos ≥ 0); el que las use aplica el signo después.
 */
export function partsInPesos<Key extends string>(
  parts: Readonly<Record<Key, number>>,
  exchangeRate: number | string,
  total?: number,
): Record<Key, number> {
  const keys = Object.keys(parts) as Key[];
  const exact = keys.map((key, index) => {
    const value = new Big(parts[key]).times(exchangeRate);
    const floor = value.round(0, Big.roundDown);

    return { floor: floor.toNumber(), index, key, remainder: value.minus(floor), value };
  });
  const target =
    total ??
    exact
      .reduce((sum, { value }) => sum.plus(value), new Big(0))
      .round(0, Big.roundHalfUp)
      .toNumber();
  const rounding = exact
    .filter(({ remainder }) => remainder.gt(0))
    .toSorted(
      (left, right) => right.remainder.cmp(left.remainder) || right.value.cmp(left.value) || left.index - right.index,
    );
  const missing = target - exact.reduce((sum, { floor }) => sum + floor, 0);

  if (missing < 0 || missing > rounding.length) {
    throw new Error(`El total en pesos (${target}) no sale de redondear las partes: está a un centavo o más.`);
  }

  const result = Object.fromEntries(exact.map(({ floor, key }) => [key, floor])) as Record<Key, number>;

  for (const { key } of rounding.slice(0, missing)) {
    result[key] += 1;
  }

  return result;
}
