import Big from 'big.js';

import type { DateInputRole } from '../../lib/dates/date-input-text';
import { resolveRelativeDateInput } from '../../lib/dates/relative-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { isSameCbu } from '../../lib/identity/cbu';
import { resolveBillingCurrencyCode } from '../catalog/currency-codes';
import type { VoucherShortcut } from '../catalog/voucher-kind.types';
import { discriminatesIva, getVoucherKindByShortcut, isFceInvoice } from '../catalog/voucher-kind-map';
import { formatVoucherSubject } from '../catalog/voucher-names';
import { resolveBankAccountChoice } from '../config/bank-account-choice';
import { type BankAccount, describeBankAccounts, requireBankAccount } from '../config/bank-accounts';
import type { StoredItem } from '../items/item-store';
import { assertSavedItemCurrencies, voucherItemsOf } from '../items/saved-items';
import { isForeignAssociated, mergeAssociatedVoucher } from '../vouchers/associated-voucher.merge';

import { resolveConfigExchangeRate } from './billing.currency';
import { type BillingDefaults, savedBankAccounts } from './billing.defaults';
import { missingFceCbuError, missingHabitualBankAccountError } from './billing.fce';
import { billingItemsTotal, parseBillingItems } from './billing.items';
import { missingIvaReceiverMessage } from './billing.iva-receptor';
import type { BillingFlagInput, BillingJsonInput } from './billing.json-input';
import type { HabitualAccountLayer } from './billing.saved-client';
import { type BillingCommandInput, MAX_WSFE_POINT_OF_SALE } from './billing.schemas';

/**
 * Los niveles de los que sale un comprobante: los flags ganan al archivo de `--cargar`, el archivo a los valores
 * habituales del cliente guardado y estos, a la config. Cada función de acá resuelve un grupo de datos relacionados;
 * los valores los valida después `billingCommandSchema`.
 */
export interface BillingInputLayers {
  /**
   * Los valores habituales del cliente de `--cliente` que sirven para este comprobante y no se escribieron
   * (`billingHabitualLayer`): solo concepto, descripción, alícuota, moneda y condición de venta.
   */
  readonly client?: BillingJsonInput;
  /** La cuenta bancaria habitual de ese cliente, en una factura FCE, si no se escribió otra cuenta ni un CBU. */
  readonly habitualAccount?: HabitualAccountLayer;
  readonly defaults: BillingDefaults;
  readonly file: BillingJsonInput;
  readonly flags: BillingFlagInput;
  /** La referencia de las fechas relativas. */
  readonly now: Date;
  /** Los ítems guardados, si se nombró alguno (`lookupSavedItems`). */
  readonly savedItems?: readonly StoredItem[];
  readonly shortcut: VoucherShortcut;
}

/**
 * El valor de una clave que no se relaciona con otras: el del flag o, si no, el del archivo o, si no, el habitual del
 * cliente guardado (que solo tiene las claves de `HABITUAL_KEYS.abc`).
 */
export function written<K extends keyof BillingJsonInput>(
  { client, file, flags }: BillingInputLayers,
  key: K,
): BillingJsonInput[K] {
  return flags[key] ?? file[key] ?? client?.[key];
}

/**
 * Las fechas relativas (`hoy`, `+10`, `mes-pasado`...) se resuelven una vez, para flags y `--cargar`: cada campo dice si
 * es un dia o una punta de un rango. Lo que sigue (validaciones, vista previa, `--json`) ve la fecha resuelta.
 */
export function writtenDate(
  layers: BillingInputLayers,
  key: 'fechaComprobante' | 'servicioDesde' | 'servicioHasta' | 'vencimientoPago',
  role: DateInputRole,
): string | undefined {
  return resolveRelativeDateInput(written(layers, key), role, layers.now);
}

export function resolveConcept(layers: BillingInputLayers): string {
  const concept = written(layers, 'concepto') ?? layers.defaults.defaultConcept;

  if (!concept) {
    throw new InputValidationError(
      'Falta el concepto. Usá `--concepto <tipo>`, o bien `--cs`/`--cp`/`--csp`, o configurá uno por defecto con `arcli config establecer concepto servicios`.',
    );
  }

  return concept;
}

/**
 * Sin definir es explicito: asi la entrada que arma el CLI es igual a la del modo interactivo. Con
 * consultarPadron=false el IVA de la config tambien es definitivo: 'default' haria consultar el padron igual.
 */
