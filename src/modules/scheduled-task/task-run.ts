import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineDateTime } from '../../lib/dates/argentine-date-time';
import type { ErrorCode } from '../../lib/errors/error-codes';
import { serializeError } from '../../lib/errors/serialize-error';
import { formatCuit } from '../../lib/identity/format-cuit';
import { fieldsOf } from '../../lib/objects/fields-of';
import { asSentence } from '../../lib/text/title-case';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { EmailOutcome } from '../email/email.types';
import { emailFailureText } from '../email/email-outcome.presenter';
import { describeLocalSave, urgentLocalSaveNotices } from '../local-data/local-save.presenter';
import { resultsOf, retryLocalSaves, retryMessage, retryVoucherNotices } from '../pending/pending-retry.presenter';
import type { RetryResult } from '../pending/pending-retry.types';
import type { StoredPending } from '../pending/pending-store';
import { documentText, scheduledEmailCommandText, shortLabel, totalLabel } from '../pending/pendings.presenter';
import {
  type BindRun,
  isLeft,
  runFailureNotices,
  type ScheduledRun,
  type ScheduledScope,
  UNREAD_SCHEDULED,
  unresolvedText,
} from '../pending/scheduled.presenter';
import { seriesGoesOnText } from '../pending/scheduled-series.presenter';

/*
 * Lo que se dice de una vuelta de la tarea: la notificación y el registro. Ninguno lleva al receptor: la notificación se
 * ve con la pantalla bloqueada.
 */

/** Lo que la tarea recuerda de una vuelta a la otra. */
export interface TaskMemory {
  /** De qué ya se avisó en `dia`: lo que sigue sin resolver se recuerda una vez por día, no cada hora. */
  readonly avisado: readonly string[];
  /** `yyyymmdd`. */
  readonly dia: string;
  /** Por qué la última no pudo emitir los que tocaban; vacío si salió bien. Sin el receptor. */
  readonly fallas: readonly string[];
  /** Cuándo corrió por última vez, en ISO. */
  readonly ultimaVez: string;
}

interface TaskRunReport {
  /** Lo que pasó, para el registro. Sin nada que contar, ninguna. */
  readonly log: readonly string[];
  readonly memory: TaskMemory;
  readonly notification?: string;
}

/** Los que se nombran en una notificación: el resto se cuenta. */
const MAX_NAMED = 3;
const LOOK = 'Miralo con arcli programadas.';
const NOT_EMITTED = 'No se pudieron emitir los comprobantes programados';
/** Lo que se arregla solo, y vale la pena decir que se vuelve a probar. */
const FIXES_ITSELF: ReadonlySet<ErrorCode> = new Set(['ARCA_UNAVAILABLE', 'TRANSIENT_ERROR']);

const inTesting = (environment: ArcliEnvironment) => (environment === 'testing' ? ' (testing)' : '');
const count = (total: number, one: string, many: string) => (total === 1 ? `1 ${one}` : `${total} ${many}`);

interface RunContext {
  readonly bind: BindRun;
  /** Con más de un CUIT configurado se dice de cuál es cada uno. */
  readonly hasManyIssuers: boolean;
  readonly memory: TaskMemory | undefined;
  readonly now: Date;
}

const isIssued = ({ kind }: RetryResult) => kind === 'emitido' || kind === 'ya-emitido';
/** No se mandó y sigue programado: se vuelve a probar en la próxima vuelta. */
const willRetry = ({ kind, pending }: RetryResult) => kind === 'sin-emitir' && pending.estado === 'programado';

function named(texts: readonly string[]): string[] {
  const rest = texts.length - MAX_NAMED;

  return rest > 0 ? [...texts.slice(0, MAX_NAMED), `Y ${rest} más.`] : [...texts];
}

