import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { VOUCHER_KIND_MAP } from '../catalog/voucher-kind-map';
import { isExportVoucherType } from '../catalog/voucher-types';
import { padronFailureParts } from '../padron/padron';
import { cutsService } from '../period-vouchers/period-vouchers.fetch';
import { checkPeriodNumbering, missingVouchersLookups } from '../period-vouchers/period-vouchers.missing';
import { isImportedSeries } from '../vat-book/vat-book.completeness';
import { voucherShortcut } from '../vouchers/voucher-fetch-command';
import { MAX_RECENT_VOUCHERS } from '../vouchers/voucher-history';
import type { LastNumber, VoucherPeriod } from '../vouchers/voucher-record-store';
import {
  bySeries,
  consultCommand,
  readOutOfPeriod,
  recentCommand,
  type VoucherDateRange,
  type VoucherSeries,
} from '../vouchers/voucher-series';

import type { BilledSummaryInput, SummaryArca, SummaryGap } from './billed-summary.types';

/*
 * Si están todos los comprobantes de un período: los huecos y los bordes son los de `comprobantes`
 * (`checkPeriodNumbering`), pero contra el último número que ARCA informa ahora, no el que quedó anotado. Los comandos no
 * llevan el entorno: lo agrega `buildBilledSummary`.
 */

/** Los tipos que emite un monotributista: C, su FCE y el recibo. Se preguntan en cada punto de venta, haya o no guardados. */
const C_TYPES: readonly number[] = Object.values(VOUCHER_KIND_MAP)
  .filter(({ letter }) => letter === 'c')
  .map(({ arcaType }) => arcaType);

/** Cuántas consultas van juntas, como en `fetchVoucherNumbers`. */
const CONCURRENCY = 4;

/** El archivo que se baja de Mis Comprobantes, con el nombre de los ejemplos de la ayuda. */
export const IMPORT_COMMAND = 'arcli comprobantes importar emitidos.csv';

const seriesKey = ({ puntoVenta, tipo }: VoucherSeries): string => `${puntoVenta}-${tipo}`;

function uniqueSeries(series: readonly VoucherSeries[]): VoucherSeries[] {
  return [
    ...new Map(series.map(({ puntoVenta, tipo }) => [seriesKey({ puntoVenta, tipo }), { puntoVenta, tipo }])).values(),
  ].toSorted(bySeries);
}

/** El último número de cada serie según ARCA ahora, y las consultas que fallaron. */
export interface AskedNumbers {
  readonly gaps: readonly SummaryGap[];
  readonly lastNumbers: readonly LastNumber[];
}

/**
 * Le pregunta a ARCA el último número de cada tipo C en cada punto de venta que lista, y el de todo lo guardado (también
 * la E, A y B). Un error deja esa serie sin comprobar; si es de todo el servicio (sin conexión, sin autorizar), no se le
 * pregunta nada más. No se anota en la base: el resumen solo lee.
 */
export async function askLastNumbers(arca: SummaryArca, saved: VoucherPeriod, now: Date): Promise<AskedNumbers> {
  const gaps: SummaryGap[] = [];
  const lastNumbers: LastNumber[] = [];
  const downServices = new Set<boolean>();
  let points: readonly number[] = [];

  try {
    points = await arca.pointsOfSale();
  } catch (error) {
    gaps.push(failedQuery(error, 'arcli parametros puntos-venta'));

    if (cutsService(error)) {
      downServices.add(false);
    }
  }

  const series = uniqueSeries([
    ...points.flatMap((puntoVenta) => C_TYPES.map((tipo) => ({ puntoVenta, tipo }))),
    ...saved.boundaries,
    ...saved.records,
    ...saved.lastNumbers.filter(({ numero }) => numero > 0),
  ]);

  for (let start = 0; start < series.length; start += CONCURRENCY) {
    const batch = series
      .slice(start, start + CONCURRENCY)
      .filter(({ tipo }) => !downServices.has(isExportVoucherType(tipo)));
    const answers = await Promise.allSettled(batch.map(async (one) => arca.lastNumber(one)));

    answers.forEach((answer, index) => {
      const one = batch[index] as VoucherSeries;
      const isExport = isExportVoucherType(one.tipo);

      if (answer.status === 'fulfilled') {
        lastNumbers.push({ ...one, consultadoEl: now.toISOString(), numero: answer.value });
      } else if (!downServices.has(isExport)) {
        gaps.push({ ...failedQuery(answer.reason, recentCommand(one)), ...one });

        if (cutsService(answer.reason)) {
          downServices.add(isExport);
        }
      }
    });
  }

  return { gaps, lastNumbers };
}

