import { describeLetters } from '../../lib/text/describe-letters';

import type { PdfMissingCharacters, PdfOutcome } from './pdf.types';

/** Los datos del PDF con texto libre, como se nombran al hablar de ellos. Los demás vienen de las tablas de ARCA. */
const FIELD_NAMES: Readonly<Record<string, string>> = {
  condicionVenta: 'la condición de venta',
  'cuentaPago.nombre': 'el nombre de tu cuenta bancaria',
  'emisor.domicilioComercial': 'tu domicilio',
  'emisor.iibb': 'tu número de ingresos brutos',
  'emisor.razonSocial': 'tu nombre o razón social',
  formaPago: 'la forma de pago',
  incoterms: 'la descripción del incoterm',
  observaciones: 'las observaciones',
  'receptor.documentoNro': 'el ID impositivo del receptor',
  'receptor.domicilio': 'el domicilio del receptor',
  'receptor.idImpositivo': 'el ID impositivo del receptor',
  'receptor.razonSocial': 'el nombre del receptor',
};

const ITEM_FIELD_NAMES: Readonly<Record<string, string>> = {
  codigo: 'el código',
  descripcion: 'la descripción',
  unidadMedida: 'la unidad de medida',
};

function describeText({ characters, field }: PdfMissingCharacters['texts'][number]): string {
  return `${describeLetters(characters)} en ${FIELD_NAMES[field] ?? 'los datos del comprobante'}`;
}

/** Los de los ítems: en una A con dos alícuotas todos llevan la misma descripción, que se nombra una vez. */
function describeItemTexts({ itemCount, texts }: PdfMissingCharacters): string[] {
  return Object.entries(ITEM_FIELD_NAMES).flatMap(([key, name]) => {
    const found = texts.flatMap(({ characters, field }) => {
      const [, position, itemKey] = field.split('.');

      return field.startsWith('items.') && itemKey === key
        ? [{ letters: describeLetters(characters), position: Number(position) + 1 }]
        : [];
    });
    const [first] = found;

    return first && found.length === itemCount && found.every(({ letters }) => letters === first.letters)
      ? [`${first.letters} en ${name}`]
      : found.map(({ letters, position }) => `${letters} en ${name} del ítem ${position}`);
  });
}

/**
 * El aviso de los caracteres que el PDF no pudo dibujar, uno solo con todos: la fuente no trae chino, japonés, árabe ni
 * emojis. El comprobante y su QR no cambian. Vacío si se dibujó todo o no hay PDF.
 */
export function missingCharacterNotices(outcome: PdfOutcome | undefined): string[] {
  if (!outcome || !('path' in outcome) || !outcome.missingCharacters) {
    return [];
  }

  const { missingCharacters } = outcome;
  const described = [
    ...new Set([
      ...missingCharacters.texts.filter(({ field }) => !field.startsWith('items.')).map(describeText),
      ...describeItemTexts(missingCharacters),
    ]),
  ];

  return [
    `El PDF tiene un recuadro en lugar de los caracteres que no puede dibujar: ${described.join('; ')}. El comprobante emitido no cambia.`,
  ];
}
