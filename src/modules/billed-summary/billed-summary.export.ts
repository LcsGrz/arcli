import { withIssuerFlags } from '../../lib/shell/issuer-flag';
import { upperFirst } from '../../lib/text/title-case';
import { formatEnvironmentLabel } from '../config/config.schemas';
import {
  amountCell,
  dateCell,
  type ExportCell,
  type ExportColumn,
  type ExportContent,
  listFile,
  numberCell,
  percentageCell,
  textCell,
} from '../export-file/export-file';
import type { PeriodVouchersOwner } from '../period-vouchers/period-vouchers.export';

import { bestClientLabel, comparisonGaps, comparisonNotice } from './billed-summary.comparison.presenter';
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

type Row = readonly [name: string, value: ExportCell | undefined];

const COLUMNS: ReadonlyArray<ExportColumn<Row>> = [
  ['Dato', ([name]) => textCell(name)],
  ['Valor', ([, value]) => value],
];

function limitRows(summary: BilledSummary): Row[] {
  const { limite, periodo } = summary;

  if (!limite) {
    return [];
  }

  const outcome = projectionOutcome(summary);

  return [
    ['Categoría', textCell(limite.categoria)],
    ['Tope', amountCell(limite.topeCentavos)],
    ['Porcentaje usado', percentageCell(limite.porcentaje)],
    [balanceLabel(summary, limite.restoCentavos), amountCell(Math.abs(limite.restoCentavos))],
    ['Cierre del período', dateCell(periodo.cierre)],
    ...(outcome ? [['Estimación', textCell(upperFirst(outcome))] as const] : []),
  ];
}

function businessRows({ comparacion, mejorCliente }: BilledSummary): Row[] {
  return [
    ...('motivo' in comparacion
      ? []
      : ([
          ['Un año antes, desde', dateCell(comparacion.periodo.desde)],
          ['Un año antes, hasta', dateCell(comparacion.periodo.hasta)],
          ['Un año antes, total', amountCell(comparacion.totalCentavos)],
          ['Diferencia', amountCell(comparacion.diferenciaCentavos)],
          ...(comparacion.porcentaje === undefined
            ? []
            : [['Diferencia en porcentaje', percentageCell(comparacion.porcentaje)] as const]),
        ] as const)),
    ...(mejorCliente
      ? ([
          ['Mejor cliente', textCell(bestClientLabel(mejorCliente))],
          ['Mejor cliente, total', amountCell(mejorCliente.totalCentavos)],
          ...(mejorCliente.porcentaje === undefined
            ? []
            : [['Mejor cliente, parte del total', percentageCell(mejorCliente.porcentaje)] as const]),
        ] as const)
      : []),
    ...('motivo' in comparacion || comparacion.clientesNuevos === undefined
      ? []
      : ([['Clientes nuevos', numberCell(comparacion.clientesNuevos)]] as const)),
  ];
}

function rowsOf(summary: BilledSummary): Row[] {
  const { cantidad, environment, faltantes, periodo, totalCentavos } = summary;
  const text = (value: string) => textCell(withIssuerFlags(value));

  return [
    ['Desde', dateCell(periodo.desde)],
    ['Hasta', dateCell(periodo.hasta)],
    ['Entorno', textCell(formatEnvironmentLabel(environment))],
    ['Comprobantes', numberCell(cantidad)],
    [totalLabel(summary), amountCell(totalCentavos)],
    ...limitRows(summary),
    ...businessRows(summary),
    ...summaryNotices(summary).map((notice) => ['Aviso', text(notice)] as const),
    ...faltantes.map((gap) => ['Falta', text(describeSummaryGap(gap))] as const),
    ['Aviso', text(comparisonNotice(summary.comparacion))],
    ...comparisonGaps(summary.comparacion).map(
      (gap) => ['Falta para comparar', text(describeSummaryGap(gap))] as const,
    ),
  ];
}

export const summaryFile = (summary: BilledSummary, owner: PeriodVouchersOwner): ExportContent =>
  listFile(
    'Resumen',
    COLUMNS,
    () => rowsOf(summary),
    () => serializeSummary(summary, owner),
  );
