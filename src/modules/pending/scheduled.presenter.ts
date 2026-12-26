import { formatArcaDateAsArgentineDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { serializeError } from '../../lib/errors/serialize-error';
import { formatCuit } from '../../lib/identity/format-cuit';
import { formatArgentineAmount } from '../../lib/numbers/argentine-amount';
import { attentionPanel, listingPanel, noticePanel, sheetPanel } from '../../ui/components';
import {
  bold,
  type KeyValueRow,
  panelContentWidth,
  renderKeyValueRows,
  resolveKeyValueLabelWidth,
  uiSymbol,
  wrapPlainText,
} from '../../ui/primitives';
import { clientVoucherName } from '../clients/clients.presenter';
import { type CertificateExpiryNotice, renewalGuideUrl } from '../config/certificate-expiry';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';
import { type Issuer, issuerLabel } from '../config/issuers';
import { formatVoucherNumber } from '../vouchers/voucher-number';
import { fromCents } from '../vouchers/voucher-record.values';

import {
  cancelScheduledCommand,
  discardCommand,
  listCommand,
  retryCommand,
  RUN_SCHEDULED_COMMAND,
  shortId,
} from './pending-commands';
import { hasRejection, isAllIssued, resultsOf, type RetryReport, serializeRetry } from './pending-retry.presenter';
import type { RetryResult } from './pending-retry.types';
import type { StoredPending } from './pending-store';
import { isDoubtful } from './pending-transitions';
import { orNull, saleLine, shortLabel, statusText, totalLabel, voucherLabel } from './pendings.presenter';
import { fullItems, hasPricesOfTheDay, lastDayToRun } from './scheduled';

/* Cómo se ven los comprobantes programados y lo que pasó al emitirlos, en texto y en el `--json`. */

/** De quién es y en qué entorno sale: queda atado al programarlo. */
export interface ScheduledScope {
  readonly environment: ArcliEnvironment;
  readonly issuer: Issuer;
}

export interface ScheduledIn extends ScheduledScope {
  readonly pending: StoredPending;
}

const dayOf = ({ contexto }: Pick<StoredPending, 'contexto'>) => contexto?.programada?.para ?? '';
const scopeText = ({ environment, issuer }: ScheduledScope) =>
  `${issuerLabel(issuer)} ${uiSymbol('separator')} ${formatEnvironmentLabel(environment)}`;

/** El título del resultado de `correr`: el entorno lo suma `formatRetryAsText`. */
export const scheduledRunTitle = ({ issuer }: ScheduledScope): string =>
  `Comprobantes programados ${uiSymbol('separator')} ${issuerLabel(issuer)}`;

/** Mientras no haya una tarea del sistema: programar sin decirlo haría creer que sale solo. */
function notAutomaticText(pending: Pick<StoredPending, 'contexto'>): string {
  const day = dayOf(pending);
  const last = lastDayToRun(day);

  return `No sale solo: corré ${RUN_SCHEDULED_COMMAND} ese día${last === isoDateToArcaDate(day) ? '' : ` o, a más tardar, el ${formatArcaDateAsArgentineDate(last)}`}.`;
}

const PRICES_OF_THE_DAY_TEXT = 'El precio de los ítems guardados es el de ese día: el total puede cambiar.';

/** Lo que se muestra debajo de la vista previa, antes de preguntar. */
export const formatScheduleQuestionAsText = (pending: Pick<StoredPending, 'contexto'>): string =>
  attentionPanel('Programar', [
    `Sale con fecha ${formatArgentineDate(dayOf(pending))}, con los datos de arriba y sin volver a preguntarte.`,
    ...(hasPricesOfTheDay(pending) ? [PRICES_OF_THE_DAY_TEXT] : []),
    notAutomaticText(pending),
  ]);

export const formatScheduledAsSavedText = ({ environment, issuer, pending }: ScheduledIn): string =>
  noticePanel(
    `Quedó programado para el ${formatArgentineDate(dayOf(pending))} (${shortId(pending)}), con el CUIT ${formatCuit(issuer.cuit)} en ${formatEnvironmentLabel(environment)}. ${notAutomaticText(pending)} Para sacarlo: ${cancelScheduledCommand(shortId(pending))}.`,
    'success',
  );

/** El certificado que va a estar vencido ese día. */
export const certificateBeforeDayNotice = (notice: CertificateExpiryNotice, para: string): string =>
  `El certificado de ${notice.use === 'exportacion' ? 'exportación de ' : ''}${formatEnvironmentLabel(notice.environment)} vence el ${notice.expiresOn}, y hay un comprobante programado para el ${formatArgentineDate(para)}: si no lo renovás antes, no va a salir. Renovalo: ${renewalGuideUrl(notice)}`;

/** Cómo está: si todavía no salió, o qué pasó. */
function stateText(pending: StoredPending): string {
  switch (pending.estado) {
    case 'descartado':
      return 'Cancelado: no se emitió.';
    case 'emitido':
      return `Emitido${pending.cae ? `, con CAE ${pending.cae}` : ''}.`;
    case 'enviando':
      return 'Se está enviando a ARCA.';
    case 'programado':
      return hasPricesOfTheDay(pending) ? `Programado. ${PRICES_OF_THE_DAY_TEXT}` : 'Programado.';
    case 'a-revisar':
    case 'sin-confirmar':
    case 'sin-enviar':
      return statusText(pending);
  }
}

const saleWithoutDate = (pending: StoredPending) => saleLine({ ...pending, fecha: undefined });

/** Los de un CUIT y entorno. */
export function formatScheduledAsText(pendings: readonly StoredPending[], scope: ScheduledScope): string {
  const indent = '  ';
  const width = panelContentWidth('wide') - indent.length;
  const blocks = pendings.map((pending) => {
    const isPlain = pending.estado === 'programado' && !hasPricesOfTheDay(pending);
    const details = [saleWithoutDate(pending), ...(isPlain ? [] : [stateText(pending)])];

    return [
      `${bold(formatArgentineDate(dayOf(pending)))}  ${shortId(pending)}  ${clientVoucherName(pending.tipo)}, punto de venta ${pending.puntoVenta}`,
      ...details.flatMap((text) => wrapPlainText(text, width)).map((line) => `${indent}${line}`),
    ].join('\n');
  });

  return listingPanel(`Comprobantes programados ${uiSymbol('separator')} ${scopeText(scope)}`, blocks.join('\n\n'), {
    legend: [
      `No salen solos: los que tocan hoy los emitís con ${RUN_SCHEDULED_COMMAND}.`,
      `Para ver uno entero: \`arcli programadas ver <id>\`. Para sacarlo: ${cancelScheduledCommand()}.`,
      ...(pendings.some(({ estado }) => estado !== 'programado')
        ? [`Los que no salieron se resuelven en ${listCommand(scope.environment)}.`]
        : []),
    ],
  });
}

export const formatNothingScheduledAsText = (): string => noticePanel('No hay comprobantes programados.', 'muted');

/** Uno entero, con lo que se va a emitir. */
export function formatScheduledDetailAsText({ pending, ...scope }: ScheduledIn): string {
  const entrada = (pending.entrada ?? {}) as Readonly<Record<string, unknown>>;
  const text = (key: string) => (typeof entrada[key] === 'string' ? entrada[key] : undefined);
  const rows: readonly KeyValueRow[] = [
    ['Sale el', formatArgentineDate(dayOf(pending))],
    ['CUIT', issuerLabel(scope.issuer)],
    ['Entorno', formatEnvironmentLabel(scope.environment)],
    ['Punto de venta', pending.puntoVenta],
    ['Número', pending.numero && formatVoucherNumber(pending.puntoVenta, pending.numero)],
    ['Receptor', saleWithoutDate({ ...pending, totalCentavos: undefined })],
    ['Concepto', text('concepto')],
    ['Descripción', text('descripcion')],
    ...fullItems(pending.entrada ?? {}).map(({ cantidad, descripcion, precioUnitario }): KeyValueRow => [
      'Ítem',
      `${descripcion}, ${formatArgentineAmount(cantidad)} x ${formatArgentineAmount(precioUnitario)}`,
    ]),
    ['Período', [text('servicioDesde'), text('servicioHasta')].filter(Boolean).join(' al ')],
    ['Vencimiento', text('vencimientoPago')],
    ['Total', totalLabel(pending)],
    ['Estado', stateText(pending)],
    ['Id', pending.id],
  ];
  const labelWidth = resolveKeyValueLabelWidth('wide', rows);
  const valueWidth = panelContentWidth('wide') - labelWidth - 4;

  return sheetPanel(
    `Comprobante programado ${uiSymbol('separator')} ${clientVoucherName(pending.tipo)}`,
    renderKeyValueRows(
      rows.flatMap(([label, value]): KeyValueRow[] =>
        typeof value === 'string'
          ? wrapPlainText(value, valueWidth).map((line, index) => [index === 0 ? label : '', line])
          : [[label, value]],
      ),
      { labelWidth },
    ),
  );
}

/** Lo que se muestra arriba de "¿Lo cancelamos?". */
export const formatCancelQuestionAsText = ({ pending }: ScheduledIn): string =>
  attentionPanel('Cancelar un comprobante programado', [
    bold(shortLabel(pending)),
    saleLine({ ...pending, fecha: dayOf(pending) }),
    '',
    'No se va a emitir. Si después lo querés, hay que volver a cargarlo.',
  ]);

export const formatCancelledAsText = ({ pending }: ScheduledIn): string =>
  noticePanel(`Se canceló: ${voucherLabel(pending)}. No se va a emitir.`, 'success');

/** El `--json` de uno: todas las claves siempre, y lo que no hay, en `null`. */
export const serializeScheduled = ({ environment, issuer, pending }: ScheduledIn): Record<string, unknown> => ({
  id: pending.id,
  emisor: issuer.cuit,
  entorno: environment,
  programadaPara: dayOf(pending),
  estado: pending.estado,
  tipoArca: pending.tipo,
  puntoVenta: pending.puntoVenta,
  numero: orNull(pending.numero),
  cae: orNull(pending.cae),
  receptor: orNull(pending.receptor),
  total: pending.totalCentavos === undefined ? null : fromCents(pending.totalCentavos),
  moneda: orNull(pending.moneda),
  preciosDelDia: hasPricesOfTheDay(pending),
  creadoEl: pending.creadoEl,
  error: pending.error ? { codigo: orNull(pending.error.codigo), texto: pending.error.texto } : null,
});

/** Lo que pasó con los de un CUIT, entorno y servicio. */
export interface ScheduledRun extends ScheduledScope {
  /** No se pudo ni empezar: ninguno pasó a la cola, y siguen programados. Sin `count`, no se pudieron ni leer. */
  readonly failure?: { readonly count?: number; readonly error: unknown };
  /** Los de antes que siguen sin resolver (`leftBefore`). */
  readonly left?: readonly StoredPending[];
  readonly notices: readonly string[];
  readonly reports: readonly RetryReport[];
}

/** Los que siguen programados porque ese CUIT no se pudo usar, con el motivo. */
export function runFailureNotices({ failure, ...scope }: ScheduledRun): string[] {
  if (!failure) {
    return [];
  }

  const { count, error } = failure;
  const { error: message, sugerencia } = serializeError(error);
  const what =
    count === undefined
      ? 'No se pudieron leer los comprobantes programados'
      : `No se pudo emitir ${count === 1 ? 'un comprobante programado' : `${count} comprobantes programados`}`;
  const left = count === undefined ? '' : count === 1 ? ' Sigue programado.' : ' Siguen programados.';

  return [`${what} de ${scopeText(scope)}: ${message}${left}${sugerencia ? ` ${sugerencia}` : ''}`];
}

/** Qué se sabe de uno que pasó su día sin resolverse. */
function unresolvedText(pending: StoredPending): string {
  if (isDoubtful(pending)) {
    return 'puede ser una venta que ya está emitida';
  }

  return pending.estado === 'sin-confirmar' ? 'no se sabe si se emitió' : 'no se emitió';
}

/** Los de antes que siguen sin resolver: no salen solos, así que se dicen cada vez. */
export const leftBeforeNotices = ({ environment, left = [] }: ScheduledRun): string[] =>
  left.map(
    (pending) =>
      `${voucherLabel(pending)}: estaba programado para el ${formatArgentineDate(dayOf(pending))} y ${unresolvedText(pending)}. No se vuelve a mandar solo: resolvelo con ${retryCommand(environment, shortId(pending))}.`,
  );

/** El que está mandando otro ARCLI no quedó: lo termina él. */
const isLeft = (result: RetryResult) =>
  result.kind === 'sin-emitir' &&
  result.reason !== 'otro-arcli-lo-emite' &&
  result.pending.estado !== 'programado' &&
  result.pending.estado !== 'descartado';

/** Lo que no salió quedó en la cola: ahí se decide. */
export const leftInQueueNotices = (reports: readonly RetryReport[], environment: ArcliEnvironment): string[] =>
  resultsOf(reports).some(isLeft)
    ? [`Lo que no salió no se vuelve a mandar solo: quedó en ${listCommand(environment)}.`]
    : [];

/** Sin nada para hoy, cuándo toca el próximo. */
export const formatNothingDueAsText = (next: string | undefined): string =>
  noticePanel(
    `No hay comprobantes programados para emitir hoy.${next ? ` El próximo es del ${formatArgentineDate(next)}.` : ''}`,
    'muted',
  );

const serializeRun = ({ environment, failure, issuer, notices, reports }: ScheduledRun) => {
  const { avisos, emitidos, resultados, sinEmitir, yaEmitidos } = serializeRetry(reports, environment, notices);
  const owner = { emisor: issuer.cuit, entorno: environment };
  const { codigo, error, sugerencia } = failure ? serializeError(failure.error) : {};

  return {
    emitidos,
    yaEmitidos,
    sinEmitir,
    resultados: resultados.map((result) => ({ ...owner, ...result })),
    fallas: failure ? [{ ...owner, programadas: orNull(failure.count), codigo, error, sugerencia }] : [],
    avisos,
  };
};

/** El `--json` de todos juntos. `bind`: lo de cada uno, antes de juntarlos. */
export function serializeScheduledRuns(
  runs: readonly ScheduledRun[],
  bind: <T extends object>(run: ScheduledRun, part: T) => T,
): Record<string, unknown> {
  const parts = runs.map((run) => bind(run, serializeRun(run)));
  const sum = (key: 'emitidos' | 'sinEmitir' | 'yaEmitidos') => parts.reduce((total, part) => total + part[key], 0);

  return {
    emitidos: sum('emitidos'),
    yaEmitidos: sum('yaEmitidos'),
    sinEmitir: sum('sinEmitir'),
    resultados: parts.flatMap(({ resultados }) => resultados),
    fallas: parts.flatMap(({ fallas }) => fallas),
    avisos: parts.flatMap(({ avisos }) => avisos),
  };
}

/** Si salieron todos los que tocaban, y no queda ninguno de antes. */
export const isRunComplete = (runs: readonly ScheduledRun[]): boolean =>
  runs.every(({ failure, left = [], reports }) => !failure && left.length === 0 && isAllIssued(reports));

export const runHasRejection = (runs: readonly ScheduledRun[]): boolean =>
  runs.some(({ reports }) => hasRejection(reports));

export const scheduledNotEmittedError = (exitCode: number): AppError =>
  new AppError('Hay comprobantes programados que no salieron.', {
    code: 'PENDING_NOT_EMITTED',
    exitCode,
    suggestion:
      'El motivo de cada uno está en `resultados`; el de los que no se pudo empezar, en `fallas`; y los de otros días, en `avisos`.',
  });

/** Un id que no es de ninguno, o de más de uno. `notices`: las bases que no se pudieron leer, donde puede estar. */
export const unknownScheduledError = (
  typed: string,
  isAmbiguous: boolean,
  notices: readonly string[] = [],
): InputValidationError =>
  new InputValidationError(
    isAmbiguous
      ? `Hay más de un comprobante programado con un id que empieza con "${typed}": escribí más caracteres.`
      : `No hay un comprobante programado con el id "${typed}".`,
    undefined,
    [...notices, 'Mirá los que hay con `arcli programadas`.'].join(' '),
  );

/** Cancelar uno que ya no espera su día. */
export function notCancellableError({ environment, pending }: ScheduledIn): InputValidationError {
  const { cae, estado } = pending;
  const closed =
    estado === 'emitido'
      ? `ya está emitido${cae ? `, con CAE ${cae}` : ''}`
      : estado === 'descartado'
        ? 'ya estaba cancelado'
        : undefined;
  const isSending = estado === 'enviando';

  return new InputValidationError(
    `${voucherLabel(pending)}: ${closed ?? (isSending ? 'se está enviando a ARCA' : 'ya pasó su día y está en los pendientes')}. No se canceló nada.`,
    undefined,
    closed
      ? undefined
      : isSending
        ? 'En unos minutos mirá cómo quedó con `arcli programadas`.'
        : `Mirá cómo quedó con ${listCommand(environment)}.`,
  );
}

export const cancelConfirmationError = (): InputValidationError =>
  new InputValidationError(
    'Para cancelarlo sin preguntar hace falta `--confirmar`: no se canceló nada.',
    undefined,
    'Miralo antes con `arcli programadas ver <id>`.',
  );

/** Al emitir o programar una venta igual a una que espera su día, o que lo pasó sin resolverse: esa ya no se cancela. */
export function scheduledAlikeNotice(pending: StoredPending, environment: ArcliEnvironment): string {
  const id = shortId(pending);
  const day = formatArgentineDate(dayOf(pending));

  if (pending.estado === 'programado') {
    return `Hay una venta igual programada para el ${day} (${id}): si es la misma, cancelala con ${cancelScheduledCommand(id)}.`;
  }

  const mayBeIssued = pending.estado === 'sin-confirmar' || isDoubtful(pending);

  return `Hay una venta igual que estaba programada para el ${day} y ${unresolvedText(pending)} (${id}): ${
    mayBeIssued
      ? `revisala con ${retryCommand(environment, id)}`
      : `si es la misma, descartala con ${discardCommand(environment, id)}`
  }.`;
}