function ivaConditionSource(
  explicit: string | undefined,
  resolved: string | undefined,
  defaults: BillingDefaults,
): BillingCommandInput['ivaConditionSource'] {
  if (explicit) {
    return undefined;
  }

  if (!resolved) {
    return 'missing';
  }

  return defaults.lookupIvaConditionInPadron === true ? 'default' : undefined;
}

export function resolveReceiver(layers: BillingInputLayers) {
  const { defaults } = layers;
  const documentType = written(layers, 'tipoDocumento');
  // Sin documento el receptor solo puede ser consumidor final: --cfinal le gana al IVA de la config, no a un --ir.
  const explicit =
    written(layers, 'ivaReceptor') ?? (documentType === 'consumidor-final' ? 'consumidor-final' : undefined);
  const willLookupPadron = !explicit && defaults.lookupIvaConditionInPadron === true && documentType === 'cuit';
  const ivaCondition = explicit ?? defaults.defaultIvaCondition;

  if (!ivaCondition && !willLookupPadron) {
    throw new InputValidationError(missingIvaReceiverMessage());
  }

  return {
    documentNumber: written(layers, 'numeroDocumento'),
    documentType,
    // Sin valor todavia: lo completa el padron antes de emitir (ver `ivaConditionSource`).
    ivaCondition: ivaCondition ?? 'consumidor-final',
    ivaConditionSource: ivaConditionSource(explicit, ivaCondition, defaults),
    receiverAddress: written(layers, 'receptorDomicilio'),
    receiverName: written(layers, 'receptorNombre'),
  };
}

export function resolveCurrency(layers: BillingInputLayers) {
  const { defaults, file, flags } = layers;
  const currencyCode = written(layers, 'codigoMoneda') ?? defaults.defaultCurrencyCode;
  // Un flag pisa lo del archivo: --cm descarta "mismaMoneda" del JSON y --misma-moneda, su "cotizacionMoneda".
  const sameCurrency = flags.mismaMoneda ?? (flags.cotizacionMoneda === undefined && file.mismaMoneda === true);
  const explicitRate = flags.cotizacionMoneda ?? (flags.mismaMoneda === true ? undefined : file.cotizacionMoneda);

  // Quien arma los flags no deja pasar los dos juntos, asi que las dos claves vienen del JSON.
  if (sameCurrency && explicitRate !== undefined) {
    throw new InputValidationError(
      'Con `"mismaMoneda": true` la cotización se toma de ARCA. Sacá `"cotizacionMoneda"` del JSON de `--cargar`.',
    );
  }

  if (explicitRate !== undefined) {
    return { currencyCode, exchangeRate: explicitRate, exchangeRateSource: undefined, sameCurrency };
  }

  // La cotizacion por defecto de la config (deprecada), si aplica a esta moneda: la misma regla que el asistente.
  const exchangeRate = resolveConfigExchangeRate({
    configCurrencyCode: defaults.defaultCurrencyCode,
    configExchangeRate: defaults.defaultExchangeRate,
    currencyCode,
    sameCurrency,
  });

  return {
    currencyCode,
    exchangeRate,
    exchangeRateSource: exchangeRate === undefined ? undefined : 'config',
    sameCurrency,
  };
}

export function resolveAssociatedPeriod({ file, flags, now }: BillingInputLayers) {
  const fromFlags = flags.periodoAsociado;
  const fromFile = file.periodoAsociado;

  if (!fromFlags && !fromFile) {
    return undefined;
  }

  // Campo por campo, como el comprobante asociado; una punta vacia no pisa la del archivo.
  return {
    desde: resolveRelativeDateInput(fromFlags?.desde || fromFile?.desde, 'from', now),
    hasta: resolveRelativeDateInput(fromFlags?.hasta || fromFile?.hasta, 'to', now),
  };
}

type AssociatedJson = NonNullable<BillingJsonInput['comprobanteAsociado']>;

/** El punto de venta de un asociado: el suyo o, si es propio, el de la nota. */
function associatedPointOfSale(
  voucher: AssociatedJson,
  note: number | undefined,
  layers: BillingInputLayers,
): number | undefined {
  return voucher.puntoVenta ?? (isForeignAssociated(voucher.cuit, layers.defaults.emitterCuit) ? undefined : note);
}

const isPointOfSale = (value: number | undefined): value is number =>
  value !== undefined && Number.isInteger(value) && value > 0 && value <= MAX_WSFE_POINT_OF_SALE;

