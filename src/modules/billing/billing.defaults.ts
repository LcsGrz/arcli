import { DEFAULT_EXCHANGE_RATE } from '../catalog/currency-defaults';
import {
  automaticBankAccountName,
  type BankAccount,
  type BankAccounts,
  findBankAccount,
  listBankAccounts,
} from '../config/bank-accounts';
import { type ArcliConfig, isPadronLookupEnabled } from '../config/config.schemas';

import type { BillingCommandInput } from './billing.schemas';

/** Lo que la config completa cuando no lo dicen ni los flags ni el JSON. */
export interface BillingDefaults {
  readonly defaultIvaRate?: BillingCommandInput['ivaRate'];
  readonly defaultCbu?: string;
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

/** Las cuentas guardadas con su predeterminada (la del CBU de la config), para `resolveBankAccountChoice`. */
export function savedBankAccounts(defaults: Pick<BillingDefaults, 'bankAccounts' | 'defaultCbu'>): BankAccounts {
  const accounts = defaults.bankAccounts ?? [];
  const { defaultCbu } = defaults;

  if (defaultCbu === undefined) {
    return { accounts };
  }

  // Unos defaults sin la lista (armados a mano) igual tienen la predeterminada: el CBU, sin alias.
  const predeterminada = findBankAccount(accounts, defaultCbu) ?? {
    cbu: defaultCbu,
    nombre: automaticBankAccountName(defaultCbu, []),
  };

  return { accounts, predeterminada };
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
    defaultCurrencyCode: config.monedaPorDefecto,
    // `conf` guarda el default 1 en el archivo: 1 es lo mismo que no tenerla, y en moneda extranjera no es valida.
    defaultExchangeRate:
      config.cotizacionPorDefecto === DEFAULT_EXCHANGE_RATE ? undefined : config.cotizacionPorDefecto,
    defaultIvaRate: config.alicuotaPorDefecto,
  } satisfies BillingDefaults;
}

/**
 * Los defaults de la config que completan lo que no viene por flags ni por JSON. Con `repeats` (`--repetir`), sin la
 * cotizacion: cada mes va la oficial.
 */
export function billingDefaultsFromConfig(
  config: ArcliConfig,
  { repeats = false }: { readonly repeats?: boolean } = {},
): BillingDefaults {
  return {
    ...billingVoucherDefaults(config),
    ...(repeats ? { defaultExchangeRate: undefined } : {}),
    defaultConcept: config.conceptoPorDefecto,
    defaultEmit: config.output.emitirPorDefecto,
    defaultIvaCondition: config.ivaReceptorPorDefecto,
    defaultPointOfSale: config.puntoVentaPorDefecto,
    emitterCuit: config.cuit === undefined ? undefined : Number(config.cuit),
    lookupIvaConditionInPadron: isPadronLookupEnabled(config),
  };
}
