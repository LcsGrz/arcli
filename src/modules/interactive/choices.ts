import { formatArgentinePercentage } from '../../lib/numbers/argentine-amount';
import { ivaConditionCode } from '../billing/arca-codes';
import { listAssociableFamilies } from '../billing/billing.associated-vouchers';
import { listAllowedIvaConditions } from '../billing/billing.iva-receptor';
import { formatIvaConditionLabel } from '../billing/billing.labels';
import type {
  BillingConcept,
  BillingDocumentType,
  BillingIvaCondition,
  BillingIvaRate,
} from '../billing/billing.schemas';
import type { VoucherKindDefinition, VoucherLetter, VoucherShortcut } from '../billing/billing.types';
import {
  ARCA_CURRENCIES,
  ARCA_LOCAL_CURRENCY_CODE,
  toArcaCurrencyCode,
  toIsoCurrencyCode,
} from '../billing/currency-codes';
import {
  getVoucherKindByFamilyAndLetter,
  isNote,
  noteSide,
  VOUCHER_FAMILIES,
  VOUCHER_KIND_MAP,
} from '../billing/voucher-kind-map';
import {
  EXPORT_CREDIT_NOTE_KIND,
  EXPORT_DEBIT_NOTE_KIND,
  EXPORT_VOUCHER_KIND,
  type ExportVoucherKind,
} from '../export/export.kinds';
import {
  BILLS_EXPORT_TYPE,
  DEFAULT_EXPORT_CURRENCY_CODE,
  type ExportType,
  OTHER_EXPORT_TYPE,
  SERVICES_EXPORT_TYPE,
} from '../export/export.types';

export interface InteractiveChoice<T> {
  readonly description?: string;
  /** Lo que tambien encuentra la opcion al escribir en la lista, ademas del nombre (por ejemplo, `DOL` o `060`). */
  readonly keywords?: string;
  readonly name: string;
  readonly value: T;
}

/** El nombre de la opcion con `value`, o `undefined` si no esta: para mostrar una respuesta como la vio quien la eligio. */
export function choiceName<T>(choices: ReadonlyArray<InteractiveChoice<T>>, value: T | undefined): string | undefined {
  return choices.find((choice) => choice.value === value)?.name;
}

/**
 * La primera de `candidates` que esta entre las opciones, para la que arranca marcada: una respuesta recordada puede ya
 * no estar (otra letra, otra lista) y entonces vale la siguiente, por ejemplo la de la config. Sin ninguna, `undefined`
 * (la lista arranca en la primera opcion).
 */
export function availableChoice<T>(
  choices: ReadonlyArray<{ readonly value: T }>,
  ...candidates: ReadonlyArray<T | undefined>
): T | undefined {
  return candidates.find(
    (candidate) => candidate !== undefined && choices.some((choice) => choice.value === candidate),
  );
}

/**
 * Lo que encuentra un tipo de comprobante al escribir en una lista, además de su nombre: el atajo (`fceb`, `rc`,
 * `nce`) y el código de ARCA (`11`). Lo usan todas las listas de tipos del asistente (ver `rankBySearch`).
 */
export function voucherKindKeywords(kind: { readonly arcaType: number; readonly shortcut: string }): string {
  return `${kind.shortcut} ${kind.arcaType}`;
}

const INVOICE_DESCRIPTIONS: Record<VoucherLetter, string> = {
  a: 'Entre responsables inscriptos, o de RI a monotributista',
  b: 'De responsable inscripto a consumidor final, exento u otros',
  c: 'La emiten monotributistas y exentos',
};

/** De A a C, despues las FCE de A a C; la E, donde va, al final. */
const INVOICE_SHORTCUTS: readonly VoucherShortcut[] = ['fa', 'fb', 'fc', 'fcea', 'fceb', 'fcec'];

/**
 * Las C comunes (no FCE) de cada familia, del mapa: la que arranca marcada en un selector de comprobantes. Por atajo,
 * porque el selector también tiene la E (`ExportVoucherKind`, que no es del mapa).
 */
