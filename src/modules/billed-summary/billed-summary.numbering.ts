import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { AppError } from '../../lib/errors/app-error';
import { isPointOfSaleError } from '../../lib/errors/query-error';
import { EXPORT_VOUCHER_KINDS } from '../catalog/export-kinds';
import { VOUCHER_KIND_MAP } from '../catalog/voucher-kind-map';
import { isExportVoucherType } from '../catalog/voucher-types';
import type { ArcliEnvironment } from '../config/config.schemas';
import { padronFailureParts } from '../padron/padron';
import { cutsService } from '../period-vouchers/period-vouchers.fetch';
import {
  checkPeriodNumbering,
  type MissingVouchers,
  missingVouchersLookups,
} from '../period-vouchers/period-vouchers.missing';
import { isImportedSeries } from '../vat-book/vat-book.completeness';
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
export const C_TYPES: readonly number[] = Object.values(VOUCHER_KIND_MAP)
  .filter(({ letter }) => letter === 'c')
  .map(({ arcaType }) => arcaType);

/** La factura y las notas E. Se preguntan en cada punto de venta de exportación, haya o no guardadas. */
export const E_TYPES: readonly number[] = EXPORT_VOUCHER_KINDS.map(({ arcaType }) => arcaType);

const POINTS_COMMAND = 'arcli parametros puntos-venta';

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

/** Lo que contestó ARCA de cada serie, y las consultas que fallaron. */
export interface AskedNumbers {
  readonly gaps: readonly SummaryGap[];
  /** El último número de cada serie según ARCA ahora. */
  readonly lastNumbers: readonly LastNumber[];
  /**
   * Las hechas en la web: ARCA no lista su punto de venta y lo rechaza, o son E importadas y el certificado no está
   * autorizado para WSFEX.
   */
  readonly web: readonly VoucherSeries[];
}

/**
 * Le pregunta a ARCA el último número de cada tipo C en cada punto de venta que lista, el de cada E en los de
 * exportación y el de todo lo guardado (también A y B). Un error deja esa serie sin comprobar; si es de todo el servicio
 * (sin conexión, sin autorizar), no se le pregunta nada más. No se anota en la base: el resumen solo lee. `retry`: el
 * comando que repite este resumen.
 */
export async function askLastNumbers(
  arca: SummaryArca,
  saved: VoucherPeriod,
  now: Date,
  retry: string,
): Promise<AskedNumbers> {
  const savedSeries = uniqueSeries([
    ...saved.boundaries,
    ...saved.records,
    ...saved.lastNumbers.filter(({ numero }) => numero > 0),
  ]);
  const savedExports = savedSeries.filter(({ tipo }) => isExportVoucherType(tipo));
  const downServices = new Set<boolean>();
  const [wsfe, wsfex] = await Promise.all([
    listPoints(() => arca.pointsOfSale(), { comando: POINTS_COMMAND }),
    listPoints(
      () => arca.exportPointsOfSale(),
      { comando: retry, tipo: E_TYPES[0] },
      // Con ese certificado no se emitió ninguna E: las que haya son de la web, y las que falten las cubre la confirmación.
      (error) => isExportNotAuthorized(error) && savedExports.every((series) => isImportedSeries(saved, series)),
    ),
  ]);
  const gaps: SummaryGap[] = [wsfe, wsfex].flatMap(({ gap }) => (gap ? [gap] : []));
  const lastNumbers: LastNumber[] = [];
  const web: VoucherSeries[] = wsfex.isDown && !wsfex.gap ? [...savedExports] : [];

  if (wsfe.isDown) {
    downServices.add(false);
  }

  if (wsfex.isDown) {
    downServices.add(true);
  }

  const series = uniqueSeries([
    ...(wsfe.points ?? []).flatMap((puntoVenta) => C_TYPES.map((tipo) => ({ puntoVenta, tipo }))),
    ...(wsfex.points ?? []).flatMap((puntoVenta) => E_TYPES.map((tipo) => ({ puntoVenta, tipo }))),
    ...savedSeries,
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

        return;
      }

      if (downServices.has(isExport)) {
        return;
      }

      if (isPointOfSaleError(answer.reason)) {
        const { points } = isExport ? wsfex : wsfe;

        if (points && !points.includes(one.puntoVenta)) {
          web.push(one);
        } else if (!gaps.some(({ puntoVenta, tipo }) => puntoVenta === one.puntoVenta && tipo === undefined)) {
          // Bloqueado o de baja: es el punto de venta, no cada tipo.
          gaps.push(failedQuery(answer.reason, { comando: POINTS_COMMAND, puntoVenta: one.puntoVenta }));
        }

        return;
      }

      gaps.push(failedQuery(answer.reason, { comando: recentCommand(one), ...one }));

      if (cutsService(answer.reason)) {
        downServices.add(isExport);
      }
    });
  }

  return { gaps, lastNumbers, web };
}