/**
 * Los flags sobre el archivo (`mergeAssociatedVoucher`) y, sin `--apv`, el punto de venta de la nota, como en la E, si
 * el asociado es propio. Si con los flags es de otro punto de venta que el que tendria el archivo solo, o de otro emisor, es otro
 * comprobante y la fecha del archivo no va. Si los flags descartaron un CUIT ajeno del archivo no se sabe de quien es
 * el otro: no se toma el de la nota.
 */
function mergeAssociated(layers: BillingInputLayers): AssociatedJson | undefined {
  const { defaults, file, flags } = layers;
  const fromFile = file.comprobanteAsociado;
  const { ownerUnknown, voucher: merged } = mergeAssociatedVoucher(flags.comprobanteAsociado, fromFile, {
    arcaTypeOf: (shortcut) => getVoucherKindByShortcut(shortcut.trim().toLowerCase())?.arcaType,
    emitterCuit: defaults.emitterCuit,
  });

  if (!merged) {
    return undefined;
  }

  const note = ownerUnknown ? undefined : (written(layers, 'puntoVenta') ?? defaults.defaultPointOfSale);
  const pointOfSale = associatedPointOfSale(merged, note, layers);
  // Lo que el archivo no trae no contradice: sin `cuit`, es de quien digan los flags.
  const fileCuit = fromFile?.cuit ?? merged.cuit;
  const filePointOfSale =
    fromFile &&
    associatedPointOfSale({ ...fromFile, cuit: fileCuit }, file.puntoVenta ?? defaults.defaultPointOfSale, layers);
  const changesOwner =
    fromFile !== undefined &&
    isForeignAssociated(fileCuit, defaults.emitterCuit) !== isForeignAssociated(merged.cuit, defaults.emitterCuit);
  const moved = filePointOfSale !== undefined && pointOfSale !== undefined && filePointOfSale !== pointOfSale;
  // Incompleto o con un punto de venta invalido no se completa: el error es el de lo que falta o el de `--pv`.
  const complete = merged.numero !== undefined && (merged.atajo !== undefined || merged.tipo !== undefined);

  return {
    ...merged,
    fecha: moved || changesOwner ? flags.comprobanteAsociado?.fecha : merged.fecha,
    puntoVenta: merged.puntoVenta ?? (complete && isPointOfSale(pointOfSale) ? pointOfSale : undefined),
  };
}

export function resolveAssociatedVoucher(layers: BillingInputLayers) {
  const voucher = mergeAssociated(layers);

  return (
    voucher && {
      cuit: voucher.cuit,
      fecha: resolveRelativeDateInput(voucher.fecha, 'day', layers.now),
      numero: voucher.numero,
      puntoVenta: voucher.puntoVenta,
      shortcut: voucher.atajo,
      tipo: voucher.tipo,
    }
  );
}

/** Total de un comprobante con varias alicuotas, sumado con Big: 100.1 + 200.2 da 300.3, no 300.29999999999995. */
function sumRateAmounts(
  rateAmounts: NonNullable<BillingJsonInput['alicuotas']>,
  exemptAmount: number | undefined,
  untaxedAmount: number | undefined,
): number {
  return rateAmounts
    .reduce((sum, item) => sum.plus(item.monto), new Big(0))
    .plus(exemptAmount ?? 0)
    .plus(untaxedAmount ?? 0)
    .toNumber();
}

/** La C no discrimina IVA: la alicuota de la config solo aplica a A y B. */
function defaultIvaRateFor({ defaults, shortcut }: BillingInputLayers): BillingDefaults['defaultIvaRate'] {
  const voucherKind = getVoucherKindByShortcut(shortcut);

  return !voucherKind || discriminatesIva(voucherKind.letter) ? defaults.defaultIvaRate : undefined;
}

