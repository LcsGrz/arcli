import { formatArcaDateAsArgentineDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { serializeError } from '../../lib/errors/serialize-error';
import { formatCuit } from '../../lib/identity/format-cuit';
import { issuerLabel, type NamedIssuer, serializeRunIssuer } from '../../lib/identity/run-issuer';
import { formatArgentineAmount } from '../../lib/numbers/argentine-amount';
import { asSentence } from '../../lib/text/title-case';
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
import { TASK_FIRST_HOUR } from '../scheduled-task/task-hours';
import { formatVoucherNumber } from '../vouchers/voucher-number';
import { fromCents } from '../vouchers/voucher-record.values';

import {
  ACTIVATE_COMMAND,
  cancelScheduledCommand,
  discardCommand,
  editScheduledCommand,
  listCommand,
  retryCommand,
  RUN_SCHEDULED_COMMAND,
  shortId,
} from './pending-commands';
import { hasRejection, isAllIssued, resultsOf, type RetryReport, serializeRetry } from './pending-retry.presenter';
import type { RetryResult } from './pending-retry.types';
import type { ScheduledDates, ScheduledEmail, StoredPending } from './pending-store';
import { isDoubtful } from './pending-transitions';
import { joinParts, orNull, saleLine, shortLabel, statusText, totalLabel, voucherLabel } from './pendings.presenter';
import { fullItems, hasPricesOfTheDay, lastDayToRun } from './scheduled';
import { MONTHLY, upcomingDates } from './scheduled-series';
import { monthlyRateLines, seriesGoesOnText } from './scheduled-series.presenter';

/* Cómo se ven los comprobantes programados y lo que pasó al emitirlos, en texto y en el `--json`. */

/** De quién es y en qué entorno sale: queda atado al programarlo. */
export interface ScheduledScope {
  readonly environment: ArcliEnvironment;
  readonly issuer: NamedIssuer;
}

export interface ScheduledIn extends ScheduledScope {
  readonly pending: StoredPending;
}

const dayOf = ({ contexto }: Pick<StoredPending, 'contexto'>) => contexto?.programada?.para ?? '';
const scopeText = ({ environment, issuer }: ScheduledScope) =>
  `${issuerLabel(issuer)} ${uiSymbol('separator')} ${formatEnvironmentLabel(environment)}`;

/** El título del resultado de `correr`: el entorno y, con varios, el CUIT los suma `formatRetryAsText`. */
export const SCHEDULED_RUN_TITLE = 'Comprobantes programados';

/** Si sale solo, por la tarea del sistema, o no: programar sin decirlo haría creer que sale. */
function aloneText(pending: Pick<StoredPending, 'contexto'>, runsAlone: boolean): string {
  if (runsAlone) {
    return `Sale solo ese día, desde las ${TASK_FIRST_HOUR}, con la computadora prendida y tu sesión abierta.`;
  }

  const day = dayOf(pending);
  const last = lastDayToRun(day);

  return `No sale solo: corré ${RUN_SCHEDULED_COMMAND} ese día${last === isoDateToArcaDate(day) ? '' : ` o, a más tardar, el ${formatArcaDateAsArgentineDate(last)}`}. Para que salga solo: ${ACTIVATE_COMMAND}.`;
}

const emailOf = ({ contexto }: Pick<StoredPending, 'contexto'>) => contexto?.programada?.email;
const serieOf = ({ contexto }: Pick<StoredPending, 'contexto'>) => contexto?.programada?.serie;
/** Las fechas de los que siguen, si se repite. */
const upcomingOf = ({ contexto }: Pick<StoredPending, 'contexto'>): readonly ScheduledDates[] =>
  contexto?.programada ? upcomingDates(contexto.programada) : [];

const REPEATS_TEXT = 'Se repite todos los meses';
const NO_MORE_TEXT = 'no sale ninguno más';

/** `28/02/2027, período 01/02/2027 al 28/02/2027, vence el 10/03/2027`. */
function datesText(
  { fecha, servicioDesde, servicioHasta, vencimientoPago }: ScheduledDates,
  servicio: StoredPending['servicio'],
): string {
  return [
    formatArgentineDate(fecha),
    ...(servicioDesde && servicioHasta
      ? [`período ${formatArgentineDate(servicioDesde)} al ${formatArgentineDate(servicioHasta)}`]
      : []),
    ...(vencimientoPago
      ? [`${servicio === 'wsfex' ? 'se paga' : 'vence'} el ${formatArgentineDate(vencimientoPago)}`]
      : []),
  ].join(', ');
}

/** Qué se aprueba con uno que se repite. */
const everyMonthText = (pending: Pick<StoredPending, 'contexto' | 'moneda'>): string =>
  `todos los meses, igual salvo las fechas${monthlyRateLines(pending).length > 0 ? ' y la cotización' : ''}, hasta que lo canceles`;

/** Antes de confirmar: qué días sale y con qué fechas, para que se apruebe eso. */
const repetitionLines = (pending: Pick<StoredPending, 'contexto' | 'moneda' | 'servicio'>): string[] =>
  serieOf(pending)
    ? [
        `Se repite ${everyMonthText(pending)}. Los que siguen:`,
        ...upcomingOf(pending).map((dates) => `${uiSymbol('bullet')} ${datesText(dates, pending.servicio)}`),
      ]
    : [];

/** Del 28 en adelante, algún mes sale el último día: ese no tiene los 3 días para atrasarse. */
const FIRST_DAY_WITHOUT_MARGIN = 28;

/** Si un día sin margen se pierde, no se emite: se dice antes de confirmar. */
function noMarginLines(pending: Pick<StoredPending, 'contexto'>): string[] {
  const day = dayOf(pending);

  if (serieOf(pending)) {
    return Number(day.slice(8)) >= FIRST_DAY_WITHOUT_MARGIN
      ? [
          'El mes que salga el último día del mes no tiene margen: con la computadora apagada ese día, no se emite y queda en los pendientes.',
        ]
      : [];
  }

  return lastDayToRun(day) === isoDateToArcaDate(day)
    ? [
        'Es el último día del mes y no tiene margen: con la computadora apagada ese día, no se emite y queda en los pendientes.',
      ]
    : [];
}

/** En la lista y al verlo: cuándo es el que sigue a este. */
function nextText(pending: StoredPending): string | undefined {
  const [next] = upcomingOf(pending);

  return next && `${REPEATS_TEXT}: el que sigue, el ${formatArgentineDate(next.fecha)}.`;
}

const PRICES_OF_THE_DAY_TEXT = 'El precio de los ítems guardados es el de ese día: el total puede cambiar.';

/** Antes de confirmar: a quién le llega sin que nadie lo mire. */
const emailLines = (pending: Pick<StoredPending, 'contexto'>, hidesAddresses = false): string[] => {
  const email = emailOf(pending);

  return email
    ? [
        `${serieOf(pending) ? 'Cada uno' : 'Cuando salga'} se manda por email${hidesAddresses ? '' : ` a ${email.para.join(', ')}`}, con su PDF.`,
      ]
    : [];
};

/** El aviso de `--programar --json`, que nunca crea la tarea. */
export const notAloneNotice = ({ pending }: ScheduledIn): string => aloneText(pending, false);

/** Lo que se muestra debajo de la vista previa, antes de preguntar. Sin `runsAlone`, se pregunta después. */
export const formatScheduleQuestionAsText = (
  pending: Pick<StoredPending, 'contexto' | 'moneda' | 'servicio'>,
  runsAlone?: boolean,
): string => attentionPanel('Programar', approvalLines(pending, runsAlone));

/** Lo que se aprueba con la vista previa. */
function approvalLines(
  pending: Pick<StoredPending, 'contexto' | 'moneda' | 'servicio'>,
  runsAlone: boolean | undefined,
  inBox?: boolean,
): string[] {
  return [
    `Sale con fecha ${formatArgentineDate(dayOf(pending))}, con los datos de arriba y sin volver a preguntarte.`,
    // En un cuadro las fechas ya están entre los datos.
    ...(inBox ? [] : repetitionLines(pending)),
    ...monthlyRateLines(pending),
    ...noMarginLines(pending),
    ...(hasPricesOfTheDay(pending) ? [PRICES_OF_THE_DAY_TEXT] : []),
    ...emailLines(pending, inBox),
    ...(runsAlone === undefined ? [] : [aloneText(pending, runsAlone)]),
  ];
}

/** Lo que se aprueba al cambiar uno. `inBox`: en el cuadro de `arcli mcp`, sin las direcciones de email. */
export const editApprovalLines = (
  pending: Pick<StoredPending, 'contexto' | 'moneda' | 'servicio'>,
  runsAlone: boolean,
  { inBox }: { readonly inBox?: boolean } = {},
): string[] => [
  ...(serieOf(pending) ? ['El cambio vale para este y para los que siguen. Los que ya salieron no cambian.'] : []),
  ...approvalLines(pending, runsAlone, inBox),
];

/** Lo que se muestra antes de cambiar uno: qué cambia y lo que se aprueba. `changes`: `scheduledChangeLines`. */
export const formatEditQuestionAsText = (
  pending: Pick<StoredPending, 'contexto' | 'moneda' | 'servicio'>,
  changes: readonly string[],
  runsAlone: boolean,
): string =>
  attentionPanel('Cambiar un comprobante programado', [
    'Qué cambia:',
    ...changes.map((line) => `${uiSymbol('bullet')} ${line}`),
    '',
    ...editApprovalLines(pending, runsAlone),
  ]);

export const formatEditedAsText = ({ pending }: ScheduledIn): string =>
  noticePanel(
    `Se cambió (${shortId(pending)}): sale el ${formatArgentineDate(dayOf(pending))} con los datos de arriba${serieOf(pending) ? ', y los que siguen también' : ''}.`,
    'success',
  );

export const formatNothingEditedAsText = ({ pending }: ScheduledIn): string =>
  noticePanel(
    `No se cambió nada: el comprobante queda igual. Sigue programado para el ${formatArgentineDate(dayOf(pending))} (${shortId(pending)}).`,
    'muted',
  );

export interface ScheduleQuestionJson {
  /** Si se repite en otra moneda, qué total se aprueba y con qué cotización va cada mes. */
  readonly cadaMes: string | null;
  /** Las que se van a guardar, también si salen de la configuración o del cliente guardado. */
  readonly condicionVenta: string | null;
  readonly descripcion: string | null;
  /** Cuándo sale, `dd/mm/aaaa`. */
  readonly dia: string;
  readonly notas: readonly string[];
  /** Tiene ítems guardados: van con el precio del día en que sale, y el total puede cambiar. */
  readonly preciosDelDia: boolean;
  readonly salenSolas: boolean;
  /** Qué se aprueba, si se repite. */
  readonly seRepite: string | null;
  /** Las fechas de los que siguen, si se repite. */
  readonly siguen: readonly string[];
}

/** Lo mismo en datos, para el cuadro de `arcli mcp`: el día, las fechas de los que siguen y lo que hay que saber antes del sí. */
export const serializeScheduleQuestion = (
  pending: Pick<StoredPending, 'contexto' | 'moneda' | 'servicio'>,
  runsAlone: boolean,
): ScheduleQuestionJson => ({
  cadaMes: orNull(monthlyRateLines(pending)[0]),
  condicionVenta: orNull(pending.contexto?.condicionVenta),
  descripcion: orNull(pending.contexto?.descripcion),
  dia: formatArgentineDate(dayOf(pending)),
  seRepite: serieOf(pending) ? everyMonthText(pending) : null,
  siguen: upcomingOf(pending).map((dates) => datesText(dates, pending.servicio)),
  notas: [
    ...noMarginLines(pending),
    ...(hasPricesOfTheDay(pending) ? [PRICES_OF_THE_DAY_TEXT] : []),
    aloneText(pending, runsAlone),
  ],
  preciosDelDia: hasPricesOfTheDay(pending),
  salenSolas: runsAlone,
});

/** Sin `runsAlone`, si sale solo se pregunta después. */
export const formatScheduledAsSavedText = (
  { environment, issuer, pending }: ScheduledIn,
  runsAlone?: boolean,
): string =>
  noticePanel(
    `Quedó programado para el ${formatArgentineDate(dayOf(pending))} (${shortId(pending)}), con ${issuerLabel(issuer)} en ${formatEnvironmentLabel(environment)}. ${[
      ...(serieOf(pending) ? [`${REPEATS_TEXT}.`] : []),
      ...(runsAlone === undefined ? [] : [aloneText(pending, runsAlone)]),
      `Para ${serieOf(pending) ? 'que no se repita más' : 'sacarlo'}: ${cancelScheduledCommand(shortId(pending))}.`,
    ].join(' ')}`,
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
      return [
        'Programado.',
        nextText(pending),
        ...monthlyRateLines(pending),
        hasPricesOfTheDay(pending) ? PRICES_OF_THE_DAY_TEXT : undefined,
      ]
        .filter(Boolean)
        .join(' ');
    case 'a-revisar':
    case 'sin-confirmar':
    case 'sin-enviar':
      return statusText(pending);
  }
}