/**
 * Los puntos de venta de un servicio; sin `points`, no se sabe cuáles son. Con `isHarmless`, ese error es ninguno.
 * `isDown`: no se le puede preguntar nada más.
 */
async function listPoints(
  ask: () => Promise<readonly number[]>,
  gap: Pick<SummaryGap, 'comando' | 'tipo'>,
  isHarmless: (error: unknown) => boolean = () => false,
): Promise<{ readonly gap?: SummaryGap; readonly isDown?: boolean; readonly points?: readonly number[] }> {
  try {
    return { points: await ask() };
  } catch (error) {
    return { ...(isHarmless(error) ? { points: [] } : { gap: failedQuery(error, gap) }), isDown: cutsService(error) };
  }
}

const isExportNotAuthorized = (error: unknown): boolean =>
  error instanceof AppError && error.code === 'WSFEX_SERVICE_NOT_AUTHORIZED';

function failedQuery(error: unknown, gap: Pick<SummaryGap, 'comando' | 'puntoVenta' | 'tipo'>): SummaryGap {
  return { ...gap, detalle: padronFailureParts(error).reason, motivo: 'consulta-fallida' };
}

/** Los números que faltan en `periodo` con lo guardado (`saved`) y lo que dijo ARCA. */
export async function numberingGaps(
  { environment, now, store }: Pick<BilledSummaryInput, 'environment' | 'now' | 'store'>,
  saved: VoucherPeriod,
  periodo: VoucherDateRange,
  { lastNumbers, web }: Pick<AskedNumbers, 'lastNumbers' | 'web'>,
): Promise<SummaryGap[]> {
  const today = formatDateAsArcaDate(now);
  const lastOf = (series: VoucherSeries) =>
    lastNumbers.find((last) => seriesKey(last) === seriesKey(series))?.numero ?? 0;
  const webKeys = new Set(web.map(seriesKey));
  const answered = new Set([...lastNumbers, ...web].map(seriesKey));
  // Lo que ARCA ya había dicho antes: si ahora no lo sabe, hay por lo menos hasta ahí.
  const noted = saved.lastNumbers.filter((last) => last.numero > 0 && answered.has(seriesKey(last)));
  // Hecha en la web de ARCA: el web service no la conoce. Los huecos y el principio cuentan igual; que no falte ninguno
  // después del último guardado lo confirma la persona.
  const isFromWeb = (series: VoucherSeries) =>
    webKeys.has(seriesKey(series)) || (isImportedSeries(saved, series) && lastOf(series) === 0);
  const input = {
    ...saved,
    // Vale el primero de cada serie.
    lastNumbers: [...lastNumbers.filter(({ numero }) => numero > 0), ...noted, ...lastNumbers],
    periodo,
  };
  const { sinTerminar = [], ...outside } = await readOutOfPeriod(store, (found) =>
    missingVouchersLookups({ ...input, ...found }, today),
  );
  const unfinished = new Set(sinTerminar.map(seriesKey));
  const { faltantes } = checkPeriodNumbering({ ...input, ...outside }, today);

  const isSaved = (series: VoucherSeries) =>
    [...saved.records, ...saved.boundaries].some((one) => seriesKey(one) === seriesKey(series));
  /** Hasta cuál falta en una de la web, si no se sabe: el que ya estaba anotado. Sin uno mayor, no falta ninguno. */
  const upToNoted = (missing: MissingVouchers): MissingVouchers[] => {
    const hasta = noted.find((last) => seriesKey(last) === seriesKey(missing))?.numero ?? 0;

    return hasta >= missing.desde ? [{ ...missing, hasta }] : [];
  };

  return [
    ...faltantes
      .filter((missing) => !unfinished.has(seriesKey(missing)))
      .flatMap((missing) => (missing.hasta === null && isFromWeb(missing) ? upToNoted(missing) : [missing]))
      .map((missing): SummaryGap => {
        const { desde, hasta, puntoVenta, tipo } = missing;
        const last = lastOf(missing);

        return {
          ...(isFromWeb(missing) || needsFile(missing, last, environment)
            ? fromFile(missing, isSaved(missing))
            : fromArca(missing, last, environment)),
          desde,
          ...(hasta === null ? {} : { hasta }),
          motivo: 'numeracion',
          puntoVenta,
          tipo,
        };
      }),
    // La E con demasiados comprobantes cerca del borde: no se terminó de revisar.
    ...sinTerminar.map((series): SummaryGap => ({ comando: recentCommand(series), motivo: 'numeracion', ...series })),
  ];
}

