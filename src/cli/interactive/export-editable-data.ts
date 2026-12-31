import { formatCuit } from '../../lib/identity/format-cuit';
import { formatExchangeRate } from '../../lib/numbers/argentine-amount';
import { isForeignCurrency } from '../../modules/billing/billing.currency';
import type { ExportType } from '../../modules/catalog/export-values';
import { formatMoneyLabel } from '../../modules/catalog/labels';
import { sumExportItems } from '../../modules/export/export.items';
import { DEFAULT_EXPORT_PAYMENT_TERMS } from '../../modules/export/export.payload';
import type { ExportItemInput } from '../../modules/export/export.types';
import { currencyName } from '../../modules/interactive/billing-optionals';
import { choiceName, exportCurrencyName, exportTypeChoices } from '../../modules/interactive/choices';

import type { StepEdit } from './editable-data';
import { itemsCount } from './steps/items-editor';

/*
 * Los datos de "¿Qué datos cambiamos?" (TUI-29) de la factura E, sus notas y "Repetir" E: el `edit` de cada paso, con su
 * etiqueta y su valor actual. Como en `editable-data.ts`, cada flujo los declara sobre sus pasos (`editable`).
 */

/** Un texto escrito, tal cual: el cliente o el domicilio. */
export const textEdit = <S>(id: string, label: string, value: (state: S) => string | undefined): StepEdit<S> => ({
  describe: (state) => value(state) ?? '',
  id,
  label,
});

interface DestinationData {
  readonly countryCuitMissing?: boolean;
  readonly destinationCountry?: string;
  readonly options: { readonly clientCountryCuit?: number };
}

/**
 * El destino y, si ARCA no publica su CUIT y se pregunto, el CUIT elegido: un solo dato, porque al cambiar el pais el
 * CUIT se vuelve a preguntar (HE2). "BRASIL (CUIT del país 55-00000212-6)", "BRASIL (sin CUIT del país)".
 */
export const destinationEdit = <S extends DestinationData>(): StepEdit<S> => ({
  describe: (state) => {
    const country = state.destinationCountry ?? '';

    if (!state.countryCuitMissing) {
      return country;
    }

    const cuit = state.options.clientCountryCuit;

    return cuit === undefined ? `${country} (sin CUIT del país)` : `${country} (CUIT del país ${formatCuit(cuit)})`;
  },
  id: 'destino',
  label: 'País de destino',
});

/** El ID impositivo del cliente en su país, o "ninguno". */
export const taxIdEdit = <S extends { readonly clientTaxId?: string }>(): StepEdit<S> => ({
  describe: (state) => state.clientTaxId ?? 'ninguno',
  id: 'id-impositivo',
  label: 'ID impositivo',
});

/** "Qué exportás", con el nombre de la opcion. */
export const exportTypeEdit = <S extends { readonly exportType?: ExportType }>(): StepEdit<S> => ({
  describe: (state) => choiceName(exportTypeChoices(), state.exportType) ?? '',
  id: 'tipo-exportacion',
  label: 'Qué exportás',
});

/** La moneda, como la nombra su lista: "Dólares (USD)". */
export const exportCurrencyEdit = <S>(currency: (state: S) => string): StepEdit<S> => ({
  describe: (state) => exportCurrencyName(currency(state)),
  id: 'moneda',
  label: 'Moneda',
});

/** Lo que decide como te pagan en una E: la moneda, si te pagan en ella y la cotizacion escrita. */
export interface ExportPaymentData {
  readonly currencyCode: string;
  readonly exchangeRate?: number;
  readonly sameCurrency?: boolean;
}

/**
 * "En dólares", "En pesos, con la de aduana de ARCA" (sin cotizacion escrita, la que toma el CLI sin `--cm`) o "En
 * pesos, cotización 1.420,50".
 */
function describeExportPayment(payment: ExportPaymentData): string {
  if (payment.sameCurrency && isForeignCurrency({ currencyCode: payment.currencyCode })) {
    return `En ${currencyName(payment.currencyCode)}`;
  }

  return payment.exchangeRate === undefined
    ? 'En pesos, con la de aduana de ARCA'
    : `En pesos, cotización ${formatExchangeRate(payment.exchangeRate)}`;
}

/** "¿Cómo te pagan?" y la cotizacion, un solo dato: si cambia como te pagan, la cotizacion se vuelve a preguntar. */
export const exportPaymentEdit = <S>(payment: (state: S) => ExportPaymentData): StepEdit<S> => ({
  describe: (state) => describeExportPayment(payment(state)),
  id: 'pago',
  label: 'Cómo te pagan',
});

/** La cotizacion de una nota E: la escrita, o la del asociado (`associated`, "la factura E"), como el CLI sin `--cm`. */
export const noteExchangeRateEdit = <S extends { readonly exchangeRate?: number }>(
  associated: (state: S) => string,
): StepEdit<S> => ({
  describe: (state) =>
    state.exchangeRate === undefined ? `la de ${associated(state)}` : formatExchangeRate(state.exchangeRate),
  id: 'cotizacion',
  label: 'Cotización',
});

/** El total de los items en su moneda y cuantos son: "1.500 USD (1 ítem)". */
export const exportItemsEdit = <S extends { readonly items?: readonly ExportItemInput[] }>(
  currency: (state: S) => string,
): StepEdit<S> => ({
  describe: (state) => {
    const items = state.items ?? [];

    return `${formatMoneyLabel(sumExportItems(items), currency(state))} (${itemsCount(items.length)})`;
  },
  id: 'items',
  label: 'Ítems',
});

/** El incoterm: el codigo y, si la tabla de ARCA le da otro nombre, el nombre. */
export const incotermEdit = <
  S extends { readonly incoterm?: string; readonly incotermName?: string },
>(): StepEdit<S> => ({
  describe: (state) => {
    const code = state.incoterm ?? '';
    const name = state.incotermName?.trim();

    return name && name.toUpperCase() !== code.toUpperCase() ? `${code} (${name})` : code;
  },
  id: 'incoterm',
  label: 'Incoterm',
});

/** Los permisos de embarque, separados por coma, o "ninguno". */
export const permitsEdit = <S extends { readonly permits?: readonly string[] }>(): StepEdit<S> => ({
  describe: (state) => (state.permits && state.permits.length > 0 ? state.permits.join(', ') : 'ninguno'),
  id: 'permisos',
  label: 'Permisos de embarque',
});

/** La forma de pago, o la que va por defecto (como `arcli fe` sin `--forma-pago`). */
export const paymentTermsEdit = <S extends { readonly paymentTerms?: string }>(): StepEdit<S> => ({
  describe: (state) => state.paymentTerms ?? DEFAULT_EXPORT_PAYMENT_TERMS,
  id: 'forma-pago',
  label: 'Forma de pago',
});

/**
 * La actividad de WSFEX: el codigo, o "sin actividad". Sin el nombre: esta en la tabla de ARCA, que se consulta al
 * preguntar, y la fila se arma sin consultar.
 */
export const activityEdit = <S>(activity: (state: S) => number | undefined): StepEdit<S> => ({
  describe: (state) => {
    const code = activity(state);

    return code === undefined ? 'sin actividad' : String(code);
  },
  id: 'actividad',
  label: 'Actividad de WSFEX',
});

/** La fecha de pago, o "la del comprobante" (como `arcli fe` sin `--fecha-pago`). */
export const paymentDateEdit = <S extends { readonly paymentDate?: string }>(): StepEdit<S> => ({
  describe: (state) => state.paymentDate ?? 'la del comprobante',
  id: 'fecha-pago',
  label: 'Fecha de pago',
});
