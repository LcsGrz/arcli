import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND, type ExportVoucherKind } from '../catalog/export-kinds';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { noteSide, VOUCHER_KIND_MAP } from '../catalog/voucher-kind-map';
import type { FacturaA } from '../catalog/voucher-values';

import {
  associableNoteChoices,
  exportInvoiceChoice,
  exportNoteChoices,
  type InteractiveChoice,
  invoiceKindChoices,
  reciboChoices,
  voucherKindKeywords,
  withWithheldChoices,
} from './choices';
import type { NewOption } from './new-options';

export type AssociatedKind = ExportVoucherKind | VoucherKindDefinition;

/** Las familias del selector "¿Sobre qué comprobante?" de una nota. */
export type AssociatedFamily = 'factura' | 'nota-credito' | 'nota-debito' | 'recibo';

interface AssociatedKindOption extends InteractiveChoice<AssociatedKind> {
  /** Para la marca "(nuevo)": la opcion que la trajo. */
  readonly newOption?: NewOption;
}

/** Una familia del menu de comprobantes en dos pasos: lo comun a las notas y a "Cargar un archivo". */
export interface KindGroup<Option> {
  readonly description: string;
  readonly family: AssociatedFamily;
  readonly name: string;
  readonly options: readonly Option[];
  /** La pregunta del segundo nivel; con una sola opcion no se hace. */
  readonly question: string;
}

export type AssociatedKindGroup = KindGroup<AssociatedKindOption>;

/** Nombre y pregunta de cada familia: los mismos en las notas y en "Cargar un archivo". Las familias van en este orden. */
const FAMILY_TEXTS: Record<AssociatedFamily, { name: string; question: string }> = {
  factura: { name: 'Facturas', question: '¿Qué factura?' },
  'nota-credito': { name: 'Notas de crédito', question: '¿Qué nota de crédito?' },
  'nota-debito': { name: 'Notas de débito', question: '¿Qué nota de débito?' },
  recibo: { name: 'Recibos', question: '¿Qué recibo?' },
};

/**
 * Lo que encuentra una familia al escribir en la lista de familias, ademas de su nombre: los atajos y codigos de ARCA
 * de sus opciones (`ncb`, `8`), para que escribirlos lleve a la familia.
 */
export function familyKeywords(options: ReadonlyArray<{ readonly keywords?: string }>): string {
  return options.flatMap((option) => (option.keywords ? [option.keywords] : [])).join(' ');
}

/**
 * Las notas de `side` (credito o debito) que puede ajustar una nota de `kind`: de A a C, despues las FCE de A a C y
 * al final la de exportacion E.
 */
function noteOptions(
  kind: 'credito' | 'debito',
  side: 'credito' | 'debito',
  invoices: ReadonlyArray<InteractiveChoice<VoucherKindDefinition>>,
): AssociatedKindOption[] {
  const notes = invoices
    .flatMap((invoice) => associableNoteChoices(kind, invoice.value))
    .filter((note) => noteSide(note.value) === side);
  const exportNote = side === 'credito' ? EXPORT_CREDIT_NOTE_KIND : EXPORT_DEBIT_NOTE_KIND;

  return [...notes, ...exportNoteChoices().filter((note) => note.value === exportNote)].map((note) => ({
    ...note,
    newOption: 'notas-sobre-notas',
  }));
}

/**
 * Lo que puede ajustar una nota de `kind`, en dos niveles: primero el tipo de documento y despues el comprobante.
 * Adentro, las letras van de A a C, despues las FCE y al final la E (arranca marcada la C: `initialVoucherKind`). Solo quedan las familias con alguna opcion.
 */
export function associatedKindGroups(kind: 'credito' | 'debito', facturaA?: FacturaA): AssociatedKindGroup[] {
  const invoices = invoiceKindChoices();
  const groups: AssociatedKindGroup[] = [
    {
      description: 'A, B o C, de crédito electrónica (FCE) o de exportación E',
      family: 'factura',
      name: FAMILY_TEXTS['factura'].name,
      options: [...invoices, { ...exportInvoiceChoice(), newOption: 'notas-e' }],
      question: FAMILY_TEXTS['factura'].question,
    },
    {
      description: 'Para ajustar una nota de crédito ya emitida',
      family: 'nota-credito',
      name: FAMILY_TEXTS['nota-credito'].name,
      options: noteOptions(kind, 'credito', invoices),
      question: FAMILY_TEXTS['nota-credito'].question,
    },
    {
      description: 'Para ajustar una nota de débito ya emitida',
      family: 'nota-debito',
      name: FAMILY_TEXTS['nota-debito'].name,
      options: noteOptions(kind, 'debito', invoices),
      question: FAMILY_TEXTS['nota-debito'].question,
    },
    {
      description: 'Recibo A, B o C por un cobro',
      family: 'recibo',
      name: FAMILY_TEXTS['recibo'].name,
      options: reciboChoices().map((recibo) => ({
        ...recibo,
        newOption: recibo.value.letter === 'c' ? 'recibo' : 'recibos-a-b',
      })),
      question: FAMILY_TEXTS['recibo'].question,
    },
  ];

  return groups
    .filter((group) => group.options.length > 0)
    .map((group) => ({ ...group, options: withWithheldChoices(group.options, facturaA) }));
}

/** Las opciones nuevas de una familia: la familia lleva la marca mientras tenga alguna, como un submenu. */
export function groupNewOptions(group: KindGroup<{ readonly newOption?: NewOption }>): NewOption[] {
  return [...new Set(group.options.flatMap((option) => (option.newOption ? [option.newOption] : [])))];
}

/** Las descripciones de "Cargar un archivo": las de las notas y del menu principal, sin la E (va por `arcli fe --cargar`). */
const FILE_DESCRIPTIONS: Record<AssociatedFamily, string> = {
  factura: 'A, B o C, o de crédito electrónica (FCE)',
  'nota-credito': 'Descuento, devolución o anulación de una factura',
  'nota-debito': 'Cargo adicional sobre una factura',
  recibo: 'Recibo A, B o C por un cobro',
};

export type FileVoucherGroup = KindGroup<InteractiveChoice<VoucherKindDefinition>>;

/**
 * Los comprobantes de "Cargar un archivo", los mismos que aceptan `--cargar` de `arcli <tipo>` por WSFE, en las mismas
 * familias y el mismo orden que el menu de las notas: de A a C, despues las FCE. El asociado de una nota va en el archivo.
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
  const options: Record<AssociatedFamily, FileVoucherGroup['options']> = {
    factura: invoiceKindChoices(),
    'nota-credito': notes('credito'),
    'nota-debito': notes('debito'),
    recibo: reciboChoices(),
  };

  return (Object.keys(FAMILY_TEXTS) as AssociatedFamily[]).map((family) => ({
    description: FILE_DESCRIPTIONS[family],
    family,
    name: FAMILY_TEXTS[family].name,
    options: options[family],
    question: FAMILY_TEXTS[family].question,
  }));
}