const INITIAL_SHORTCUTS: ReadonlySet<string> = new Set(
  Object.values(VOUCHER_KIND_MAP)
    .filter((kind) => kind.letter === 'c' && !kind.isElectronicCredit)
    .map((kind) => kind.shortcut),
);

/**
 * La que arranca marcada en un selector de comprobantes: la C, aunque la lista vaya de A a C (antes iba de C a A y
 * la C, la de monotributistas y exentos, quedaba primera). Sin una C en la lista, `undefined` (arranca en la primera).
 */
export function initialVoucherKind<T extends { readonly shortcut: string }>(
  choices: ReadonlyArray<{ readonly value: T }>,
): T | undefined {
  return choices.find((choice) => INITIAL_SHORTCUTS.has(choice.value.shortcut))?.value;
}

export function invoiceKindChoices(): Array<InteractiveChoice<VoucherKindDefinition>> {
  return INVOICE_SHORTCUTS.map((shortcut) => {
    const definition = VOUCHER_KIND_MAP[shortcut];
    const description = definition.isElectronicCredit
      ? 'Factura de Crédito Electrónica MiPyMEs, para grandes empresas'
      : INVOICE_DESCRIPTIONS[definition.letter];

    return { description, keywords: voucherKindKeywords(definition), name: definition.displayName, value: definition };
  });
}

const RECEIPT_DESCRIPTIONS: Record<VoucherLetter, string> = {
  a: 'Por un cobro a un responsable inscripto o monotributista',
  b: 'Por un cobro a un consumidor final, exento u otros',
  c: 'Por un cobro; lo emiten monotributistas y exentos',
};

const RECEIPT_SHORTCUTS: readonly VoucherShortcut[] = ['ra', 'rb', 'rc'];

/** Los recibos, de A a C como las facturas: se emiten como una factura de la misma letra. */
export function reciboChoices(): Array<InteractiveChoice<VoucherKindDefinition>> {
  return RECEIPT_SHORTCUTS.map((shortcut) => {
    const definition = VOUCHER_KIND_MAP[shortcut];

    return {
      description: RECEIPT_DESCRIPTIONS[definition.letter],
      keywords: voucherKindKeywords(definition),
      name: definition.displayName,
      value: definition,
    };
  });
}

export type FileVoucherFamily = 'factura' | 'nota-credito' | 'nota-debito' | 'recibo';

export interface FileVoucherGroup {
  readonly description: string;
  readonly family: FileVoucherFamily;
  readonly name: string;
  readonly options: Array<InteractiveChoice<VoucherKindDefinition>>;
  /** La pregunta del segundo paso, con las opciones de la familia. */
  readonly question: string;
}

/**
 * Los comprobantes de "Cargar un archivo", los mismos que aceptan `--cargar` de `arcli <tipo>` por WSFE, en dos pasos
 * como el de las notas: la familia y, adentro, el comprobante (de A a C, despues las FCE). Ninguna lista pasa de 7
 * opciones. El asociado de una nota va en el archivo; la E va por su propio comando, con otro JSON.
 */
export function fileVoucherKindGroups(): FileVoucherGroup[] {
  const notes = (side: 'credito' | 'debito') =>
    Object.values(VOUCHER_KIND_MAP)
      .filter((definition) => noteSide(definition) === side)
      .map((definition) => ({
        description: 'Con el comprobante asociado en el archivo',
        keywords: voucherKindKeywords(definition),
        name: definition.displayName,
        value: definition,
      }));

  return [
    {
      description: 'A, B o C, o de crédito electrónica (FCE)',
      family: 'factura',
      name: 'Facturas',
      options: invoiceKindChoices(),
      question: '¿Qué factura?',
    },
    {
      description: 'A, B o C, por un cobro',
      family: 'recibo',
      name: 'Recibos',
      options: reciboChoices(),
      question: '¿Qué recibo?',
    },
    {
      description: 'Para anular o corregir a favor del cliente',
      family: 'nota-credito',
      name: 'Notas de crédito',
      options: notes('credito'),
      question: '¿Qué nota de crédito?',
    },
    {
      description: 'Para sumar un cargo a una factura',
      family: 'nota-debito',
      name: 'Notas de débito',
      options: notes('debito'),
      question: '¿Qué nota de débito?',
    },
  ];
}

