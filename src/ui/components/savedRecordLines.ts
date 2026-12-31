import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { findSearchMatches } from '../../lib/text/search';
import { upperFirst } from '../../lib/text/title-case';
import { panelContentWidth } from '../primitives/renderPanel';
import { uiSymbol } from '../primitives/symbols';
import { bold, padEndVisible, visibleWidth } from '../primitives/text';

/** Un cliente o un ítem guardado en su lista. */
export interface SavedRecordLine {
  readonly alias?: string;
  /** Lo que va a la derecha del nombre: el documento de un cliente, el precio de un ítem. */
  readonly aside?: string;
  /** Lo de la segunda línea, antes del último uso; lo que no está no va. */
  readonly detail: ReadonlyArray<string | undefined>;
  /** El último uso (ISO UTC): `usado el 15/11/2026`; sin usar todavía, nada. */
  readonly lastUsedAt?: string;
  readonly name: string;
}

const GAP = '  ';

/** Lo que coincide con la búsqueda, en negrita (sin color, igual: el texto no cambia). */
function highlighted(text: string, filter: string | undefined): string {
  if (filter === undefined || text === '') {
    return text;
  }

  const matches = findSearchMatches(text, filter);
  let cursor = 0;
  let out = '';

  for (const { end, start } of matches) {
    out += `${text.slice(cursor, start)}${bold(text.slice(start, end))}`;
    cursor = end;
  }

  return `${out}${text.slice(cursor)}`;
}

/**
 * Las filas de una lista de guardados (`arcli clientes`, `arcli items`): alias, nombre y lo de la derecha en la primera
 * línea, y el detalle debajo, con una línea en blanco entre uno y otro. Si un nombre es tan largo que no deja lugar, lo
 * de la derecha baja a la segunda solo en esa fila. Con `filter`, lo que coincide va en negrita.
 */
export function savedRecordLines(records: readonly SavedRecordLine[], filter?: string): string[] {
  const aliasWidth = Math.max(0, ...records.map(({ alias = '' }) => visibleWidth(alias)));
  const indent = aliasWidth === 0 ? '' : ' '.repeat(aliasWidth) + GAP;
  const asideWidth = Math.max(0, ...records.map(({ aside = '' }) => visibleWidth(aside)));
  const nameRoom = panelContentWidth('wide') - visibleWidth(indent) - GAP.length - asideWidth;
  const nameWidth = Math.max(0, ...records.map(({ name }) => visibleWidth(name)).filter((width) => width <= nameRoom));

  return records.flatMap((record, index) => {
    const alias = aliasWidth === 0 ? '' : padEndVisible(highlighted(record.alias ?? '', filter), aliasWidth) + GAP;
    const name = highlighted(record.name, filter);
    const aside = record.aside === undefined ? undefined : highlighted(record.aside, filter);
    const fits = record.aside === undefined || visibleWidth(record.name) <= nameRoom;
    const first = fits
      ? `${alias}${padEndVisible(name, nameWidth)}${aside ? `${GAP}${aside}` : ''}`
      : `${alias}${name}`;
    const lastUse = record.lastUsedAt && `usado el ${formatArgentineDate(record.lastUsedAt)}`;
    const second = [fits ? undefined : aside, ...record.detail, lastUse].filter((part) => part !== undefined);
    // La segunda línea empieza en mayúscula aunque falte lo primero: `Usado el 15/11/2026`.
    const detail = upperFirst(second.join(` ${uiSymbol('separator')} `));

    return [...(index > 0 ? [''] : []), first.trimEnd(), ...(second.length > 0 ? [`${indent}${detail}`] : [])];
  });
}