function failedQuery(error: unknown, comando: string): SummaryGap {
  return { comando, detalle: padronFailureParts(error).reason, motivo: 'consulta-fallida' };
}

/** Los números que faltan en `periodo` con lo guardado (`saved`) y lo que dijo ARCA. */
export async function numberingGaps(
  store: BilledSummaryInput['store'],
  saved: VoucherPeriod,
  periodo: VoucherDateRange,
  lastNumbers: readonly LastNumber[],
  now: Date,
): Promise<SummaryGap[]> {
  const today = formatDateAsArcaDate(now);
  // Hecha en la web de ARCA: el web service no la conoce, así que el último es el importado. Que no falte ninguno
  // después lo confirma la persona.
  const isFromWeb = (series: VoucherSeries) =>
    isImportedSeries(saved, series) &&
    !lastNumbers.some((last) => seriesKey(last) === seriesKey(series) && last.numero > 0);
  const input = {
    ...saved,
    lastNumbers: lastNumbers.map((last) =>
      isFromWeb(last) ? { ...last, numero: lastSavedNumber(saved, last) } : last,
    ),
    periodo,
  };
  const { sinTerminar = [], ...outside } = await readOutOfPeriod(store, (found) =>
    missingVouchersLookups({ ...input, ...found }, today),
  );
  const unfinished = new Set(sinTerminar.map(seriesKey));
  const { faltantes } = checkPeriodNumbering({ ...input, ...outside }, today);

  return [
    ...faltantes
      .filter((missing) => !unfinished.has(seriesKey(missing)))
      .map(({ comando, desde, hasta, puntoVenta, tipo }): SummaryGap => {
        const series = { puntoVenta, tipo };

        return {
          comando: isFromWeb(series) ? IMPORT_COMMAND : runnable(comando, { ...series, desde, hasta }, lastNumbers),
          desde,
          ...(hasta === null ? {} : { hasta }),
          motivo: 'numeracion',
          ...series,
        };
      }),
    // La E con demasiados comprobantes cerca del borde: no se terminó de revisar.
    ...sinTerminar.map((series): SummaryGap => ({ comando: recentCommand(series), motivo: 'numeracion', ...series })),
  ];
}

/** El último guardado hasta el fin del período; si hay uno después, el final se confirma con ese. */
function lastSavedNumber({ boundaries, records }: VoucherPeriod, series: VoucherSeries): number {
  const isSame = (other: VoucherSeries) => seriesKey(other) === seriesKey(series);

  return Math.max(
    0,
    boundaries.find(isSame)?.previous?.numero ?? 0,
    ...records.filter(isSame).map(({ numero }) => numero),
  );
}

/**
 * Los de `voucher-series.ts` traen `<número>` si faltan más de los que lista `ultimos`: acá se tienen que poder correr tal
 * cual. Si llegan hasta el último de ARCA, los más nuevos que entran; si no, el más cercano a lo guardado.
 */
function runnable(
  comando: string,
  { desde, hasta, puntoVenta, tipo }: { readonly desde: number; readonly hasta: number | null } & VoucherSeries,
  lastNumbers: readonly LastNumber[],
): string {
  if (!comando.includes('<número>')) {
    return comando;
  }

  const last = lastNumbers.find((candidate) => seriesKey(candidate) === seriesKey({ puntoVenta, tipo }))?.numero;

  return last !== undefined && last === hasta
    ? `arcli ultimos ${voucherShortcut(tipo)} --pv ${puntoVenta} --cantidad ${MAX_RECENT_VOUCHERS}`
    : consultCommand(tipo, desde, puntoVenta);
}