/** La factura E va por WSFEX y tiene su propio asistente, pero se elige en el mismo selector que A, B y C. */
export function exportInvoiceChoice(): InteractiveChoice<ExportVoucherKind> {
  return {
    description: 'A un cliente del exterior: servicios o bienes',
    keywords: voucherKindKeywords(EXPORT_VOUCHER_KIND),
    name: EXPORT_VOUCHER_KIND.displayName,
    value: EXPORT_VOUCHER_KIND,
  };
}

/** Las notas E que ajusta otra nota E: el CLI las pide con `--ac nce` y `--ac nde`. */
export function exportNoteChoices(): Array<InteractiveChoice<ExportVoucherKind>> {
  return [EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND].map((kind) => ({
    description: 'Para ajustar una nota E ya emitida',
    keywords: voucherKindKeywords(kind),
    name: kind.displayName,
    value: kind,
  }));
}

/**
 * Las notas que puede ajustar una nota de `kind` de la misma letra y categoria que `invoice`: en A, B y C las dos;
 * en FCE solo la que permite la anulacion (una NC FCE ajusta una ND FCE, y una ND FCE una NC FCE).
 */
export function associableNoteChoices(
  kind: 'credito' | 'debito',
  invoice: VoucherKindDefinition,
): Array<InteractiveChoice<VoucherKindDefinition>> {
  const noteFamily = noteKindChoices(kind, invoice).family;
  const families = new Set([...listAssociableFamilies(noteFamily, false), ...listAssociableFamilies(noteFamily, true)]);

  // En el orden del mapa: NC, ND, NC FCE y ND FCE.
  return VOUCHER_FAMILIES.filter((family) => isNote({ family }) && families.has(family)).flatMap((family) => {
    const definition = getVoucherKindByFamilyAndLetter(family, invoice.letter);

    if (!definition) {
      return [];
    }

    const description = definition.isElectronicCredit
      ? 'Solo en una nota de anulación'
      : 'Para ajustar una nota ya emitida';

    return [
      { description, keywords: voucherKindKeywords(definition), name: definition.displayName, value: definition },
    ];
  });
}

export function noteKindChoices(kind: 'credito' | 'debito', invoice: VoucherKindDefinition): VoucherKindDefinition {
  const prefix = kind === 'credito' ? 'nc' : 'nd';
  const shortcut = `${prefix}${invoice.isElectronicCredit ? 'e' : ''}${invoice.letter}` as VoucherShortcut;

  return VOUCHER_KIND_MAP[shortcut];
}

/**
 * A quien puede ir el comprobante: la A solo a un CUIT (10013; consumidor final tampoco, 10243) y la FCE, en
 * cualquier letra, tambien solo a un CUIT (10015, WSFEv1 v4.7).
 */
export function receiverChoices(
  letter: VoucherLetter,
  electronicCredit = false,
): Array<InteractiveChoice<BillingDocumentType>> {
  if (electronicCredit) {
    return [{ name: 'Con CUIT', value: 'cuit' }];
  }

  const choices: Array<InteractiveChoice<BillingDocumentType>> = [];

  if (listAllowedIvaConditions(letter).includes('consumidor-final')) {
    // Sin identificar o, desde el tope de la RG 5700/2025 (o en los opcionales), con su documento.
    choices.push({ name: 'Consumidor final', value: 'consumidor-final' });
  }

  choices.push({ name: 'Con CUIT', value: 'cuit' });

  if (letter !== 'a') {
    choices.push({ name: 'Con DNI', value: 'dni' }, { name: 'Con CUIL', value: 'cuil' });
  }

  return choices;
}

