/** "Tu categoría del monotributo": con la tabla que trae ARCLI, así se actualiza en un solo lugar. */
import { BUNDLED_MONOTRIBUTO_TABLE } from '../../../../../src/modules/monotributo/monotributo.bundled';

import { AMOUNT_HINT, formatCents, parseCents } from './amount';
import type { ToolResult } from './result';

export type Activity = 'sales' | 'services';

const inCents = (pesos: number): number => Math.round(pesos * 100);
const LINK = {
  href: 'mas/consultas/#cuánto-te-queda-del-tope-del-monotributo',
  text: 'Que ARCLI lleve la cuenta por vos',
};

/**
 * La tabla puede ser vieja: ARCA la cambia en febrero y agosto, y el sitio se publica con cada versión. Igual que
 * `lastMonotributoUpdateCutoff` de ARCLI. `today`, como `yyyymmdd`.
 */
export function isTableOld(today: string, validFrom = BUNDLED_MONOTRIBUTO_TABLE.validFrom): boolean {
  const year = Number(today.slice(0, 4));
  const cutoff = [`${year}0801`, `${year}0201`].find((date) => today > date) ?? `${year - 1}0801`;

  return validFrom < cutoff;
}

export function categoryResult(raw: string, activity: Activity, today: string): ToolResult {
  const cents = parseCents(raw);
  if (cents === undefined) return { text: AMOUNT_HINT, title: 'Revisá el importe', tone: 'aviso' };

  const { categories } = BUNDLED_MONOTRIBUTO_TABLE;
  const category = categories.find(({ grossIncomeLimit }) => cents <= inCents(grossIncomeLimit));
  const old = isTableOld(today) ? ' Ojo: ARCA ya puede haber publicado valores nuevos.' : '';

  if (!category) {
    const last = categories.at(-1);

    return {
      link: LINK,
      text: `El tope de la categoría ${last?.letter}, la más alta, es ${formatCents(inCents(last?.grossIncomeLimit ?? 0))}. Consultalo con un contador.${old}`,
      title: 'Con esa facturación quedás afuera del monotributo',
      tone: 'aviso',
    };
  }

  const limit = inCents(category.grossIncomeLimit);

  return {
    link: LINK,
    rows: [
      ['Cuota por mes', formatCents(inCents(category.monthlyFee[activity]))],
      ['Tope de la categoría', formatCents(limit)],
      ['Te queda', formatCents(limit - cents)],
      ...(activity === 'sales'
        ? [['Precio máximo por unidad', formatCents(inCents(category.maxUnitPrice))] as const]
        : []),
    ],
    text: `Por lo que facturaste. El alquiler, la superficie y la luz de tu local también cuentan y te pueden subir de categoría.${old}`,
    title: `Categoría ${category.letter}`,
    tone: 'bien',
  };
}
