import { formatArcaPeriodAsArgentinePeriod } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatVoucherPlural } from '../catalog/voucher-names';
import { namedVoucherKind, voucherRangeLabel } from '../catalog/voucher-types';
import { monotributoReminderText } from '../monotributo/monotributo.dates';
import { orNull, type PeriodVouchersOwner } from '../period-vouchers/period-vouchers.export';
import { fromCents, optionalPesos } from '../vouchers/voucher-record.values';
import { IMPORT_COMMAND } from '../vouchers/voucher-series';

import { TOP_CATEGORY } from './billed-summary';
import { comparisonGaps, serializeBestClient, serializeComparison } from './billed-summary.comparison.presenter';
import { days, pesos } from './billed-summary.labels';
import { MIN_AVERAGED_MONTHS } from './billed-summary.projection';
import { OUTSIDE_SOURCES } from './billed-summary.sources';
import type { BilledSummary, SummaryGap, SummaryProjection } from './billed-summary.types';

/*
 * El `--json` de `arcli resumen` y sus avisos, los mismos en el texto. Si no está completo no hay tope, porcentaje ni
 * resto en ninguno de los dos.
 */

/** @internal Exportado para los tests. */
export const EXPERIMENTAL_NOTICE =
  'Función experimental. Este número sale de los comprobantes guardados en esta computadora. Antes de tomar una decisión, comparalo con el del Portal Monotributo de ARCA.';

export const PARTIAL_NOTICE =
  'El total es parcial: no está comprobado que estén todos los comprobantes, así que no se calcula cuánto te queda del tope.';

const OTHER_LIMITS_NOTICE = 'La categoría también mira la superficie, la luz y el alquiler, no solo lo facturado.';

const CONDITION_NAMES = { 'responsable-inscripto': 'responsable inscripto', 'sujeto-exento': 'exento' } as const;

/** Si no está completo, se dice en el mismo renglón del número. */
export const totalLabel = ({ completo }: Pick<BilledSummary, 'completo'>): string =>
  completo ? 'Total' : 'Total parcial';

/** Lo que queda del tope o por cuánto se pasó. */
export function balanceLabel({ anterior }: Pick<BilledSummary, 'anterior'>, restoCentavos: number): string {
  if (restoCentavos < 0) {
    return 'Te pasaste por';
  }

  return anterior ? 'Te quedaron' : 'Te quedan';
}

/** Por qué no hay tope. Es parte del `--json`. */
function noLimitReason({
  completo,
  limite,
  status,
}: BilledSummary): 'categoria-desconocida' | 'incompleto' | 'no-monotributista' | undefined {
  if (limite) {
    return undefined;
  }

  if (status?.kind === 'no-monotributista') {
    return 'no-monotributista';
  }

  return completo ? 'categoria-desconocida' : 'incompleto';
}

/** Si se pasaría el tope (cuál, si no es el de la categoría) y en qué mes; nada si ya se pasó o no se estima. */
export function projectionOutcome({ limite, proyeccion: projection }: BilledSummary): string | undefined {
  const tope = limite?.origen === 'config' ? 'el tope de `monotributo.tope`' : 'el tope';

  if (projection?.resultado === 'se-pasa') {
    return `pasarías ${tope} en ${formatArcaPeriodAsArgentinePeriod(projection.mesDelTope)}`;
  }

  return projection?.resultado === 'no-se-pasa' ? `no pasarías ${tope}` : undefined;
}

/** La estimación en palabras, con los datos que usa, o por qué no hay. */
function projectionNotice(summary: BilledSummary): string[] {
  const { periodo, proyeccion: projection } = summary;

  // Lo de quien recién se inscribió lo dice el aviso de la categoría.
  if (!projection || projection.resultado === 'recien-inscripto') {
    return [];
  }

  if (projection.resultado === 'pocos-meses') {
    return [
      `No se estima cómo terminás el período: hacen falta al menos ${MIN_AVERAGED_MONTHS} meses completos desde tu primer comprobante y hay ${projection.meses}.`,
    ];
  }

  const { categoria, meses, promedioCentavos, totalCentavos } = projection;
  const outcome = projectionOutcome(summary);

  return [
    `Es una estimación: al ritmo de los últimos ${meses} meses completos (${pesos(promedioCentavos)} por mes), cerrarías el ${formatArgentineDate(periodo.cierre)} con ${pesos(totalCentavos)}${outcome ? ` y ${outcome}` : ''}. ${
      categoria
        ? `Por lo facturado, te correspondería la categoría ${categoria}.`
        : `Eso pasa el tope de la categoría ${TOP_CATEGORY}, la más alta: quedarías afuera del monotributo.`
    } No cuenta aumentos de precios ni cambios de los topes.`,
  ];
}

