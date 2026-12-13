import { describe, expect, it } from 'vitest';

import { amountInPesos, reachesConsumerThreshold } from '../consumer-identification';

/*
 * Tests primero: el tope de la RG 5700/2025 en el asistente decide con el total en pesos exacto, como el comando y el
 * Libro IVA. En punto flotante USD 7.750 a 1290,32258 dan 9.999.999,995 (abajo del tope); en pesos exactos son
 * $ 10.000.000,00. A 1290,322579 son $ 9.999.999,99, un centavo menos.
 */
describe('total en pesos del asistente (consumer-identification.ts)', () => {
  it.fails('pasa el total a pesos exactos, redondeado al centavo', () => {
    expect(amountInPesos({ currencyCode: 'USD', exchangeRate: 1290.32258, totalAmount: 7750 })).toBe(10_000_000);
    expect(amountInPesos({ currencyCode: 'USD', exchangeRate: 1290.322579, totalAmount: 7750 })).toBe(9_999_999.99);
  });

  it.fails('decide el tope igual que con un total en pesos de ese importe', () => {
    expect(reachesConsumerThreshold({ currencyCode: 'ARS', totalAmount: 10_000_000 })).toBe(true);
    expect(reachesConsumerThreshold({ currencyCode: 'USD', exchangeRate: 1290.32258, totalAmount: 7750 })).toBe(true);
    expect(reachesConsumerThreshold({ currencyCode: 'ARS', totalAmount: 9_999_999.99 })).toBe(false);
    expect(reachesConsumerThreshold({ currencyCode: 'USD', exchangeRate: 1290.322579, totalAmount: 7750 })).toBe(false);
  });
});
