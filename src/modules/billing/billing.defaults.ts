import { isSameCbu } from '../../lib/identity/cbu';
import { type BankAccount, listBankAccounts } from '../config/bank-accounts';
import { type ArcliConfig, isPadronLookupEnabled } from '../config/config.schemas';

import { DEFAULT_EXCHANGE_RATE } from './billing.constants';
import type { BillingCommandInput } from './billing.schemas';

/** Lo que la config completa cuando no lo dicen ni los flags ni el JSON. */
export interface BillingDefaults {
  readonly defaultIvaRate?: BillingCommandInput['ivaRate'];
  readonly defaultCbu?: string;
  readonly defaultCbuAlias?: string;
  /** Las cuentas guardadas cuando ninguna es la predeterminada: el error de una FCE sin CBU las nombra. */
  readonly bankAccountsWithoutDefault?: readonly BankAccount[];
  /** Las cuentas guardadas: `--cuenta` y la clave `cuenta` eligen una, y dan el alias de un CBU guardado. */
  readonly bankAccounts?: readonly BankAccount[];
  readonly defaultConcept?: BillingCommandInput['concept'];
  readonly defaultCurrencyCode?: string;
  readonly defaultEmit?: boolean;
  readonly defaultExchangeRate?: number;
  /** El punto de venta de la config: el de la nota es el de su asociado propio. */
  readonly defaultPointOfSale?: number;
  /** El CUIT emisor, para saber si un asociado es propio. */
  readonly emitterCuit?: number;
  readonly defaultIvaCondition?: BillingCommandInput['ivaCondition'];
  /** Con un CUIT y sin IVA receptor explicito, se va a consultar el padron: no hace falta un default. */
  readonly lookupIvaConditionInPadron?: boolean;
}

/**
 * El alias guardado del CBU que va en el comprobante: el de su cuenta, aunque no sea la predeterminada. Una cuenta sin
 * alias va sin alias, y un CBU que no está guardado, también: el de otra cuenta no es suyo.
 */
export function savedCbuAlias(
  defaults: Pick<BillingDefaults, 'bankAccounts' | 'defaultCbu' | 'defaultCbuAlias'>,
  cbu: string | undefined,
): string | undefined {
  const account = cbu === undefined ? undefined : defaults.bankAccounts?.find((saved) => isSameCbu(saved.cbu, cbu));

  if (account) {
    return account.alias;
  }

  return isSameCbu(defaults.defaultCbu, cbu) ? defaults.defaultCbuAlias : undefined;
}

type BillingVoucherConfig = Pick<
  ArcliConfig,
  'aliasCbu' | 'alicuotaPorDefecto' | 'cbu' | 'cotizacionPorDefecto' | 'cuentas' | 'monedaPorDefecto'
>;

/** La parte de `billingDefaultsFromConfig` que usa el asistente: alícuota, CBU, alias y moneda. */
export function billingVoucherDefaults(config: BillingVoucherConfig) {
  const { accounts, predeterminada } = listBankAccounts(config);

  return {
    bankAccounts: accounts.length === 0 ? undefined : accounts,
    bankAccountsWithoutDefault: predeterminada || accounts.length === 0 ? undefined : accounts,
    defaultCbu: config.cbu,
    defaultCbuAlias: config.aliasCbu,
    defaultCurrencyCode: config.monedaPorDefecto,
    // `conf` guarda el default 1 en el archivo: 1 es lo mismo que no tenerla, y en moneda extranjera no es valida.
    defaultExchangeRate:
      config.cotizacionPorDefecto === DEFAULT_EXCHANGE_RATE ? undefined : config.cotizacionPorDefecto,
    defaultIvaRate: config.alicuotaPorDefecto,
  } satisfies BillingDefaults;
}

/** Los defaults de la config que completan lo que no viene por flags ni por JSON. */
export function billingDefaultsFromConfig(config: ArcliConfig): BillingDefaults {
  return {
    ...billingVoucherDefaults(config),
    defaultConcept: config.conceptoPorDefecto,
    defaultEmit: config.output.emitirPorDefecto,
    defaultIvaCondition: config.ivaReceptorPorDefecto,
    defaultPointOfSale: config.puntoVentaPorDefecto,
    emitterCuit: config.cuit === undefined ? undefined : Number(config.cuit),
    lookupIvaConditionInPadron: isPadronLookupEnabled(config),
  };
}