/** Lo que hay que saber antes de usar el número, en el orden en que se lee: primero, que es experimental. */
export function summaryNotices(summary: BilledSummary): string[] {
  const {
    categoriaDesde,
    cerrado,
    completo,
    dueDates,
    exclusion,
    limite,
    posteriores,
    proyeccion,
    status,
    tableNotices,
  } = summary;

  return [
    EXPERIMENTAL_NOTICE,
    ...(completo ? [] : [PARTIAL_NOTICE]),
    ...(status?.kind === 'no-monotributista'
      ? [
          `En el padrón de ARCA figurás como ${CONDITION_NAMES[status.condicion]}, no como monotributista: no hay un tope para mostrar.`,
        ]
      : []),
    ...(status?.kind === 'desconocida'
      ? [
          `No se pudo saber tu categoría del monotributo en el padrón de ARCA${status.detalle ? ` (${status.detalle})` : ''}: el total va sin tope.`,
        ]
      : []),
    // Antes que el del período que cuenta para recategorizarse, que sigue la idea.
    ...dueDates.map(monotributoReminderText),
    ...(cerrado
      ? [
          `Si estás por recategorizarte, el que cuenta es el período que ya cerró, ${days(cerrado)}: \`${cerrado.comando}\`.`,
        ]
      : []),
    ...(exclusion
      ? [
          `En los últimos 12 meses (${days(exclusion)}) facturaste ${pesos(exclusion.totalCentavos)}. ${
            exclusion.totalCentavos > exclusion.topeCentavos
              ? `Pasaste el tope de la categoría ${exclusion.categoria}, la más alta, de ${pesos(exclusion.topeCentavos)}. Puede que ya no te corresponda el monotributo: revisalo en ARCA.`
              : `El tope de la categoría ${exclusion.categoria}, la más alta, es ${pesos(exclusion.topeCentavos)}. Si lo pasás en cualquier momento, quedás afuera del monotributo.`
          }`,
        ]
      : []),
    ...(posteriores.cantidad > 0
      ? [
          `${posteriores.cantidad === 1 ? 'Hay 1 comprobante' : `Hay ${posteriores.cantidad} comprobantes`} con fecha posterior a hoy por ${pesos(posteriores.totalCentavos)}: no está en el total${limite ? ', pero sí en el porcentaje y en lo que queda' : ''}.`,
        ]
      : []),
    ...(categoriaDesde
      ? [
          `Tu categoría rige desde ${formatArcaPeriodAsArgentinePeriod(categoriaDesde)}, dentro de este período. Si te inscribiste entonces, ARCA puede proyectar lo facturado a 12 meses${
            proyeccion?.resultado === 'recien-inscripto'
              ? '. ARCLI no lo hace, y por eso tampoco estima cómo terminás el período.'
              : ', y ARCLI no lo hace.'
          }`,
        ]
      : []),
    ...(limite?.origen === 'config' ? ['El tope es el de `monotributo.tope`, no el de tu categoría.'] : []),
    ...projectionNotice(summary),
    ...(limite ? [OTHER_LIMITS_NOTICE] : []),
    ...tableNotices,
  ];
}

