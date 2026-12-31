import { isSameCurrency } from '../catalog/currency-codes';
import { type Discards, dropOverridden } from '../vouchers/overridden-input';

import { isForeignCurrency } from './billing.currency';
import type { BillingDefaults } from './billing.defaults';
import type { BillingJsonInput } from './billing.json-input';

interface Levels {
  /** Los valores habituales del cliente guardado que no se escribieron (`billingHabitualLayer`). */
  readonly client?: BillingJsonInput;
  readonly defaults: BillingDefaults;
  readonly file: BillingJsonInput;
  readonly flags: BillingJsonInput;
}

/** Otro documento que el del archivo, que puede traer solo el tipo o solo el numero. */
function changesReceiver({ file, flags }: Levels): boolean {
  const changes = <T>(flag: T | undefined, value: T | undefined) =>
    flag !== undefined && value !== undefined && flag !== value;

  return (
    changes(flags.tipoDocumento, file.tipoDocumento?.trim().toLowerCase()) ||
    changes(flags.numeroDocumento, file.numeroDocumento)
  );
}

/**
 * La cotizacion del archivo es de su moneda: la que dice o, si no, la extranjera de la config. Sin ninguna, nada la
 * contradice. Con `mismaMoneda` no se toca (con cotizacion es un error) y una moneda vacia no elige nada. La moneda
 * habitual del cliente guardado (solo esta en `client` si nadie escribio otra) cuenta como un flag: el archivo sin
 * moneda con la cotizacion de la de la config no va con otra moneda.
 */
function changesRateCurrency({ client, defaults, file, flags }: Levels): boolean {
  const configCurrency = isForeignCurrency({ currencyCode: defaults.defaultCurrencyCode })
    ? defaults.defaultCurrencyCode
    : undefined;
  const fileCurrency = file.codigoMoneda || configCurrency;
  const currency = flags.codigoMoneda?.trim() ? flags.codigoMoneda : client?.codigoMoneda;

  return (
    file.cotizacionMoneda !== undefined &&
    (flags.mismaMoneda ?? file.mismaMoneda) !== true &&
    Boolean(currency?.trim()) &&
    fileCurrency !== undefined &&
    !isSameCurrency(currency ?? '', fileCurrency)
  );
}

/** Los flags dicen cual es el comprobante asociado; `--acuit` o `--afecha` solos, no. */
function identifiesAssociated({ comprobanteAsociado: voucher }: BillingJsonInput): boolean {
  return (
    voucher !== undefined &&
    [voucher.atajo, voucher.tipo, voucher.numero, voucher.puntoVenta].some((value) => value !== undefined)
  );
}

const DISCARDS: Discards<Levels, BillingJsonInput> = [
  [changesReceiver, ['ivaReceptor', 'receptorDomicilio', 'receptorNombre']],
  [changesRateCurrency, ['cotizacionMoneda']],
  // Son opuestos: un flag elige uno y el otro del archivo no va.
  [({ flags }) => identifiesAssociated(flags), ['periodoAsociado']],
  [({ flags }) => flags.periodoAsociado !== undefined, ['comprobanteAsociado']],
  // La cuenta del flag trae su CBU y su alias; `--cbu` elige otra cuenta. `--alias` solo no: la cuenta del archivo va
  // con el alias del flag.
  [({ flags }) => flags.cuenta !== undefined, ['aliasCbu', 'cbu', 'cuenta']],
  [({ flags }) => flags.cbu !== undefined, ['cuenta']],
  // Con ítems el total es su suma: `--monto` y los ítems también son opuestos.
  [({ flags }) => flags.items !== undefined, ['montoTotal']],
  [({ flags }) => flags.montoTotal !== undefined, ['items']],
  // Vacio no elige nada.
  [({ flags }) => Boolean(flags.vencimientoPago), ['dia']],
  [({ flags }) => flags.dia !== undefined, ['vencimientoPago']],
];

/**
 * Lo que un flag descarta del archivo (`dropOverridden`). Descartada la cotizacion del archivo va la oficial de ARCA, y
 * no la de la config (deprecada). El alias del CBU se decide al mezclar.
 */
export function discardOverridden<T extends Levels>(levels: T): T {
  const { discarded, file } = dropOverridden(levels, DISCARDS);
  const defaults = discarded.has('cotizacionMoneda')
    ? { ...levels.defaults, defaultExchangeRate: undefined }
    : levels.defaults;

  return { ...levels, defaults, file };
}