/** Los ítems escritos. Con ellos el total es su suma: no van con el monto ni, por ahora, con más de una alícuota. */
function resolveItems(
  layers: BillingInputLayers,
  currencyCode: string | undefined,
  taxed: Pick<BillingCommandInput, 'exemptAmount' | 'untaxedAmount'> & { readonly rateAmounts?: unknown },
) {
  const { file, flags, shortcut } = layers;
  const items = flags.items ?? file.items;

  if (!items?.length) {
    return undefined;
  }

  // Los de distinto nivel ya se descartaron (`discardOverridden`).
  if (flags.items && flags.montoTotal !== undefined) {
    throw new InputValidationError('Usá `--monto` o `--item`, pero no los dos: con ítems, el total es su suma.');
  }

  if (!flags.items && file.montoTotal !== undefined) {
    throw new InputValidationError(
      'En el JSON de `--cargar`, usá "montoTotal" o "items", pero no los dos: con ítems, el total es su suma.',
    );
  }

  const voucherKind = getVoucherKindByShortcut(shortcut);

  // En la C no van con ítems ni sin ellos: lo dice su propio error.
  if (!voucherKind || discriminatesIva(voucherKind.letter)) {
    if (taxed.rateAmounts) {
      throw new InputValidationError(
        'Con `--item` (`items`) va una sola alícuota para todos los ítems: usá `--alicuota TASA` (`alicuotaIva`), sin montos. Para varias alícuotas usá `--alicuota TASA:MONTO`, sin ítems.',
      );
    }

    if (taxed.exemptAmount !== undefined || taxed.untaxedAmount !== undefined) {
      throw new InputValidationError(
        'Los ítems (`--item`, `items`) van todos gravados con la misma alícuota: no se combinan con un importe exento (`--exento`) ni no gravado (`--nogravado`). Para esos importes usá `--monto`.',
      );
    }
  }

  const voucherItems = voucherItemsOf(items, layers.savedItems);

  assertSavedItemCurrencies(voucherItems, resolveBillingCurrencyCode(currencyCode));

  return parseBillingItems(voucherItems);
}

/** `currencyCode`: la del comprobante, ya resuelta (`resolveCurrency`). */
export function resolveAmounts(layers: BillingInputLayers, currencyCode: string | undefined) {
  const { file, flags } = layers;
  // --alicuota TASA tambien pisa las "alicuotas" del archivo.
  const rateAmounts = flags.alicuotas ?? (flags.alicuotaIva ? undefined : file.alicuotas);
  // En el archivo, un 0 es "no hay" (un JSON generado suele traer los ceros); con el flag sigue siendo error.
  const exemptAmount = flags.importeExento ?? (file.importeExento || undefined);
  const untaxedAmount = flags.importeNoGravado ?? (file.importeNoGravado || undefined);
  const items = resolveItems(layers, currencyCode, { exemptAmount, rateAmounts, untaxedAmount });
  // Sin redondear: un monto con mas de 2 decimales es un error del schema, no se ajusta en silencio.
  const totalAmount = items ? billingItemsTotal(items) : written(layers, 'montoTotal');

  if (!rateAmounts) {
    const ivaRate = written(layers, 'alicuotaIva') ?? defaultIvaRateFor(layers);

    return { exemptAmount, items, ivaRate, totalAmount, untaxedAmount };
  }

  return {
    exemptAmount,
    items,
    ivaRateAmounts: rateAmounts.map(({ monto, tasa }) => ({ amount: monto, rate: tasa })),
    // Con varias alicuotas el monto total se puede omitir: es la suma de cada una mas exento y no gravado.
    totalAmount: totalAmount ?? sumRateAmounts(rateAmounts, exemptAmount, untaxedAmount),
    untaxedAmount,
  };
}

/**
 * `"cuenta"` con `"cbu"` o `"aliasCbu"` en el mismo comprobante: la cuenta ya trae los dos (en los flags lo controla
 * quien los lee).
 */
function assertSingleFileAccount(file: BillingJsonInput): void {
  const others = [file.cbu === undefined ? undefined : 'cbu', file.aliasCbu === undefined ? undefined : 'aliasCbu']
    .filter((key): key is string => key !== undefined)
    .map((key) => `\`"${key}"\``);

  if (file.cuenta !== undefined && others.length > 0) {
    throw new InputValidationError(
      `Usá \`"cuenta"\` o ${others.join('/')} en el JSON de \`--cargar\`, no las dos formas: la cuenta guardada ya trae su CBU y su alias.`,
    );
  }
}

/** La cuenta guardada que se eligió, en una factura FCE: un nombre o CBU que no está es error, con la lista. */
function chosenBankAccount(ref: string, accounts: readonly BankAccount[]): BankAccount {
  if (!ref.trim()) {
    throw new InputValidationError(
      'La cuenta está vacía: decí el nombre o el CBU de una cuenta guardada.',
      undefined,
      accounts.length === 0 ? undefined : `Las guardadas: ${describeBankAccounts(accounts)}.`,
    );
  }

  return requireBankAccount(accounts, ref, {
    unsavedCbuHint: 'Para facturar con un CBU que no está guardado, usá `--cbu` (o la clave `cbu` de `--cargar`).',
  });
}

