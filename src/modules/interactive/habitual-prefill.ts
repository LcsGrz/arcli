import { isForeignCurrency } from '../billing/billing.currency';
import type { BillingCommandInput } from '../billing/billing.schemas';
import { isSameCurrency, toIsoCurrencyCode } from '../catalog/currency-codes';
import { DEFAULT_CURRENCY_CODE } from '../catalog/currency-defaults';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import type { BillingConcept, BillingIvaRate } from '../catalog/voucher-values';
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
  // Con la familia: sin ella, `billingHabitualFor` saca la cuenta de la FCE y la lista no se entera si cambia.
  voucherKind: Pick<VoucherKindDefinition, 'family' | 'letter'> | undefined,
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
 * Si la moneda de la entrada es la habitual del cliente tal como la pone `--cliente`: la misma, sin `--misma-moneda` ni
 * una cotización escrita. Entonces el comando equivalente no lleva `--moneda` y el CLI la marca como del cliente.
 */
export function currencyFromSavedClient(
  input: Partial<Pick<BillingCommandInput, 'currencyCode' | 'exchangeRate' | 'exchangeRateSource' | 'sameCurrency'>>,
  habitual: Pick<BillingHabitual, 'codigoMoneda'> | undefined,
): boolean {
  return (
    habitual?.codigoMoneda !== undefined &&
    input.currencyCode !== undefined &&
    isSameCurrency(habitual.codigoMoneda, input.currencyCode) &&
    !input.sameCurrency &&
    !(input.exchangeRate && !input.exchangeRateSource)
  );
}

/** La entrada del asistente que mira `habitualInputFields`: lo que puede venir del cliente. */
type HabitualInputSource = Partial<
  Pick<
    BillingCommandInput,
    | 'currencyCode'
    | 'exchangeRate'
    | 'exchangeRateSource'
    | 'ivaRate'
    | 'pdfDescription'
    | 'receiverAddress'
    | 'receiverName'
    | 'saleCondition'
    | 'sameCurrency'
  >
>;

/**
 * Lo que la entrada toma de los valores habituales: qué datos son los del cliente sin cambiar (los que el comando
 * equivalente no escribe, así pegado marca lo mismo) y la alícuota que no sirve para el comprobante, para el aviso de
 * la vista previa (`ignoredHabitualWarnings`). Solo mientras el cliente sea el receptor.
 */
export function habitualInputFields(
  client: SavedClientChoice | undefined,
  voucherKind: Pick<VoucherKindDefinition, 'letter'> | undefined,
  input: HabitualInputSource,
): Pick<BillingCommandInput, 'fromSavedClient' | 'savedClientIgnored'> {
  if (!client) {
    return {};
  }

  const { ignored, values } = billingHabitualFor(client.habitual, voucherKind);
  const same = (value: unknown, current: unknown) => value !== undefined && value === current;
  // En el orden del comando (`HABITUAL_INPUT_FIELDS` de billing.input.ts), así la entrada es la misma que pegada. El
  // concepto no: el comando siempre lo escribe.
  const fromSavedClient = [
    ...(same(values.alicuotaIva, input.ivaRate) ? (['ivaRate'] as const) : []),
    ...(currencyFromSavedClient(input, values) ? (['currencyCode'] as const) : []),
    ...(same(values.condicionVenta, input.saleCondition) ? (['saleCondition'] as const) : []),
    ...(same(values.descripcion, input.pdfDescription) ? (['pdfDescription'] as const) : []),
    // El nombre y el domicilio, si son los del cliente: el comando equivalente no los escribe (`buildEquivalentCommand`).
    ...(same(client.name, input.receiverName) ? (['receiverName'] as const) : []),
    ...(same(client.address, input.receiverAddress) ? (['receiverAddress'] as const) : []),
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

/** La cuenta bancaria habitual del receptor: el nombre que guarda el cliente y cómo se lo nombra en pantalla. */
export interface HabitualBankAccount {
  readonly client: string;
  readonly cuenta: string;
}

/**
 * La cuenta habitual del cliente que sigue siendo el receptor, solo en una factura FCE (`billingHabitualFor`): la
 * lista de cuentas arranca en ella y, sin elegir, va esa, como con `--cliente`. Puede no estar guardada: entonces se
 * avisa y arranca en la predeterminada (decidido el 11/12).
 */
export function habitualBankAccountOf(
  state: Parameters<typeof activeSavedClient>[0],
  voucherKind: Pick<VoucherKindDefinition, 'family' | 'letter'> | undefined,
): HabitualBankAccount | undefined {
  const client = activeSavedClient(state);
  const cuenta = client && billingHabitualFor(client.habitual, voucherKind).values.cuenta;

  return client && cuenta !== undefined ? { client: client.name ?? client.ref, cuenta } : undefined;
}

/**
 * El aviso de una cuenta habitual que ya no está guardada: el asistente no corta (el comando sí, con
 * `missingHabitualBankAccountError`) y arranca en `start`, la predeterminada o la única. `asked`: se pregunta la cuenta
 * (con una sola, no: va esa). Dice cómo arreglarla para las próximas, en el asistente: sin cuentas guardadas, sacarla.
 */
export function missingHabitualBankAccountNotice(
  habitual: HabitualBankAccount,
  { asked, start }: { readonly asked: boolean; readonly start: { readonly nombre: string } | undefined },
): string {
  const next = !start ? 'escribí el CBU' : asked ? `va ${start.nombre}, salvo que elijas otra` : `va ${start.nombre}`;
  // Sin cuentas guardadas no hay otra que elegirle: solo se le puede sacar.
  const fix = start ? 'elegile otra o sacala' : 'sacala';

  return `La cuenta bancaria habitual de ${habitual.client} (${habitual.cuenta}) ya no está guardada: ${next}. Para las próximas facturas, ${fix} en Clientes > Editar.`;
}