/** El texto sin el receptor: los avisos de ARCA y del padrón pueden traer su documento o su nombre. */
function withoutReceiver(text: string, { contexto, receptor, solicitud }: StoredPending): string {
  const { Cliente, DocNro } = fieldsOf(solicitud);
  const said = [contexto?.receptorNombre, receptor, receptor && documentText(receptor), Cliente, DocNro]
    .map((value) => (typeof value === 'number' ? String(value) : value))
    // `DocNro` 0 es consumidor final.
    .filter((value): value is string => typeof value === 'string' && value.length > 1);

  // El servidor de email puede devolver la dirección con otras mayúsculas.
  const withoutEmails = (contexto?.programada?.email?.para ?? []).reduce(
    (shown, email) =>
      shown.replaceAll(new RegExp(email.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'el receptor'),
    text,
  );

  return said.reduce((shown, value) => shown.replaceAll(value, 'el receptor'), withoutEmails);
}

/** Para la notificación: corto, sin a quién ni el motivo, que están en el registro. */
const shortEmailText = (sent: EmailOutcome['sent']): string =>
  sent === null
    ? 'el email puede haber salido: antes de mandarlo de nuevo con arcli email enviar, fijate si llegó.'
    : `el email no ${sent ? 'les llegó a todos' : 'salió'}. Mandalo con arcli email enviar.`;

/** El email de uno emitido que no salió, o no se sabe. */
function emailNotices(result: RetryResult, environment: ArcliEnvironment) {
  const email = result.kind === 'sin-emitir' ? undefined : result.voucher?.result.email;
  const failure = email && emailFailureText(email);

  if (!failure) {
    return { long: [], short: [] };
  }

  const label = shortLabel(result.pending);

  return {
    long: [`${label}. ${failure} Si no le llegó, ${scheduledEmailCommandText(result.pending, environment)}`],
    short: [`${label}: ${shortEmailText(email.sent)}`],
  };
}

/** Lo que hay que mirar de un comprobante que ya está emitido: los mismos textos que se ven en la terminal. */
function issuedNotices(result: RetryResult, environment: ArcliEnvironment) {
  const [save] = retryLocalSaves([result], environment);
  const label = shortLabel(result.pending);
  const email = emailNotices(result, environment);
  const shown = (texts: readonly string[]) =>
    texts.map((text) => withoutReceiver(text, result.pending).replaceAll(/\s*\n\s*/g, ' '));

  return {
    all: shown([
      ...retryVoucherNotices([{ kind: 'reintentado', result }]),
      ...(save ? describeLocalSave(save) : []).map((text) => `${label}. ${text}`),
      ...email.long,
    ]),
    email: email.short,
    urgent: shown((save ? urgentLocalSaveNotices(save) : []).map((text) => `${label}. ${text}`)),
  };
}

/** Por qué no se pudo emitir ninguno de esa vuelta, y qué hacer. */
const failureTexts = (run: ScheduledRun): string[] => [
  ...runFailureNotices(run),
  ...resultsOf(run.reports)
    .filter(willRetry)
    .map((result) => withoutReceiver(retryMessage({ kind: 'reintentado', result }, run.environment), result.pending)),
];

/** `runs`: lo que pasó con cada CUIT y entorno, como lo muestra `programadas correr`. */
export function reportTaskRun(
  runs: readonly ScheduledRun[],
  { bind, hasManyIssuers, memory, now }: RunContext,
): TaskRunReport {
  function voucherText(pending: StoredPending, { environment, issuer }: ScheduledScope): string {
    const total = totalLabel(pending);
    const from = hasManyIssuers ? ` con ${issuer.alias ?? issuer.name ?? formatCuit(issuer.cuit)}` : '';

    return `${shortLabel(pending)}${total ? ` por ${total}` : ''}${from}${inTesting(environment)}`;
  }

  const results = runs.flatMap(({ environment, issuer, reports }) =>
    reports.flatMap((report) =>
      report.kind === 'reintentado'
        ? [{ following: report.following, result: report.result, scope: { environment, issuer } }]
        : [],
    ),
  );
  const issued = results
    .filter(({ result }) => isIssued(result))
    .map(({ result, scope }) => `Se emitió ${voucherText(result.pending, scope)}.`);
  const notices = runs.map((run) =>
    bind(run, () => {
      const ofVouchers = resultsOf(run.reports).map((result) => issuedNotices(result, run.environment));

      return {
        all: [...run.notices, ...ofVouchers.flatMap(({ all }) => all)],
        email: ofVouchers.flatMap(({ email }) => email),
        fallas: failureTexts(run),
        urgent: ofVouchers.flatMap(({ urgent }) => urgent),
      };
    }),
  );
  const fallas = notices.flatMap((ofRun) => ofRun.fallas);
  const notIssued = results.filter(({ result }) => isLeft(result));
  const failures = runs.flatMap(({ environment, failure, issuer }) =>
    failure ? [{ ...failure, code: serializeError(failure.error).codigo, scope: `${issuer.cuit}/${environment}` }] : [],
  );
  const waiting = results.filter(({ result }) => willRetry(result));
  const left = runs.flatMap(({ left: earlier = [] }) => earlier);

  const today = formatDateAsArcaDate(now);
  const alreadySaid = memory?.dia === today ? memory.avisado : [];
  const failedKeys = [
    // Con el motivo: si cambia (volvió la conexión y falta el certificado), se avisa de nuevo.
    ...failures.map(({ code, scope }) => `${scope}/${code}`),
    ...waiting.map(({ result }) => result.pending.id),
  ];
  const leftKeys = left.map(({ id }) => id);
  const isNew = (keys: readonly string[]) => keys.some((key) => !alreadySaid.includes(key));
  const saysFailed = isNew(failedKeys);
  const saysLeft = isNew(leftKeys);
  const notIssuedTexts = notIssued.map(
    ({ result, scope }) => `${voucherText(result.pending, scope)}: ${unresolvedText(result.pending)}.`,
  );
  const countOf = (isRetried: boolean) =>
    failures
      .filter(({ code }) => FIXES_ITSELF.has(code) === isRetried)
      .reduce((total, failure) => total + (failure.count ?? 0), isRetried ? waiting.length : 0);
  const stuck = countOf(false);
  const retried = countOf(true);
  // Lo que no salió va primero: es lo que hay que mirar.
  const wrong = [
    ...named(notices.flatMap(({ urgent }) => urgent)).map((text) => text.replaceAll('`', '')),
    ...named(notIssuedTexts),
    ...(saysFailed
      ? [
          // Sin `count` no se sabe si hay alguno.
          ...(failures.some((failure) => failure.count === undefined) ? [`${UNREAD_SCHEDULED}.`] : []),
          ...(stuck > 0 ? [`${count(stuck, 'programado no pudo salir', 'programados no pudieron salir')}.`] : []),
          ...(retried > 0
            ? [
                `${count(retried, 'programado todavía no salió', 'programados todavía no salieron')}: se prueba cada hora.`,
              ]
            : []),
        ]
      : []),
    ...(saysLeft ? [`${count(left.length, 'programado', 'programados')} sin resolver.`] : []),
  ];
  // Después de `LOOK`: lo emitido no está en esa lista.
  const lines = [
    ...wrong,
    ...(wrong.length > 0 ? [LOOK] : []),
    ...named(notices.flatMap(({ email }) => email)),
    ...named(issued),
  ];
  const when = formatArgentineDateTime(now);

  return {
    log: [
      ...issued,
      ...notices.flatMap(({ all }) => all),
      ...notIssued.map(({ following, result }, index) =>
        result.kind === 'sin-emitir'
          ? [`${notIssuedTexts[index]} Motivo: ${result.reason}.`, ...seriesGoesOnText(following)].join(' ')
          : '',
      ),
      ...(saysFailed ? fallas : []),
      ...(saysLeft ? left.map((pending) => `${shortLabel(pending)}: sin resolver.`) : []),
    ].map((line) => `${when} ${line}`),
    memory: {
      avisado: [
        ...new Set([...alreadySaid, ...failedKeys, ...leftKeys, ...notIssued.map(({ result }) => result.pending.id)]),
      ],
      dia: today,
      fallas,
      ultimaVez: now.toISOString(),
    },
    notification: lines.length > 0 ? lines.join('\n') : undefined,
  };
}

const FAILED_KEY = 'error';

/** Lo mismo cuando la vuelta entera falló: la config rota, o ninguna base que se pueda leer. */
export function reportFailedTaskRun(
  error: unknown,
  { memory, now }: Pick<RunContext, 'memory' | 'now'>,
): TaskRunReport {
  const today = formatDateAsArcaDate(now);
  const alreadySaid = memory?.dia === today ? memory.avisado : [];
  const { codigo, error: message, sugerencia } = serializeError(error);
  const key = `${FAILED_KEY}/${codigo}`;
  const isNew = !alreadySaid.includes(key);
  const falla = [`${NOT_EMITTED}: ${asSentence(message)}`, sugerencia].filter(Boolean).join(' ');

  return {
    log: isNew ? [`${formatArgentineDateTime(now)} ${falla}`] : [],
    memory: {
      avisado: isNew ? [...alreadySaid, key] : alreadySaid,
      dia: today,
      fallas: [falla],
      ultimaVez: now.toISOString(),
    },
    notification: isNew ? `${NOT_EMITTED}. ${LOOK}` : undefined,
  };
}
