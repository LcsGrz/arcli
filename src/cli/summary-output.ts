import { formatArgentineDate } from '../lib/dates/argentine-date-time';
import { formatArgentinePercentage } from '../lib/numbers/argentine-amount';
import { upperFirst } from '../lib/text/title-case';
import {
  bestClientLabel,
  comparisonGaps,
  comparisonNotice,
  differenceLabel,
} from '../modules/billed-summary/billed-summary.comparison.presenter';
import { pesos } from '../modules/billed-summary/billed-summary.labels';
import {
  balanceLabel,
  describeSummaryGap,
  PARTIAL_NOTICE,
  projectionOutcome,
  summaryNotices,
  totalLabel,
} from '../modules/billed-summary/billed-summary.presenter';
import type { BilledSummary, SummaryGap } from '../modules/billed-summary/billed-summary.types';
import { formatEnvironmentLabel } from '../modules/config/config.schemas';
import {
  attentionNoticesPanel,
  type KeyValueRow,
  noticePanel,
  renderKeyValueRows,
  sheetPanel,
  uiSymbol,
  withLegend,
} from '../ui';

import { displayPath, plural } from './output-texts';
import { formatRange } from './period-vouchers-output';

/*
 * Lo que ve quien corre `arcli resumen`: una ficha con el período, cuántos son y el total y, solo si se comprobó que no
 * falta ninguno, el tope y lo que queda; debajo, los avisos y lo que falta con su comando.
 */

/** Cuántos faltantes se listan; el resto se cuenta. */
const MAX_LISTED_GAPS = 10;

/** Lo que queda del tope o por cuánto se pasó; `until`, hasta cuándo vale lo que queda. */
function balance(summary: BilledSummary, restoCentavos: number) {
  const { anterior, periodo } = summary;
  const label = balanceLabel(summary, restoCentavos);

  if (restoCentavos < 0) {
    return { amount: pesos(-restoCentavos), label, until: '' };
  }

  const closing = formatArgentineDate(periodo.cierre);

  return {
    amount: pesos(restoCentavos),
    label,
    until: anterior ? ` al ${closing}` : ` hasta el ${closing}`,
  };
}

function limitRows(summary: BilledSummary): KeyValueRow[] {
  const { limite } = summary;

  if (!limite) {
    return [];
  }

  const { categoria, porcentaje, restoCentavos, topeCentavos } = limite;
  const { amount, label, until } = balance(summary, restoCentavos);
  const outcome = projectionOutcome(summary);

  return [
    ['Categoría', categoria],
    ['Tope', pesos(topeCentavos)],
    ['Usado', formatArgentinePercentage(porcentaje)],
    [label, `${amount}${until}`],
    ...(outcome ? [['Estimación', upperFirst(outcome)] as const] : []),
  ];
}

/** Contra un año antes, el mejor cliente y cuántos son nuevos. Lo que no se sabe no lleva fila: lo dice el aviso. */
function businessRows({ comparacion, mejorCliente }: BilledSummary): KeyValueRow[] {
  const compared = 'motivo' in comparacion ? undefined : comparacion;
  const share =
    mejorCliente?.porcentaje === undefined ? '' : ` (${formatArgentinePercentage(mejorCliente.porcentaje)} del total)`;

  return [
    ...(compared
      ? ([
          ['Un año antes', pesos(compared.totalCentavos)],
          ['Diferencia', differenceLabel(compared.diferenciaCentavos, compared.porcentaje)],
        ] as const)
      : []),
    ...(mejorCliente
      ? ([
          ['Mejor cliente', bestClientLabel(mejorCliente)],
          ['Le facturaste', `${pesos(mejorCliente.totalCentavos)}${share}`],
        ] as const)
      : []),
    ...(compared?.clientesNuevos === undefined
      ? []
      : ([['Clientes nuevos', String(compared.clientesNuevos)]] as const)),
  ];
}

function gapItems(gaps: readonly SummaryGap[]): string[] {
  const more = gaps.length - MAX_LISTED_GAPS;

  return [
    ...gaps.slice(0, MAX_LISTED_GAPS).map(describeSummaryGap),
    ...(more > 0 ? [`${more} más: están todos en \`--json\``] : []),
  ];
}

/** El número principal en una oración, para repetirlo donde la ficha ya no se ve. */
export function summaryHeadline(summary: BilledSummary): string {
  if (!summary.limite) {
    return `${totalLabel(summary)}: ${pesos(summary.totalCentavos)}.`;
  }

  const { amount, label } = balance(summary, summary.limite.restoCentavos);

  return `${label} ${amount}.`;
}

export const formatExportedSummary = (file: string): string =>
  noticePanel(`Se exportó el resumen a ${displayPath(file)}.`, 'success');

export function formatSummaryAsText(summary: BilledSummary): string {
  const { cantidad, comparacion, environment, faltantes, limite, periodo, totalCentavos } = summary;
  const separator = ` ${uiSymbol('separator')} `;
  const sheet = sheetPanel(
    'Resumen',
    renderKeyValueRows([
      ['Período', `${formatRange(periodo)}${separator}${formatEnvironmentLabel(environment)}`],
      ['Cantidad', plural(cantidad, 'comprobante', 'comprobantes')],
      [totalLabel(summary), pesos(totalCentavos)],
      ...limitRows(summary),
      ...businessRows(summary),
    ]),
    limite && limite.restoCentavos < 0 ? { footer: 'Pasaste el tope', tone: 'warning' } : undefined,
  );

  return [
    withLegend(sheet, ['Las notas de crédito restan. Lo que está en otra moneda se suma en pesos, con su cotización.']),
    // El de "es parcial" va con la lista de lo que falta.
    attentionNoticesPanel('Avisos', [
      ...summaryNotices(summary).map((notice) =>
        notice === PARTIAL_NOTICE ? { items: gapItems(faltantes), text: notice } : notice,
      ),
      { items: gapItems(comparisonGaps(comparacion)), text: comparisonNotice(comparacion) },
    ]),
  ].join('\n\n');
}
