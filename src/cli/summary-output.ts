import { formatArgentineDate } from '../lib/dates/argentine-date-time';
import { formatArgentinePercentage } from '../lib/numbers/argentine-amount';
import { describeSummaryGap, PARTIAL_NOTICE, summaryNotices } from '../modules/billed-summary/billed-summary.presenter';
import type { BilledSummary } from '../modules/billed-summary/billed-summary.types';
import { formatMoneyLabel } from '../modules/catalog/labels';
import { formatEnvironmentLabel } from '../modules/config/config.schemas';
import { fromCents } from '../modules/vouchers/voucher-record.values';
import { attentionNoticesPanel, type KeyValueRow, renderKeyValueRows, sheetPanel, uiSymbol, withLegend } from '../ui';

import { plural } from './output-texts';
import { formatRange } from './period-vouchers-output';

/*
 * Lo que ve quien corre `arcli resumen`: una ficha con el período, cuántos son y el total y, solo si se comprobó que no
 * falta ninguno, el tope y lo que queda; debajo, los avisos y lo que falta con su comando.
 */

/** Cuántos faltantes se listan; el resto se cuenta. */
const MAX_LISTED_GAPS = 10;

const pesos = (cents: number) => formatMoneyLabel(fromCents(cents));

function limitRows({ anterior, limite, periodo }: BilledSummary): KeyValueRow[] {
  if (!limite) {
    return [];
  }

  const { categoria, porcentaje, restoCentavos, topeCentavos } = limite;
  const closing = formatArgentineDate(periodo.cierre);
  const left: KeyValueRow =
    restoCentavos < 0
      ? ['Te pasaste por', pesos(-restoCentavos)]
      : anterior
        ? ['Te quedaron', `${pesos(restoCentavos)} al ${closing}`]
        : ['Te quedan', `${pesos(restoCentavos)} hasta el ${closing}`];

  return [
    ['Categoría', categoria],
    ['Tope', pesos(topeCentavos)],
    ['Usado', formatArgentinePercentage(porcentaje)],
    left,
  ];
}

export function formatSummaryAsText(summary: BilledSummary): string {
  const { cantidad, completo, environment, faltantes, limite, periodo, totalCentavos } = summary;
  const separator = ` ${uiSymbol('separator')} `;
  const sheet = sheetPanel(
    'Resumen',
    renderKeyValueRows([
      ['Período', `${formatRange(periodo)}${separator}${formatEnvironmentLabel(environment)}`],
      ['Cantidad', plural(cantidad, 'comprobante', 'comprobantes')],
      [completo ? 'Total' : 'Total parcial', pesos(totalCentavos)],
      ...limitRows(summary),
    ]),
    limite && limite.restoCentavos < 0 ? { footer: 'Pasaste el tope', tone: 'warning' } : undefined,
  );
  const more = faltantes.length - MAX_LISTED_GAPS;
  const missing = {
    items: [
      ...faltantes.slice(0, MAX_LISTED_GAPS).map(describeSummaryGap),
      ...(more > 0 ? [`${more} más: están todos en \`--json\``] : []),
    ],
    text: PARTIAL_NOTICE,
  };

  return [
    withLegend(sheet, ['Las notas de crédito restan. Lo que está en otra moneda se suma en pesos, con su cotización.']),
    // El de "es parcial" va con la lista de lo que falta.
    attentionNoticesPanel(
      'Avisos',
      summaryNotices(summary).map((notice) => (notice === PARTIAL_NOTICE ? missing : notice)),
    ),
  ].join('\n\n');
}
