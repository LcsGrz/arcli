import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineDateTime } from '../../lib/dates/argentine-date-time';
import { serializeError } from '../../lib/errors/serialize-error';
import type { ArcliEnvironment } from '../config/config.schemas';
import { resultsOf } from '../pending/pending-retry.presenter';
import type { RetryResult } from '../pending/pending-retry.types';
import type { StoredPending } from '../pending/pending-store';
import { shortLabel, totalLabel } from '../pending/pendings.presenter';
import { isLeft, type ScheduledRun, unresolvedText } from '../pending/scheduled.presenter';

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

const inTesting = (environment: ArcliEnvironment) => (environment === 'testing' ? ' (testing)' : '');
const count = (total: number, one: string, many: string) => (total === 1 ? `1 ${one}` : `${total} ${many}`);

function voucherText(pending: StoredPending, environment: ArcliEnvironment): string {
  const total = totalLabel(pending);

  return `${shortLabel(pending)}${total ? ` por ${total}` : ''}${inTesting(environment)}`;
}

const isIssued = ({ kind }: RetryResult) => kind === 'emitido' || kind === 'ya-emitido';
/** No se mandó y sigue programado: se vuelve a probar en la próxima vuelta. */
const willRetry = ({ kind, pending }: RetryResult) => kind === 'sin-emitir' && pending.estado === 'programado';

function named(texts: readonly string[]): string[] {
  const rest = texts.length - MAX_NAMED;

  return rest > 0 ? [...texts.slice(0, MAX_NAMED), `Y ${rest} más.`] : [...texts];
}

/** `runs`: lo que pasó con cada CUIT y entorno, como lo muestra `programadas correr`. */
export function reportTaskRun(
  runs: readonly ScheduledRun[],
  { memory, now }: { readonly memory: TaskMemory | undefined; readonly now: Date },
): TaskRunReport {
  const results = runs.flatMap(({ environment, reports }) =>
    resultsOf(reports).map((result) => ({ environment, result })),
  );
  const issued = results
    .filter(({ result }) => isIssued(result))
    .map(({ environment, result }) => `Se emitió ${voucherText(result.pending, environment)}.`);
  const notIssued = results.filter(({ result }) => isLeft(result));
  const failures = runs.filter(({ failure }) => failure);
  const waiting = results.filter(({ result }) => willRetry(result));
  const left = runs.flatMap(({ left: earlier = [] }) => earlier);

  const today = formatDateAsArcaDate(now);
  const alreadySaid = memory?.dia === today ? memory.avisado : [];
  const retryKeys = [
    ...failures.map(({ environment, issuer }) => `${issuer.cuit}/${environment}`),
    ...waiting.map(({ result }) => result.pending.id),
  ];
  const leftKeys = left.map(({ id }) => id);
  const isNew = (keys: readonly string[]) => keys.some((key) => !alreadySaid.includes(key));
  const saysRetry = isNew(retryKeys);
  const saysLeft = isNew(leftKeys);
  const notIssuedTexts = notIssued.map(
    ({ environment, result }) => `${voucherText(result.pending, environment)}: ${unresolvedText(result.pending)}.`,
  );
  const unableCount = failures.reduce((total, { failure }) => total + (failure?.count ?? 1), 0) + waiting.length;
  // Lo que no salió va primero: es lo que hay que mirar.
  const wrong = [
    ...named(notIssuedTexts),
    ...(saysRetry
      ? [
          `${count(unableCount, 'programado todavía no salió', 'programados todavía no salieron')}: se prueba cada hora.`,
        ]
      : []),
    ...(saysLeft ? [`${count(left.length, 'programado de otro día', 'programados de otros días')} sin resolver.`] : []),
  ];
  const lines = [...wrong, ...(wrong.length > 0 ? [LOOK] : []), ...named(issued)];
  const when = formatArgentineDateTime(now);

  return {
    log: [
      ...issued,
      ...notIssued.map(({ result }, index) =>
        result.kind === 'sin-emitir' ? `${notIssuedTexts[index]} Motivo: ${result.reason}.` : '',
      ),
      ...(saysRetry
        ? [
            ...failures.map(
              ({ environment, failure, issuer }) =>
                `${issuer.cuit}${inTesting(environment)}: ${serializeError(failure?.error).error}`,
            ),
            ...waiting.map(
              ({ environment, result }) => `Sigue en espera: ${voucherText(result.pending, environment)}.`,
            ),
          ]
        : []),
      ...(saysLeft ? left.map((pending) => `${shortLabel(pending)}: de otro día, sin resolver.`) : []),
    ].map((line) => `${when} ${line}`),
    memory: {
      avisado: [
        ...new Set([...alreadySaid, ...retryKeys, ...leftKeys, ...notIssued.map(({ result }) => result.pending.id)]),
      ],
      dia: today,
      ultimaVez: now.toISOString(),
    },
    notification: lines.length > 0 ? lines.join('\n') : undefined,
  };
}

const FAILED_KEY = 'error';

/** Lo mismo cuando la vuelta entera falló: la config rota, o ninguna base que se pueda leer. */
export function reportFailedTaskRun(
  error: unknown,
  { memory, now }: { readonly memory: TaskMemory | undefined; readonly now: Date },
): TaskRunReport {
  const today = formatDateAsArcaDate(now);
  const alreadySaid = memory?.dia === today ? memory.avisado : [];
  const isNew = !alreadySaid.includes(FAILED_KEY);

  return {
    log: isNew ? [`${formatArgentineDateTime(now)} ${serializeError(error).error}`] : [],
    memory: { avisado: isNew ? [...alreadySaid, FAILED_KEY] : alreadySaid, dia: today, ultimaVez: now.toISOString() },
    notification: isNew ? `No se pudieron emitir los comprobantes programados. ${LOOK}` : undefined,
  };
}