type GapFix = Pick<SummaryGap, 'comando' | 'detalle'>;

const countOf = (desde: number, hasta: number): number => hasta - desde + 1;

/**
 * Si faltan varios que ningún comando trae juntos: van con el archivo. En testing no hay, y de la E no trae las que
 * están en moneda extranjera (`readIssuedVouchers`). `last`: el último de ARCA, o 0.
 */
function needsFile(
  { comando, desde, hasta, tipo }: MissingVouchers,
  last: number,
  environment: ArcliEnvironment,
): boolean {
  return (
    environment === 'produccion' &&
    !isExportVoucherType(tipo) &&
    hasta !== null &&
    comando.includes('<número>') &&
    // Justo los que lista `ultimos`.
    !(hasta === last && countOf(desde, hasta) <= MAX_RECENT_VOUCHERS)
  );
}

/** Con el archivo de Mis Comprobantes. `isSaved`: si ya hay alguno de la serie. */
function fromFile({ desde, haciaAtras, hasta }: MissingVouchers, isSaved: boolean): GapFix {
  if (hasta !== null && hasta > desde) {
    return {
      comando: IMPORT_COMMAND,
      detalle: `Bajá de Mis Comprobantes un archivo que incluya del ${desde} al ${hasta}`,
    };
  }

  return {
    comando: IMPORT_COMMAND,
    ...(haciaAtras === undefined || !isSaved
      ? {}
      : {
          detalle: `Bajá de Mis Comprobantes un archivo que empiece antes, con el ${hasta} incluido: el mismo no alcanza`,
        }),
  };
}

/**
 * Los comandos de `voucher-series.ts` traen `<número>` si faltan más de los que lista `ultimos`: acá se tienen que poder
 * correr tal cual. `last`: el último de ARCA, o 0.
 */
function fromArca(missing: MissingVouchers, last: number, environment: ArcliEnvironment): GapFix {
  const { comando, desde, haciaAtras, hasta, puntoVenta, tipo } = missing;

  if (hasta === null) {
    return { comando };
  }

  // El principio: con el pegado al período ya se sabe que los de más atrás son de antes.
  const isStart = haciaAtras !== undefined && hasta !== last;
  const advice = environment === 'produccion' ? importAdvice(desde, hasta, isStart && haciaAtras === 1) : {};

  if (isStart) {
    return { comando: consultCommand(tipo, hasta, puntoVenta), ...advice };
  }

  return {
    comando: !comando.includes('<número>')
      ? comando
      : hasta === last
        ? `${recentCommand({ puntoVenta, tipo })} --cantidad ${MAX_RECENT_VOUCHERS}`
        : consultCommand(tipo, desde, puntoVenta),
    ...advice,
  };
}

/** `isOpenStart`: sin ninguno anterior guardado, no se sabe cuántos faltan. */
function importAdvice(desde: number, hasta: number, isOpenStart: boolean): Pick<SummaryGap, 'detalle'> {
  const count = isOpenStart ? hasta : countOf(desde, hasta);

  return count > MAX_RECENT_VOUCHERS
    ? {
        detalle: `${isOpenStart ? 'Si faltan más de antes,' : 'Son muchos:'} conviene importar el archivo de Mis Comprobantes`,
      }
    : {};
}