export function resolveFceFields(layers: BillingInputLayers) {
  const { defaults, file, flags, shortcut } = layers;
  // El CBU de la config solo aplica a facturas FCE: ARCA rechaza esos opcionales en otros comprobantes (10169).
  const voucherKind = getVoucherKindByShortcut(shortcut);
  const fceDefaults = isFceInvoice(voucherKind) ? defaults : undefined;

  // Fuera de la factura FCE no se controla: el error es que no lleva ni la cuenta ni el CBU (10169, 10172).
  if (fceDefaults) {
    assertSingleFileAccount(file);
  }

  // Una cuenta elegida (flag > archivo; cada una descarta del otro nivel lo que choca: `discardOverridden`). En otro
  // comprobante no se busca: la validación dice que no la lleva, aunque no esté guardada.
  const accountRef = written(layers, 'cuenta');
  const account =
    fceDefaults && accountRef !== undefined ? chosenBankAccount(accountRef, defaults.bankAccounts ?? []) : undefined;
  const writtenCbu = account ? undefined : written(layers, 'cbu');
  // El alias del archivo es del CBU que trae, si trae uno. Con `file.cbu`, `writtenCbu` está (o la cuenta).
  const fileAlias =
    file.cbu === undefined || isSameCbu(file.cbu, account?.cbu ?? writtenCbu) ? file.aliasCbu : undefined;
  const { habitualAccount } = layers;
  const choice = {
    alias: flags.aliasCbu ?? fileAlias,
    cbu: writtenCbu,
    habitual: habitualAccount?.cuenta,
    nombre: account?.nombre,
  };
  // En la factura FCE, la regla de la cuenta es la del asistente (`resolveBankAccountChoice`): un CBU guardado va con su
  // alias y, sin elegir, la habitual del cliente o la predeterminada. Fuera de ella va lo escrito, para que la validación
  // diga que no lo lleva.
  const resolved = fceDefaults ? resolveBankAccountChoice(savedBankAccounts(fceDefaults), choice) : undefined;
  const { alias, cbu } = resolved ?? choice;
  const savedAccounts = fceDefaults?.bankAccountsWithoutDefault;

  // La habitual que ya no está es donde se le cobra: no cae en silencio a la predeterminada.
  if (habitualAccount && resolved?.missingHabitual !== undefined) {
    throw missingHabitualBankAccountError(habitualAccount, defaults.bankAccounts ?? []);
  }

  // Sin CBU y con cuentas guardadas sin predeterminada, el error las nombra: lo demás lo controla `billing.fce`.
  if (voucherKind && cbu === undefined && savedAccounts) {
    throw missingFceCbuError(formatVoucherSubject(voucherKind), savedAccounts);
  }

  return {
    bankAccount:
      account?.nombre ??
      (resolved?.isHabitual ? resolved.account?.nombre : undefined) ??
      (fceDefaults ? undefined : accountRef),
    cancellation: written(layers, 'anulacion') === true,
    cbu,
    cbuAlias: alias,
    transferMode: written(layers, 'transferencia'),
  };
}

type FileField = NonNullable<BillingCommandInput['fromFile']>[number];

const FILE_FIELD_KEYS: Readonly<Record<FileField, keyof BillingJsonInput>> = {
  billingDate: 'fechaComprobante',
  documentType: 'tipoDocumento',
  dueDay: 'dia',
  exchangeRate: 'cotizacionMoneda',
  items: 'items',
  pdfDescription: 'descripcion',
  receiverAddress: 'receptorDomicilio',
  receiverName: 'receptorNombre',
  saleCondition: 'condicionVenta',
};

/** Los datos que avisan algo y salieron del archivo: estan en el JSON y no hay flag que los pise. */
export function resolveFileFields({ file, flags }: BillingInputLayers): FileField[] | undefined {
  // --misma-moneda tambien descarta la cotizacion del archivo.
  const isOverridden = (key: keyof BillingJsonInput) =>
    flags[key] !== undefined || (key === 'cotizacionMoneda' && flags.mismaMoneda === true);

  const fields = (Object.keys(FILE_FIELD_KEYS) as FileField[]).filter((field) => {
    const key = FILE_FIELD_KEYS[field];

    // La fecha avisa solo si vino vacia.
    if (field === 'billingDate' && file.fechaComprobante?.trim()) {
      return false;
    }

    // El documento, solo si es un pasaporte (`passportWithoutNameWarnings`).
    if (field === 'documentType' && file.tipoDocumento !== 'pasaporte') {
      return false;
    }

    return !isOverridden(key) && file[key] !== undefined && file[key] !== null;
  });

  return fields.length > 0 ? fields : undefined;
}