const saleWithoutDate = (pending: StoredPending) => saleLine({ ...pending, fecha: undefined });

/** Los de un CUIT y entorno. `alone`: si salen solos. */
export function formatScheduledAsText(
  pendings: readonly StoredPending[],
  scope: ScheduledScope,
  alone: string,
  /** El pie donde no son los comandos (el asistente): reemplaza a `alone` y a cómo verlos y sacarlos. */
  footer: readonly string[] = [
    alone,
    `Para ver uno entero: \`arcli programadas ver <id>\`. Para cambiarlo: ${editScheduledCommand()}. Para sacarlo: ${cancelScheduledCommand()}.`,
  ],
): string {
  const indent = '  ';
  const width = panelContentWidth('wide') - indent.length;
  const blocks = pendings.map((pending) => {
    const isPlain = pending.estado === 'programado' && !hasPricesOfTheDay(pending) && !serieOf(pending);
    const details = [saleWithoutDate(pending), ...(isPlain ? [] : [stateText(pending)])];

    return [
      `${bold(formatArgentineDate(dayOf(pending)))}  ${shortId(pending)}  ${clientVoucherName(pending.tipo)}, punto de venta ${pending.puntoVenta}`,
      ...details.flatMap((text) => wrapPlainText(text, width)).map((line) => `${indent}${line}`),
    ].join('\n');
  });

  return listingPanel(`Comprobantes programados ${uiSymbol('separator')} ${scopeText(scope)}`, blocks.join('\n\n'), {
    legend: [
      ...footer,
      ...(pendings.some(({ estado }) => estado !== 'programado')
        ? [`Los que no salieron se resuelven en ${listCommand(scope.environment)}.`]
        : []),
    ],
  });
}

