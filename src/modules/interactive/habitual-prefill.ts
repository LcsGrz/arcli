import { DEFAULT_CURRENCY_CODE } from '../billing/billing.constants';
import { isForeignCurrency } from '../billing/billing.currency';
import type { BillingCommandInput, BillingConcept, BillingIvaRate } from '../billing/billing.schemas';
import type { VoucherKindDefinition } from '../billing/billing.types';
import { toIsoCurrencyCode } from '../billing/currency-codes';
import { type BillingHabitual, billingHabitualFor } from '../clients/client-habitual';
import type { ArcliConfig } from '../config/config.schemas';

import { type AdvancedOptions, type BillingOptionalsContext, configExchangeRateFor } from './billing-optionals';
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
 * Los opcionales con los valores habituales del cliente que sirven para el comprobante (`billingHabitualFor`): la
 * moneda arranca como la tomaría el CLI sin `--cm`, la alícuota marcada, y la descripción y la condición de venta en
 * "Descripción y condición de venta del PDF". Sin valores habituales, los mismos opcionales.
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

  return {
    ...withCurrency,
    ...(values.alicuotaIva === undefined ? {} : { ivaRate: values.alicuotaIva as BillingIvaRate }),
    ...(values.descripcion === undefined ? {} : { pdfDescription: values.descripcion }),
    ...(values.condicionVenta === undefined ? {} : { saleCondition: values.condicionVenta }),
  };
}

/**
 * Los valores habituales del cliente que sigue siendo el receptor y sirven para el comprobante: los pasos que los
 * precargan dependen de esto (`HABITUAL_DEPENDENCY`), así otro cliente vuelve a precargar con los suyos o con la config.
 */
export function habitualOfReceiver(
  state: Parameters<typeof activeSavedClient>[0],
  voucherKind: Pick<VoucherKindDefinition, 'letter'> | undefined,
): BillingHabitual | undefined {
  const client = activeSavedClient(state);
  const values = client && billingHabitualFor(client.habitual, voucherKind).values;

  return values && Object.keys(values).length > 0 ? values : undefined;
}

/**
 * Con qué arranca "Descripción y condición de venta del PDF": solo con un cliente que tiene alguna de las dos (si no,
 * ese opcional no se ofrece). La condición de la config es la que va si el cliente no tiene una.
 */
export function savedClientPdfOf(
  state: Parameters<typeof activeSavedClient>[0],
  voucherKind: Pick<VoucherKindDefinition, 'letter'> | undefined,
  config: Pick<ArcliConfig, 'condicionVenta'>,
): BillingOptionalsContext['savedClientPdf'] {
  const client = activeSavedClient(state);
  const values = client && billingHabitualFor(client.habitual, voucherKind).values;

  return client && (values?.descripcion !== undefined || values?.condicionVenta !== undefined)
    ? { client: client.link.id, configSaleCondition: config.condicionVenta }
    : undefined;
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
 * Lo que la entrada toma de los valores habituales además de los opcionales: qué datos del PDF son los suyos sin cambiar
 * (no los escribió quien factura) y la alícuota que no sirve para el comprobante, para el aviso de la vista previa
 * (`ignoredHabitualWarnings`). Solo mientras el cliente sea el receptor.
 */
export function habitualInputFields(
  client: SavedClientChoice | undefined,
  voucherKind: Pick<VoucherKindDefinition, 'letter'> | undefined,
  pdf: Pick<AdvancedOptions, 'pdfDescription' | 'saleCondition'>,
): Pick<BillingCommandInput, 'fromSavedClient' | 'savedClientIgnored'> {
  if (!client) {
    return {};
  }

  const { ignored, values } = billingHabitualFor(client.habitual, voucherKind);
  const fromSavedClient = [
    ...(values.descripcion !== undefined && values.descripcion === pdf.pdfDescription
      ? (['pdfDescription'] as const)
      : []),
    ...(values.condicionVenta !== undefined && values.condicionVenta === pdf.saleCondition
      ? (['saleCondition'] as const)
      : []),
  ];

  return {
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
