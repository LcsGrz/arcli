import { ARCA_LOST_LETTER, lettersLostInArca, toArcaText } from '../../lib/text/arca-rewrite';
import { joinWithAnd } from '../../lib/text/join-with-and';

import { EXPORT_TEXT_LIMITS, type ExportTextField } from './export.text-fields';
import type { ExportIssuedVoucher, ExportVoucherPayload } from './export.types';

/*
 * Los textos libres de la E y las letras que WSFEX no guarda (`arca-rewrite`): lo que se cambia antes de mandar, lo que
 * se avisa y lo que volvió de ARCA con `¿`.
 */

/** Los textos libres de un comprobante E; `item`, la descripción de uno. */
export type ExportFreeText = Exclude<ExportTextField, 'description'> | 'item' | 'itemCode';

/** Un texto libre de un comprobante. */
export interface ExportFreeTextValue {
  readonly field: ExportFreeText;
  /** Solo en los de un ítem: cuál es, desde 1, y si es el único. */
  readonly item?: { readonly only: boolean; readonly position: number };
  readonly value: string;
}

const EXPORT_FREE_TEXT_NAMES: Readonly<Record<ExportFreeText, string>> = {
  clientAddress: 'el domicilio del receptor',
  clientName: 'el nombre del receptor',
  clientTaxId: 'el ID impositivo del receptor',
  commercialObservations: 'las observaciones comerciales',
  incotermDescription: 'la descripción del incoterm',
  item: 'la descripción del ítem',
  itemCode: 'el código del ítem',
  observations: 'las observaciones',
  paymentTerms: 'la forma de pago',
};

/** `el nombre del receptor`, `la descripción del ítem 2`. */
export function exportFreeTextName({ field, item }: Pick<ExportFreeTextValue, 'field' | 'item'>): string {
  return `${EXPORT_FREE_TEXT_NAMES[field]}${item && !item.only ? ` ${item.position}` : ''}`;
}

type ItemTexts = { readonly code?: string; readonly description: string };
type WithTexts = Readonly<Partial<Record<ExportTextField, string>>> & { readonly items?: readonly ItemTexts[] };

/** Una entrada o un comprobante E con sus textos como se mandan a ARCA (`toArcaText`). */
export function withArcaTexts<T extends WithTexts>(source: T): T {
  const fields = (Object.keys(EXPORT_TEXT_LIMITS) as ExportTextField[]).flatMap((field) => {
    const value = source[field];

    return value === undefined ? [] : [[field, toArcaText(value)] as const];
  });

  return {
    ...source,
    ...Object.fromEntries(fields),
    ...(source.items
      ? {
          items: source.items.map((item) => ({
            ...item,
            ...(item.code === undefined ? {} : { code: toArcaText(item.code) }),
            description: toArcaText(item.description),
          })),
        }
      : {}),
  };
}

function textsOfPayload(payload: ExportVoucherPayload): ExportFreeTextValue[] {
  const items = payload.Items.Item;

  return [
    { field: 'clientName', value: payload.Cliente },
    { field: 'clientAddress', value: payload.Domicilio_cliente },
    { field: 'clientTaxId', value: payload.Id_impositivo },
    ...items.flatMap(({ Pro_codigo, Pro_ds }, index) => {
      const item = { only: items.length === 1, position: index + 1 };

      return [
        { field: 'itemCode' as const, item, value: Pro_codigo },
        { field: 'item' as const, item, value: Pro_ds },
      ];
    }),
    { field: 'paymentTerms', value: payload.Forma_pago },
    { field: 'incotermDescription', value: payload.Incoterms_Ds },
    { field: 'observations', value: payload.Obs },
    { field: 'commercialObservations', value: payload.Obs_comerciales },
  ];
}

/** Un texto entero en otro alfabeto tiene cientos de letras: con estas se entiende cuál es. */
const MAX_LISTED_LETTERS = 10;

function describeLetters(letters: readonly string[]): string {
  const listed = letters.slice(0, MAX_LISTED_LETTERS).map((letter) => `"${letter}"`);
  const more = letters.length - listed.length;

  return joinWithAnd(more > 0 ? [...listed, `${more} más`] : listed);
}

/** Un solo aviso con las letras de la solicitud que ARCA cambia por `¿` y en qué dato está cada una. */
export function lostLettersWarnings(payload: ExportVoucherPayload): string[] {
  const lost = textsOfPayload(payload).flatMap((text) => {
    const letters = lettersLostInArca(text.value);

    return letters.length > 0 ? [`${describeLetters(letters)} en ${exportFreeTextName(text)}`] : [];
  });

  return lost.length > 0
    ? [
        `ARCA no guarda algunas letras y las cambia por "${ARCA_LOST_LETTER}": ${lost.join('; ')}. Se puede emitir igual; si no querés que cambien, escribilas de otra forma.`,
      ]
    : [];
}

/** El aviso de los textos que se copian de un comprobante de ARCA y traen `¿`; sin ninguno, nada. */
export function copiedDoubtfulWarnings(subject: string, texts: readonly ExportFreeTextValue[], hint: string): string[] {
  const copied = texts.map((text) => `${exportFreeTextName(text)} ("${text.value}")`);

  return copied.length > 0
    ? [`${subject} ${joinWithAnd(copied)}: ARCA puede haber cambiado letras por "${ARCA_LOST_LETTER}". ${hint}`]
    : [];
}

/** Lo que dice `copiedDoubtfulWarnings` en el asistente, que no tiene opciones para nombrar. */
export const CHECK_COPIED_TEXTS_HINT = 'Fijate si falta alguna antes de emitir.';

/**
 * Los textos de un comprobante que vienen con `¿`: ARCA puede haber cambiado letras, aunque también puede ser el signo
 * de una pregunta. `sent`: salen de lo guardado al emitir, así que solo se duda de los del cliente, que una versión
 * anterior reemplazaba con lo de ARCA (`completeRecord`).
 */
export function doubtfulExportTexts(voucher: ExportIssuedVoucher, sent: boolean): ExportFreeTextValue[] {
  const { items = [] } = voucher;
  const client: ExportFreeTextValue[] = [
    { field: 'clientName', value: voucher.clientName },
    { field: 'clientAddress', value: voucher.clientAddress },
    { field: 'clientTaxId', value: voucher.clientTaxId ?? '' },
  ];
  const others: ExportFreeTextValue[] = [
    ...items.map(({ description }, index) => ({
      field: 'item' as const,
      item: { only: items.length === 1, position: index + 1 },
      value: description,
    })),
    { field: 'paymentTerms', value: voucher.paymentTerms ?? '' },
    { field: 'incotermDescription', value: voucher.incotermDescription ?? '' },
    { field: 'commercialObservations', value: voucher.commercialObservations ?? '' },
    { field: 'observations', value: voucher.observations ?? '' },
  ];

  return [...client, ...(sent ? [] : others)].filter(({ value }) => value.includes(ARCA_LOST_LETTER));
}
