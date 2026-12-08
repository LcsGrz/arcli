import { DEFAULT_CURRENCY_CODE } from '../billing/billing.constants';
import { isForeignCurrency } from '../billing/billing.currency';
import type { BillingCommandInput, BillingConcept, BillingIvaRate } from '../billing/billing.schemas';
import type { VoucherKindDefinition } from '../billing/billing.types';
import { toIsoCurrencyCode } from '../billing/currency-codes';
import { billingHabitualFor } from '../clients/client-habitual';
import type { ArcliConfig } from '../config/config.schemas';

import { type AdvancedOptions, configExchangeRateFor } from './billing-optionals';
import { activeSavedClient, type SavedClientChoice } from './saved-client-choice';

/*
 * Los valores habituales del cliente guardado en el asistente de A, B y C (también FCE, recibos y notas por período):
 * llegan precargados como los usaría `--cliente` (flags > `--cargar` > cliente > config) y se cambian antes de emitir
 * sin tocar lo guardado. Lo que no sirve para el comprobante (la alícuota en una C) no se carga y se avisa en la vista
 * previa, con el mismo aviso que el comando.
 */

type CurrencyConfig = Pick<ArcliConfig, 'cotizacionPorDefecto' | 'monedaPorDefecto'>;

/** La moneda de los opcionales para un código: pesos, o la extranjera con la cotización de la config si el CLI la toma. */
function currencyOptions(
  config: CurrencyConfig,
  currencyCode: string,
): Pick<AdvancedOptions, 'currencyCode' | 'exchangeRate' | 'exchangeRateSource' | 'sameCurrency'> {
  if (!isForeignCurrency({ currencyCode })) {
    return {
      currencyCode: DEFAULT_CURRENCY_CODE,
      exchangeRate: undefined,
      exchangeRateSource: undefined,
      sameCurrency: false,
    };
  }

  const rate = configExchangeRateFor(config, currencyCode);

  return {
    currencyCode: toIsoCurrencyCode(currencyCode),
    exchangeRate: rate,
    exchangeRateSource: rate === undefined ? undefined : 'config',
    sameCurrency: false,
  };
}

/**
 * Los opcionales con la moneda y la alícuota habituales del cliente que sirven para el comprobante
 * (`billingHabitualFor`): la moneda arranca como la tomaría el CLI sin `--cm` y la alícuota, marcada. Sin valores
 * habituales, los mismos opcionales.
 */
export function advancedWithHabitual(
  advanced: AdvancedOptions,
  client: Pick<SavedClientChoice, 'habitual'> | undefined,
  voucherKind: Pick<VoucherKindDefinition, 'letter'> | undefined,
  config: CurrencyConfig,
): AdvancedOptions {
  if (!client) {
    return advanced;
  }

  const { values } = billingHabitualFor(client.habitual, voucherKind);
  const withCurrency =
    values.codigoMoneda === undefined ? advanced : { ...advanced, ...currencyOptions(config, values.codigoMoneda) };

  return values.alicuotaIva === undefined
    ? withCurrency
    : { ...withCurrency, ivaRate: values.alicuotaIva as BillingIvaRate };
}

/** El concepto habitual del cliente que sigue siendo el receptor, para marcarlo en "¿Qué estás facturando?". */
export function habitualConcept(state: Parameters<typeof activeSavedClient>[0]): BillingConcept | undefined {
  return activeSavedClient(state)?.habitual.concepto as BillingConcept | undefined;
}

/** La alícuota habitual que sirve para el comprobante, para marcarla en la pregunta de la alícuota de una nota. */
export function habitualIvaRate(
  state: Parameters<typeof activeSavedClient>[0],
  voucherKind: Pick<VoucherKindDefinition, 'letter'> | undefined,
): BillingIvaRate | undefined {
  const client = activeSavedClient(state);

  return client && (billingHabitualFor(client.habitual, voucherKind).values.alicuotaIva as BillingIvaRate | undefined);
}

/**
 * Lo que la entrada toma de los valores habituales además de lo que se pregunta: la descripción y la condición de venta
 * (arrancan escritas en las preguntas del PDF) y la alícuota que no sirve para el comprobante, para el aviso de la
 * vista previa (`ignoredHabitualWarnings`). Solo mientras el cliente sea el receptor.
 */
export function habitualInputFields(
  client: SavedClientChoice | undefined,
  voucherKind: Pick<VoucherKindDefinition, 'letter'> | undefined,
): Pick<BillingCommandInput, 'fromSavedClient' | 'pdfDescription' | 'saleCondition' | 'savedClientIgnored'> {
  if (!client) {
    return {};
  }

  const { ignored, values } = billingHabitualFor(client.habitual, voucherKind);
  const fromSavedClient = [
    ...(values.descripcion === undefined ? [] : (['pdfDescription'] as const)),
    ...(values.condicionVenta === undefined ? [] : (['saleCondition'] as const)),
  ];

  return {
    ...(values.descripcion === undefined ? {} : { pdfDescription: values.descripcion }),
    ...(values.condicionVenta === undefined ? {} : { saleCondition: values.condicionVenta }),
    ...(fromSavedClient.length > 0 ? { fromSavedClient } : {}),
    ...(ignored.length > 0 ? { savedClientIgnored: [...ignored] } : {}),
  };
}

/** Si el cliente tiene una alícuota habitual que sirve: el 21% del CLI sin `--alicuota` ya no es lo que pondría `--cliente`. */
export function hasHabitualIvaRate(
  client: Pick<SavedClientChoice, 'habitual'> | undefined,
  voucherKind: Pick<VoucherKindDefinition, 'letter'> | undefined,
): boolean {
  return client !== undefined && billingHabitualFor(client.habitual, voucherKind).values.alicuotaIva !== undefined;
}