export const formatNothingScheduledAsText = (alone: string, howTo?: string): string =>
  noticePanel(['No hay comprobantes programados.', howTo, alone].filter(Boolean).join(' '), 'muted');

/** La fila de uno en la lista del asistente. `scope`: cuando hay de más de un CUIT o entorno. */
export const scheduledOptionName = (pending: StoredPending, scope?: ScheduledScope): string =>
  joinParts([
    formatArgentineDate(dayOf(pending)),
    clientVoucherName(pending.tipo),
    totalLabel(pending),
    scope && (scope.issuer.alias ?? formatCuit(scope.issuer.cuit)),
    scope && formatEnvironmentLabel(scope.environment),
  ]);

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
    [pending.estado === 'programado' ? 'Email para' : 'Email pedido para', emailOf(pending)?.para.join(', ')],
    ['Asunto', emailOf(pending)?.asunto],
    ['Estado', stateText(pending)],
    ['Id', pending.id],
  ];
  const content = panelContentWidth('wide');
  // En una terminal angosta la columna de la ficha no puede dejar sin lugar a los valores.
  const labelWidth = Math.min(
    resolveKeyValueLabelWidth('wide', rows),
    Math.max(Math.floor(content * 0.4), ...rows.map(([label]) => label.length)),
  );
  const valueWidth = content - labelWidth - 4;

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