/** Algo que falta, en una línea, con el comando que lo arregla. */
export function describeSummaryGap({ comando, desde, detalle, hasta, motivo, puntoVenta, tipo }: SummaryGap): string {
  const command = `\`${comando}\``;

  if (motivo === 'testing') {
    return `En testing ARCA no informa los puntos de venta y no se puede comprobar. El de verdad: ${command}`;
  }

  if (motivo === 'sin-confirmar') {
    return comando.startsWith(IMPORT_COMMAND)
      ? `Lo que no emitiste con ARCLI en esta computadora y no está guardado. Bajá los emitidos de Mis Comprobantes e importalos: ${command}`
      : `No está confirmado que esté guardado lo que no emitiste con ARCLI en esta computadora (${OUTSIDE_SOURCES}). Si ya está todo: ${command}`;
  }

  if (puntoVenta === undefined) {
    return `ARCA no dio tus puntos de venta${tipo === undefined ? '' : ' de exportación'} (${detalle}): ${command}`;
  }

  if (tipo === undefined) {
    return `ARCA no dio los últimos números del pv ${puntoVenta} (${detalle}): ${command}`;
  }

  const series = `${formatVoucherPlural(namedVoucherKind(tipo))} del pv ${puntoVenta}`;

  if (motivo === 'consulta-fallida') {
    return `ARCA no dio el último número de ${series} (${detalle}): ${command}`;
  }

  if (desde === undefined) {
    return `${series}, que no se terminaron de revisar: ${command}`;
  }

  const which =
    hasta === undefined
      ? `${series}, desde el número ${desde}, si hay`
      : voucherRangeLabel(tipo, puntoVenta, desde, hasta);
  const problem = {
    numeracion: '',
    'sin-cotizacion': ', sin la cotización guardada',
    'sin-total': ', sin el total guardado',
  };

  return `${which}${problem[motivo]}: ${command}${detalle ? `. ${detalle}` : ''}`;
}

/** Sin tope, el campo no va. */
function serializeProjection(projection: SummaryProjection | undefined) {
  if (!projection) {
    return {};
  }

  const estimate = 'totalCentavos' in projection ? projection : undefined;
  const month = projection.resultado === 'se-pasa' ? projection.mesDelTope : undefined;

  return {
    proyeccion: {
      categoria: orNull(estimate?.categoria),
      mesDelTope: month === undefined ? null : `${month.slice(0, 4)}-${month.slice(4)}`,
      mesesPromediados: 'meses' in projection ? projection.meses : null,
      promedioMensual: orNull(optionalPesos(estimate?.promedioCentavos)),
      resultado: projection.resultado,
      total: orNull(optionalPesos(estimate?.totalCentavos)),
    },
  };
}

const serializeGap = ({ comando, desde, detalle, hasta, motivo, puntoVenta, tipo }: SummaryGap) => ({
  comando,
  desde: orNull(desde),
  detalle: orNull(detalle),
  hasta: orNull(hasta),
  motivo,
  puntoVenta: orNull(puntoVenta),
  tipoArca: orNull(tipo),
});

/** El `--json`. Los importes, en pesos. */
export function serializeSummary(summary: BilledSummary, { cuit, environment }: PeriodVouchersOwner) {
  const { anterior, cantidad, completo, faltantes, limite, periodo, posteriores, totalCentavos } = summary;

  return {
    anterior,
    avisos: summaryNotices(summary),
    cantidad,
    categoria: orNull(limite?.categoria),
    comparacion: {
      ...serializeComparison(summary.comparacion),
      faltantes: comparisonGaps(summary.comparacion).map(serializeGap),
    },
    completo,
    cuit,
    entorno: environment,
    faltantes: faltantes.map(serializeGap),
    mejorCliente: serializeBestClient(summary.mejorCliente),
    periodo: { cierre: periodo.cierre, desde: periodo.desde, hasta: periodo.hasta },
    porcentaje: orNull(limite?.porcentaje),
    posteriores: { cantidad: posteriores.cantidad, total: fromCents(posteriores.totalCentavos) },
    ...serializeProjection(summary.proyeccion),
    resto: limite ? fromCents(limite.restoCentavos) : null,
    sinTope: orNull(noLimitReason(summary)),
    tope: limite ? fromCents(limite.topeCentavos) : null,
    topeOrigen: orNull(limite?.origen),
    total: fromCents(totalCentavos),
  };
}
