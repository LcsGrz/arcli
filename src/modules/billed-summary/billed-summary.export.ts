import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatArgentineNumber } from '../../lib/numbers/argentine-amount';
import { withIssuerFlags } from '../../lib/shell/issuer-flag';
import { upperFirst } from '../../lib/text/title-case';
import { formatEnvironmentLabel } from '../config/config.schemas';
import { csvAmount, type CsvColumn, csvText, type ExportContent, toCsv } from '../export-file/export-file';
import type { PeriodVouchersOwner } from '../period-vouchers/period-vouchers.export';

import {
  balanceLabel,
  describeSummaryGap,
  projectionOutcome,
  serializeSummary,
  summaryNotices,
  totalLabel,
} from './billed-summary.presenter';
import type { BilledSummary } from './billed-summary.types';

/* El archivo de `arcli resumen --exportar`: lo mismo que se ve en pantalla, con una fila por dato. */

type Row = readonly [name: string, value: string];

const COLUMNS: ReadonlyArray<CsvColumn<Row>> = [
  ['Dato', ([name]) => name],
  ['Valor', ([, value]) => value],
];

function limitRows(summary: BilledSummary): Row[] {
  const { limite, periodo } = summary;

  if (!limite) {
    return [];
  }

  const outcome = projectionOutcome(summary);

  return [
    ['Categoría', limite.categoria],
    ['Tope', csvAmount(limite.topeCentavos)],
    ['Porcentaje usado', formatArgentineNumber(limite.porcentaje)],
    [balanceLabel(summary, limite.restoCentavos), csvAmount(Math.abs(limite.restoCentavos))],
    ['Cierre del período', formatArgentineDate(periodo.cierre)],
    ...(outcome ? [['Estimación', csvText(upperFirst(outcome))] as const] : []),
  ];
}

function rowsOf(summary: BilledSummary): Row[] {
  const { cantidad, environment, faltantes, periodo, totalCentavos } = summary;
  const text = (value: string) => csvText(withIssuerFlags(value));

  return [
    ['Desde', formatArgentineDate(periodo.desde)],
    ['Hasta', formatArgentineDate(periodo.hasta)],
    ['Entorno', formatEnvironmentLabel(environment)],
    ['Comprobantes', String(cantidad)],
    [totalLabel(summary), csvAmount(totalCentavos)],
    ...limitRows(summary),
    ...summaryNotices(summary).map((notice) => ['Aviso', text(notice)] as const),
    ...faltantes.map((gap) => ['Falta', text(describeSummaryGap(gap))] as const),
  ];
}

export const summaryFile = (summary: BilledSummary, owner: PeriodVouchersOwner): ExportContent => ({
  csv: () => toCsv(COLUMNS, rowsOf(summary)),
  json: () => serializeSummary(summary, owner),
});
