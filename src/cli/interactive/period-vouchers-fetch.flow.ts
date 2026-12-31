import { markQueryError } from '../../lib/errors/query-error';
import { formatVoucherPlural, formatVouchersWithArticle } from '../../modules/catalog/voucher-names';
import { namedVoucherKind, voucherRangeLabel } from '../../modules/catalog/voucher-types';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import { describeLocalLookup } from '../../modules/local-data/local-save.presenter';
import type { PeriodVouchers } from '../../modules/period-vouchers/period-vouchers';
import {
  countNumbers,
  type FetchedMissing,
  type FetchFailure,
  fetchMissingVouchers,
  type FetchReport,
  type NumberRange,
  resolveMissingRanges,
} from '../../modules/period-vouchers/period-vouchers.fetch';
import { voucherShortcut } from '../../modules/vouchers/voucher-fetch-command';
import { isArcaOnly } from '../../modules/vouchers/voucher-lookup';
import { queryableVoucherOf, resolveQueryableVoucher, type VoucherSource } from '../../modules/vouchers/voucher-query';
import { bySeries, type VoucherSeries } from '../../modules/vouchers/voucher-series';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { attentionNoticesPanel, noticePanel, writeTerminalOutput } from '../../ui';
import { LOCAL_RECORDS_BUSY_TEXT, openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';
import { plural } from '../output-texts';
import { isPromptCancellation } from '../prompt-cancellation';

import { type ArcaWaitOptions, waitForArca } from './arca-wait';
import type { PeriodContext } from './period-vouchers.flow';
import { confirm } from './prompts';
import { showAssistantError } from './show-assistant-error';

/*
 * "Traer de ARCA los que faltan", de "Comprobantes de un período".
 */

/** Con más para pedir hacia adelante, se avisa que puede tardar y se pregunta; hacia atrás se pregunta de a tramos. */
const ASK_BEFORE_FETCHING = 50;

/** Cuántos rangos se nombran de los que ARCA no dio; el resto se cuenta. */
const MAX_NAMED = 10;

/** El gateway del servicio de ese tipo, como `ultimos`. */
function sourcesOf({ session }: PeriodContext): (tipo: number) => VoucherSource {
  return (tipo) => {
    const voucher = queryableVoucherOf(tipo) ?? resolveQueryableVoucher(voucherShortcut(tipo));

    return voucher.service === 'wsfex'
      ? { ...voucher, gateway: new ArcaClientFactory().createExportGateway(session.runtime) }
      : { ...voucher, gateway: session.historyGateway };
  };
}

/** Los números seguidos de una serie, juntos: `Facturas A 103 a 104 del pv 3`. */
function namedNumbers(numbers: readonly NumberRange[]): string {
  const ranges: NumberRange[] = [];

  for (const range of numbers.toSorted((left, right) => bySeries(left, right) || left.desde - right.desde)) {
    const last = ranges.at(-1);

    if (last && bySeries(last, range) === 0 && range.desde === last.hasta + 1) {
      ranges[ranges.length - 1] = { ...last, hasta: range.hasta };
    } else {
      ranges.push(range);
    }
  }

  const names = ranges
    .slice(0, MAX_NAMED)
    .map((range) => voucherRangeLabel(range.tipo, range.puntoVenta, range.desde, range.hasta));
  const more = countNumbers(ranges.slice(MAX_NAMED));

  return [...names, ...(more > 0 ? [`${more} más`] : [])].join(', ');
}

/** Lo que pasó con la base al traer, sin repetir el mismo aviso. */
function writeFetchNotices({ owner }: PeriodContext, reports: readonly FetchReport[]): void {
  const notices = reports.flatMap(({ local, puntoVenta, tipo }) =>
    describeLocalLookup(local, {
      environment: owner.environment,
      pointOfSale: puntoVenta,
      shortcut: voucherShortcut(tipo),
    }),
  );

  writeLocalDataNotices([...new Map(notices.map((notice) => [notice.text, notice])).values()]);
}

/** Lo que no salió, para debajo del resultado nuevo. */
type Outcome = Pick<
  FetchedMissing,
  'failures' | 'notFound' | 'notStored' | 'reports' | 'saved' | 'skipped' | 'stopped' | 'unreadable'
>;

/** Las series que ARCA rechazó, cada una con su motivo. */
function rejectedSeries(failures: readonly FetchFailure[]): string[] {
  return failures.flatMap(({ error, series }) =>
    series
      ? [
          `No se pudieron traer ${formatVouchersWithArticle(namedVoucherKind(series.tipo))} del pv ${series.puntoVenta}: ${(error instanceof Error ? error.message : String(error)).replace(/\.?$/, '.')}`,
        ]
      : [],
  );
}

const namedSeries = (series: readonly VoucherSeries[]): string =>
  series
    .map(({ puntoVenta, tipo }) => `${formatVoucherPlural(namedVoucherKind(tipo))} del pv ${puntoVenta}`)
    .join(', ');

function problemsOf({ failures, notFound, notStored, saved, skipped, stopped, unreadable }: Outcome): string[] {
  const kept =
    saved === 0
      ? 'no se llegó a guardar ninguno'
      : `se ${saved === 1 ? 'llegó' : 'llegaron'} a guardar ${plural(saved, 'comprobante', 'comprobantes')}`;

  return [
    ...(stopped ? [`La base no deja guardar, así que no se pidió nada más: ${kept}.`] : []),
    ...(!stopped && failures.length > 0 ? [`No se pudo traer todo: ${kept}.`] : []),
    ...rejectedSeries(failures),
    ...(skipped.length > 0 ? [`Por eso no se pidieron: ${namedSeries(skipped)}.`] : []),
    ...(notFound.length > 0 ? [`ARCA no tiene: ${namedNumbers(notFound)}.`] : []),
    ...(unreadable.length > 0 ? [`Existen en ARCA y ARCLI no los pudo leer: ${namedNumbers(unreadable)}.`] : []),
    ...(notStored.length > 0
      ? [
          `ARCA los tiene y ARCLI no los guarda, porque no tienen CAE o ARCA no dice cómo se autorizaron: ${namedNumbers(notStored)}. Por eso van a seguir figurando como faltantes.`,
        ]
      : []),
  ];
}

/** Lo que se avisa debajo del resultado nuevo, para que quede a la vista. */
export type AfterFetch = () => Promise<void>;

function afterFetch(context: PeriodContext, outcome: Outcome): AfterFetch {
  return async () => {
    // El de una serie va en los avisos; el que corta un servicio, entero.
    for (const { error } of outcome.failures.filter((failure) => !failure.series)) {
      await showAssistantError(markQueryError(error));
    }

    const problems = problemsOf(outcome);

    if (problems.length > 0) {
      writeTerminalOutput(attentionNoticesPanel('Avisos', problems));
    }

    writeFetchNotices(context, outcome.reports);
  };
}

/** La base de comprobantes, y las esperas cuyo spinner dice si está tomada. */
function fetchStore({ owner, runtime }: PeriodContext) {
  let busy: () => void = () => undefined;
  const records = openLocalVoucherRecords(
    { config: runtime.config, cuit: owner.cuit, environment: owner.environment },
    { onWaiting: () => busy() },
  );
  const waiting = <T>(
    text: string,
    run: (signal: AbortSignal, setText: (text: string) => void) => Promise<T>,
    options: ArcaWaitOptions,
  ): Promise<T> =>
    waitForArca(
      text,
      (signal, setText) => {
        busy = () => setText(LOCAL_RECORDS_BUSY_TEXT);

        return run(signal, setText);
      },
      options,
    );

  return { records, waiting };
}

/**
 * Antes de pedirle nada a ARCA, que la base se pueda leer: lo que se traiga sin poder guardarlo se pierde. Si no se puede,
 * lo dice.
 */
async function canStore(
  { owner }: PeriodContext,
  { records, waiting }: ReturnType<typeof fetchStore>,
  { desde, puntoVenta, tipo }: PeriodVouchers['faltantes'][number],
): Promise<boolean> {
  try {
    await waiting(
      'Leyendo lo guardado en esta computadora...',
      () => records.findByNumbers(tipo, puntoVenta, [desde]),
      { pending: true },
    );

    return true;
  } catch (error) {
    if (isPromptCancellation(error)) {
      throw error;
    }

    await showAssistantError(
      toLocalDataAppError(error, 'read', { base: 'comprobantes', environment: owner.environment }),
    );
    writeTerminalOutput(noticePanel('No se pidió nada a ARCA ni se guardó nada.', 'warning'));

    return false;
  }
}

/** Lo que se va a pedir, como mucho; con muchos hacia adelante, pregunta. */
async function confirmFetch(ranges: readonly NumberRange[]): Promise<boolean> {
  const many = countNumbers(ranges.filter((range) => !range.haciaAtras)) > ASK_BEFORE_FETCHING;

  writeTerminalOutput(
    noticePanel(
      `Vamos a pedirle a ARCA como mucho ${plural(countNumbers(ranges), 'comprobante', 'comprobantes')}: se frena al salir del período.${many ? ' Son muchos: puede tardar.' : ''}`,
      many ? 'warning' : 'info',
    ),
  );

  return !many || confirm('¿Los traemos?', 'Sí, traerlos', 'No, volver');
}

/** Hacia atrás no apareció el principio: pregunta si seguir buscando. `asked`: cuántos van hacia atrás. */
async function confirmKeepLooking(pending: readonly NumberRange[], asked: number): Promise<boolean> {
  const series = pending.map(({ hasta, puntoVenta, tipo }) => voucherRangeLabel(tipo, puntoVenta, hasta));

  writeTerminalOutput(
    noticePanel(
      `Ya se pidieron ${asked} hacia atrás y todavía no apareció uno anterior al período. Seguiría desde: ${series.join(', ')}.`,
      'warning',
    ),
  );

  return confirm('¿Seguimos buscando?', 'Sí, seguir', 'No, dejar acá');
}

/** Lo que salió antes de pedir nada (`resolveMissingRanges`). */
const emptyOutcome = (resolved: Pick<Outcome, 'failures' | 'reports' | 'skipped' | 'stopped'>): Outcome => ({
  ...resolved,
  notFound: [],
  notStored: [],
  saved: 0,
  unreadable: [],
});

/** Pide los rangos y, hacia atrás, sigue mientras se quiera. */
async function fetchRanges(
  context: PeriodContext,
  result: PeriodVouchers,
  { records, waiting }: ReturnType<typeof fetchStore>,
  ranges: readonly NumberRange[],
  sourceOf: (tipo: number) => VoucherSource,
  resolved: Outcome,
): Promise<Outcome> {
  const total = countNumbers(ranges);
  const progress = (done: number) => `Trayendo de ARCA: ${done} de como mucho ${total}...`;
  let outcome = resolved;
  let pending = ranges;
  let done = 0;
  let askedBackward = 0;

  for (;;) {
    const before = done;
    const fetched = await waiting(
      progress(before),
      (signal, setText) =>
        fetchMissingVouchers({
          environment: context.owner.environment,
          failures: outcome.failures,
          lookup: { arcaOnly: isArcaOnly({}, context.runtime), records },
          onProgress: (count) => {
            done = before + count;
            setText(progress(done));
          },
          periodo: result.periodo,
          ranges: pending,
          signal,
          sourceOf,
        }),
      { query: true },
    );

    outcome = {
      failures: fetched.failures,
      notFound: [...outcome.notFound, ...fetched.notFound],
      notStored: [...outcome.notStored, ...fetched.notStored],
      reports: [...outcome.reports, ...fetched.reports],
      saved: outcome.saved + fetched.saved,
      skipped: [...outcome.skipped, ...fetched.skipped],
      stopped: fetched.stopped,
      unreadable: [...outcome.unreadable, ...fetched.unreadable],
    };
    pending = fetched.pending;
    askedBackward += fetched.askedBackward;

    if (pending.length === 0 || fetched.stopped || !(await confirmKeepLooking(pending, askedBackward))) {
      return outcome;
    }
  }
}

/**
 * Trae de ARCA los que faltan: dice cuántos va a pedir (si no se sabe hasta cuál, primero pregunta el último), con
 * muchos pide confirmación, y muestra cuántos van. Devuelve con qué avisar lo que no salió, o `undefined` si el
 * resultado no cambió (no se quiso o no se podía guardar).
 */
export async function fetchMissing(context: PeriodContext, result: PeriodVouchers): Promise<AfterFetch | undefined> {
  const sourceOf = sourcesOf(context);
  const store = fetchStore(context);
  const [first] = result.faltantes;

  if (!first || !(await canStore(context, store, first))) {
    return undefined;
  }

  const { ranges, ...resolved } = await store.waiting(
    'Preguntando a ARCA cuál es el último...',
    () => resolveMissingRanges(result.faltantes, sourceOf, store.records),
    { pending: true, query: true },
  );

  if (ranges.length === 0) {
    if (resolved.failures.length === 0 && !resolved.stopped) {
      writeTerminalOutput(noticePanel('ARCA no tiene más comprobantes para traer.', 'muted'));
    }

    return afterFetch(context, emptyOutcome(resolved));
  }

  if (!(await confirmFetch(ranges))) {
    return undefined;
  }

  return afterFetch(context, await fetchRanges(context, result, store, ranges, sourceOf, emptyOutcome(resolved)));
}
