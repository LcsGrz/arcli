import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { uiSymbol } from '../primitives/symbols';
import { colorize, padEndVisible, truncateVisible, visibleWidth, wrapBalancedText } from '../primitives/text';

/**
 * Un punto de venta de la lista del asistente (TUI-38), con los datos sin texto: la misma forma que la fila de
 * `modules/interactive/sales-points`, asi el asistente y el storybook pasan las filas tal cual y los textos salen de aca.
 */
export interface SalesPointRowView {
  readonly number: number;
  /** El tipo de emision que informa ARCA (`CAE - RECE`): WSFEX no lo trae, y es lo primero que se saca si no entra. */
  readonly emissionType?: string;
  /** Sin definir si esta habilitado; `since`, yyyymmdd. */
  readonly status?: { readonly kind: 'blocked' } | { readonly kind: 'closed'; readonly since: string };
  /** Para que sirve, en la lista de la configuracion. */
  readonly services: ReadonlyArray<'wsfe' | 'wsfex'>;
  /** El de la config: con su nota. */
  readonly configured: boolean;
}

/** Como se lee cada servicio en la lista de la configuracion, donde van juntos. */
const SERVICE_LABELS: Readonly<Record<'wsfe' | 'wsfex', string>> = {
  wsfe: 'A, B y C',
  wsfex: 'Exportación (E)',
};

/** La nota de la fila del punto de venta que ya esta en la config. */
const CONFIGURED_NOTE = '(el de tu configuración)';

/** La linea antes de la pregunta cuando la lista no se pudo traer: sin certificado, sin red o con ARCA caido. */
const FAILED = 'No se pudo traer la lista de ARCA: escribí el número.';

/** En Configuracion, si fallo solo la de A, B y C: la de la E se muestra igual. */
const WSFE_FAILED = 'No se pudo traer de ARCA la lista de A, B y C: van los de exportación, o escribí el número.';

/**
 * La linea gris que avisa que la lista de puntos de venta no se pudo traer. `onlyWsfe`: en Configuracion, fallo la de
 * A, B y C y la de la E se muestra igual. Con `columns` (el ancho de la terminal), partida en lineas parejas.
 */
export function formatSalesPointsFailed(onlyWsfe = false, columns?: number): string {
  const text = onlyWsfe ? WSFE_FAILED : FAILED;
  const lines = columns === undefined ? [text] : wrapBalancedText(text, columns);

  return lines.map((line) => colorize(line, 'muted')).join('\n');
}

/** Lo que ocupa el cursor de la lista (`❯ `, `pointerRow`) antes de cada fila. */
const CURSOR_WIDTH = 2;

function statusText(status: NonNullable<SalesPointRowView['status']>): string {
  return status.kind === 'blocked' ? 'bloqueado' : `de baja desde ${formatArcaDateAsArgentineDate(status.since)}`;
}

/**
 * Las filas de la lista de puntos de venta: `3   CAE - RECE · bloqueado`, con el numero alineado en su columna, el
 * estado si no esta habilitado, para que sirve (en la de la config, y en la de la E, que no trae tipo de emision) y la
 * nota del de la config al final. Con `columns`
 * (el ancho de la terminal), una fila que no entra pierde primero el tipo de emision, que es lo que menos dice, y si
 * igual no entra, se recorta.
 */
export function formatSalesPointRows(rows: readonly SalesPointRowView[], columns?: number): string[] {
  const numberWidth = Math.max(0, ...rows.map((row) => visibleWidth(String(row.number))));
  const separator = ` ${uiSymbol('separator')} `;
  const room = columns === undefined ? Number.POSITIVE_INFINITY : columns - CURSOR_WIDTH;

  return rows.map((row) => {
    // WSFEX no trae el tipo de emision: en la lista de la E (sin las marcas de la config), la fila dice para que sirve.
    // Como el tipo, es lo primero que se saca si la fila no entra.
    const description = row.emissionType ?? (row.services.length === 0 ? SERVICE_LABELS.wsfex : undefined);
    const details = [
      ...(row.status ? [statusText(row.status)] : []),
      ...row.services.map((service) => SERVICE_LABELS[service]),
    ];
    const note = row.configured ? colorize(CONFIGURED_NOTE, 'muted') : '';
    const labelWith = (parts: readonly string[]) =>
      `${padEndVisible(String(row.number), numberWidth)}   ${[parts.join(separator), note].filter(Boolean).join('  ')}`.trimEnd();
    const full = labelWith([...(description ? [description] : []), ...details]);
    const label = visibleWidth(full) <= room ? full : labelWith(details);

    return visibleWidth(label) <= room ? label : truncateVisible(label, room, uiSymbol('ellipsis'));
  });
}