/** Qué pasa si se cancela uno. */
export const cancelNotes = (repeats: boolean): readonly string[] => [
  ...(repeats ? [`${REPEATS_TEXT}: si lo cancelás, ${NO_MORE_TEXT}. Los que ya salieron no cambian.`] : []),
  'No se va a emitir. Si después lo querés, hay que volver a cargarlo.',
];

/** Lo que se muestra arriba de "¿Lo cancelamos?". */
export const formatCancelQuestionAsText = ({ pending }: ScheduledIn): string =>
  attentionPanel('Cancelar un comprobante programado', [
    bold(shortLabel(pending)),
    saleLine({ ...pending, fecha: dayOf(pending) }),
    '',
    ...cancelNotes(serieOf(pending) !== undefined),
  ]);

export const formatCancelledAsText = ({ pending }: ScheduledIn): string =>
  noticePanel(
    `Se canceló: ${voucherLabel(pending)}. No se va a emitir${serieOf(pending) ? `, y ${NO_MORE_TEXT}` : ''}.`,
    'success',
  );

export interface ScheduledJson {
  readonly cae: string | null;
  readonly creadoEl: string;
  /** A quién se manda cuando sale; no dice si se mandó. */
  readonly email: { readonly asunto: string | null; readonly para: readonly string[] } | null;
  readonly emisor: ReturnType<typeof serializeRunIssuer>;
  readonly entorno: ArcliEnvironment;
  readonly error: { readonly codigo: number | string | null; readonly texto: string } | null;
  readonly estado: StoredPending['estado'];
  readonly id: string;
  readonly moneda: string | null;
  readonly numero: number | null;
  readonly preciosDelDia: boolean;
  /** `aaaa-mm-dd`. */
  readonly programadaPara: string;
  readonly proximas: ReadonlyArray<{ readonly [Name in keyof Required<ScheduledDates>]: string | null }>;
  readonly puntoVenta: number;
  readonly receptor: string | null;
  readonly repetir: typeof MONTHLY | null;
  readonly serie: string | null;
  readonly tipoArca: number;
  readonly total: number | null;
}