export function ivaConditionChoices(letter: VoucherLetter): Array<InteractiveChoice<BillingIvaCondition>> {
  return listAllowedIvaConditions(letter).map((condition) => ({
    name: formatIvaConditionLabel(ivaConditionCode(condition)),
    value: condition,
  }));
}

export function conceptChoices(): Array<InteractiveChoice<BillingConcept>> {
  return [
    { name: 'Servicios', value: 'servicios' },
    { name: 'Productos', value: 'productos' },
    { name: 'Productos y servicios', value: 'productos-servicios' },
  ];
}

/** "¿Qué exportás?" de la factura E: la pregunta y la fila "Qué exportás" de "¿Qué datos cambiamos?" (TUI-29). */
export function exportTypeChoices(): Array<InteractiveChoice<ExportType>> {
  return [
    { name: 'Servicios', value: SERVICES_EXPORT_TYPE },
    { description: 'Lleva incoterm y, si los hay, permisos de embarque', name: 'Bienes', value: BILLS_EXPORT_TYPE },
    { name: 'Otros', value: OTHER_EXPORT_TYPE },
  ];
}

export function ivaRateChoices(): Array<InteractiveChoice<BillingIvaRate>> {
  return (['21', '10.5', '27', '5', '2.5', '0'] as const).map((rate) => ({
    name: formatArgentinePercentage(rate),
    value: rate,
  }));
}

/**
 * Monedas del comprobante: pesos y despues las de la tabla de ARCA con codigo ISO, en su orden (dolares y euros
 * primero). Las que ARCA publica solo con un codigo numerico (`002`, oro) quedan para el CLI.
 */
export function currencyChoices(): Array<InteractiveChoice<string>> {
  return ARCA_CURRENCIES.flatMap((currency) => {
    const code = currency.iso ?? (/^[A-Z]{3}$/.test(currency.arca) ? currency.arca : undefined);

    if (!code) {
      return [];
    }

    // El codigo de ARCA tambien la encuentra al escribir: "dol" o "060", como en "Monedas y cotizaciones".
    const keywords = [currency.arca, code].join(' ');

    return code === 'ARS'
      ? [{ keywords, name: 'Pesos', value: ARCA_LOCAL_CURRENCY_CODE }]
      : [{ keywords, name: `${currency.name} (${code})`, value: code }];
  });
}

/**
 * La moneda de una E como la nombra su lista ("Dólares (USD)", "Pesos"), con el codigo de ARCA o el ISO; si no esta en
 * la tabla de monedas, el ISO.
 */
export function exportCurrencyName(currencyCode: string): string {
  const arca = toArcaCurrencyCode(currencyCode);

  return currencyChoices().find((choice) => toArcaCurrencyCode(choice.value) === arca)?.name ?? toIsoCurrencyCode(arca);
}

/**
 * Monedas de una E: las mismas que ofrecen A, B y C, con los dolares primero y con su codigo de ARCA, que estan en la
 * tabla de WSFEX (`table`). Los pesos van siempre: WSFEX los acepta y no se controlan contra la tabla. Sin la tabla
 * (ARCA no respondio o vino vacia), solo dolares y pesos.
 */
export function exportCurrencyChoices(table: ReadonlyArray<{ readonly code: string }>) {
  const listed = new Set(
    table.length > 0 ? table.map((entry) => entry.code.trim().toUpperCase()) : [DEFAULT_EXPORT_CURRENCY_CODE],
  );
  const choices = currencyChoices()
    .map((choice) => ({ ...choice, value: toArcaCurrencyCode(choice.value) }))
    .filter((choice) => choice.value === ARCA_LOCAL_CURRENCY_CODE || listed.has(choice.value));
  const isDefault = (choice: { readonly value: string }) => choice.value === DEFAULT_EXPORT_CURRENCY_CODE;

  return [...choices.filter(isDefault), ...choices.filter((choice) => !isDefault(choice))];
}