const serializeEmail = (email: ScheduledEmail | undefined): ScheduledJson['email'] =>
  email ? { asunto: orNull(email.asunto), para: email.para } : null;

/** El `--json` de uno: todas las claves siempre, y lo que no hay, en `null`. */
export const serializeScheduled = ({ environment, issuer, pending }: ScheduledIn): ScheduledJson => ({
  id: pending.id,
  emisor: serializeRunIssuer(issuer),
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
  repetir: serieOf(pending) ? MONTHLY : null,
  serie: orNull(serieOf(pending)?.id),
  proximas: (pending.estado === 'programado' ? upcomingOf(pending) : []).map((dates) => ({
    fecha: dates.fecha,
    servicioDesde: orNull(dates.servicioDesde),
    servicioHasta: orNull(dates.servicioHasta),
    vencimientoPago: orNull(dates.vencimientoPago),
  })),
  email: serializeEmail(emailOf(pending)),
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

export const UNREAD_SCHEDULED = 'No se pudieron leer los comprobantes programados';

/** Los que siguen programados porque ese CUIT no se pudo usar, con el motivo. */
export function runFailureNotices({ failure, ...scope }: ScheduledRun): string[] {
  if (!failure) {
    return [];
  }

  const { count, error } = failure;
  const { error: message, sugerencia } = serializeError(error);
  const what =
    count === undefined
      ? UNREAD_SCHEDULED
      : `No se pudo emitir ${count === 1 ? 'un comprobante programado' : `${count} comprobantes programados`}`;
  const left = count === undefined ? '' : count === 1 ? ' Sigue programado.' : ' Siguen programados.';

  return [`${what} de ${scopeText(scope)}: ${asSentence(message)}${left}${sugerencia ? ` ${sugerencia}` : ''}`];
}

/** Qué se sabe de uno que pasó su día sin resolverse. */
export function unresolvedText(pending: StoredPending): string {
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
export const isLeft = (result: RetryResult): boolean =>
  result.kind === 'sin-emitir' &&
  result.reason !== 'otro-arcli-lo-emite' &&
  result.pending.estado !== 'programado' &&
  result.pending.estado !== 'descartado';

/** Lo que no salió quedó en la cola: ahí se decide. */
export function leftInQueueNotices(reports: readonly RetryReport[], environment: ArcliEnvironment): string[] {
  const left = resultsOf(reports).filter(isLeft);

  return [
    ...(left.length > 0 ? [`Lo que no salió no se vuelve a mandar solo: quedó en ${listCommand(environment)}.`] : []),
    ...(left.some(({ pending }) => emailOf(pending))
      ? ['Cuando lo resuelvas, el email no sale solo: mandalo con `arcli email enviar`.']
      : []),
  ];
}

/** Sin nada para hoy, cuándo toca el próximo. */
export const formatNothingDueAsText = (next: string | undefined): string =>
  noticePanel(
    `No hay comprobantes programados para emitir hoy.${next ? ` El próximo es del ${formatArgentineDate(next)}.` : ''}`,
    'muted',
  );

const serializeRun = ({ environment, failure, issuer, notices, reports }: ScheduledRun) => {
  const { avisos, emitidos, resultados, sinEmitir, yaEmitidos } = serializeRetry(reports, environment, notices);
  const owner = { emisor: serializeRunIssuer(issuer), entorno: environment };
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

/** Arma algo de una vuelta con los comandos de sus textos para su CUIT. */
export type BindRun = <T extends object>(run: ScheduledRun, part: () => T) => T;

/** El `--json` de todos juntos. `bind`: lo de cada uno, antes de juntarlos. */
export function serializeScheduledRuns(runs: readonly ScheduledRun[], bind: BindRun): Record<string, unknown> {
  const parts = runs.map((run) => bind(run, () => serializeRun(run)));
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

/**
 * Cancelar o cambiar uno que ya no espera su día, o que otro ARCLI cambió mientras se miraba. `following`: el que sigue
 * programado, si se repite. `nothingDone`: qué no se hizo.
 */
export function notScheduledError(
  { environment, pending }: ScheduledIn,
  following: StoredPending | undefined,
  nothingDone: string,
): InputValidationError {
  const { cae, estado } = pending;

  if (estado === 'programado') {
    return new InputValidationError(
      `${voucherLabel(pending)}: cambió mientras lo mirabas. ${nothingDone}`,
      undefined,
      `Mirá cómo quedó con \`arcli programadas ver ${shortId(pending)}\`.`,
    );
  }

  const closed =
    estado === 'emitido'
      ? `ya está emitido${cae ? `, con CAE ${cae}` : ''}`
      : estado === 'descartado'
        ? 'ya estaba cancelado'
        : undefined;
  const isSending = estado === 'enviando';

  return new InputValidationError(
    `${voucherLabel(pending)}: ${closed ?? (isSending ? 'se está enviando a ARCA' : 'ya pasó su día y está en los pendientes')}. ${nothingDone}`,
    undefined,
    [
      closed
        ? undefined
        : isSending
          ? 'En unos minutos mirá cómo quedó con `arcli programadas`.'
          : `Mirá cómo quedó con ${listCommand(environment)}.`,
      ...seriesGoesOnText(following),
    ]
      .filter(Boolean)
      .join(' ') || undefined,
  );
}

export const cancelConfirmationError = (): InputValidationError =>
  new InputValidationError(
    'Para cancelarlo sin preguntar hace falta `--confirmar`: no se canceló nada.',
    undefined,
    'Miralo antes con `arcli programadas ver <id>`.',
  );

/** Cómo empieza `scheduledAlikeNotice`. */
const ALIKE_START = 'Hay una venta igual ';

/** Si `aviso` es de `scheduledAlikeNotice`, la igual que hay y para cuándo: `una venta igual programada para el 05/01/2027`. */
export function scheduledAlikeIn(aviso: string): string | undefined {
  const end = aviso.indexOf(' (');

  return aviso.startsWith(ALIKE_START) && end > 0 ? aviso.slice('Hay '.length, end) : undefined;
}

/** Al emitir o programar una venta igual a una que espera su día, o que lo pasó sin resolverse: esa ya no se cancela. */
export function scheduledAlikeNotice(pending: StoredPending, environment: ArcliEnvironment): string {
  const id = shortId(pending);
  const day = formatArgentineDate(dayOf(pending));

  if (pending.estado === 'programado') {
    return `${ALIKE_START}programada para el ${day} (${id}): si es la misma, cancelala con ${cancelScheduledCommand(id)}${serieOf(pending) ? `; como se repite todos los meses, no sale ninguna más` : ''}.`;
  }

  const mayBeIssued = pending.estado === 'sin-confirmar' || isDoubtful(pending);

  return `${ALIKE_START}que estaba programada para el ${day} y ${unresolvedText(pending)} (${id}): ${
    mayBeIssued
      ? `revisala con ${retryCommand(environment, id)}`
      : `si es la misma, descartala con ${discardCommand(environment, id)}`
  }.`;
}
