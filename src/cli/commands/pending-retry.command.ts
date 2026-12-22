import type { Command } from 'commander';

import { arcaDateToIsoDate, formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { AppError } from '../../lib/errors/app-error';
import { EmissionStoppedError } from '../../modules/billing/emission-interruption';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { BACK } from '../../modules/interactive/wizard';
import {
  localSaveOfBilling,
  localSaveOfExport,
  type LocalSaveSubject,
} from '../../modules/local-data/local-save.presenter';
import { findRequestedPendings, type RequestedPending } from '../../modules/pending/pending-discard';
import { retryOtherSale } from '../../modules/pending/pending-other-sale';
import { retryPendings } from '../../modules/pending/pending-retry';
import {
  formatRetryAsText,
  formatRetryConfirmationAsText,
  formatRetryDatesAsText,
  hasRejection,
  isAllIssued,
  leftForReviewNotice,
  notAcceptedDateText,
  notDoubtfulError,
  notEmittedError,
  otherSaleIdError,
  retryClientNotices,
  type RetryReport,
  retryVoucherNotices,
  serializeRetry,
} from '../../modules/pending/pending-retry.presenter';
import type { RetriedVoucher, RetryItem, RetryOptions, RetryResult } from '../../modules/pending/pending-retry.types';
import { isDoubtful } from '../../modules/pending/pending-retry-results';
import type { StoredPending } from '../../modules/pending/pending-store';
import { repeatedIdsNotice } from '../../modules/pending/pendings.presenter';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalRaw } from '../../ui';
import { type BillingGateways, createBillingGateways } from '../billing-gateways';
import { writeCommandOutput } from '../command-output';
import { confirmBelow } from '../confirm-below';
import { formatEmissionQuestion } from '../emission-texts';
import { recordEmission, recordExportEmission } from '../emitted-vouchers';
import { actionChoice } from '../interactive/action-choice';
import { askTextStep, chooseOne, isPromptCancellation } from '../interactive/prompts';
import { isInteractiveTerminal } from '../interactive-terminal';
import { guardEmission } from '../interruption';
import {
  LOCAL_RECORDS_WAITING_TEXT,
  openLocalVoucherRecords,
  withLocalSaveWarnings,
  writeLocalSaveNotices,
  writeLocalSaveNoticesAfterJson,
} from '../local-records';
import { startSpinner } from '../spinner';

import { REJECTED_EXIT_CODE } from './billing.command.shared';
import {
  createPendingsContext,
  type PendingsContext,
  readPendings,
  resolvePendingsRuntime,
  writePendingNotices,
} from './pending.command.shared';

/*
 * `arcli pendientes reintentar`: emite lo que quedó pendiente con `retryPendings` (src/modules/pending/pending-retry.ts).
 * Acá se decide a quién se le pregunta: sin `--emitir` y sin una persona que confirme, no se manda nada.
 */

export interface RetryPendingsOptions {
  readonly emitir?: boolean;
  readonly esOtraVenta?: boolean;
  readonly fecha?: string;
}

type DateQuestion = Parameters<NonNullable<RetryOptions['chooseDate']>>[0];

/** Una fecha escrita, `YYYY-MM-DD`. */
const readDate = (value: string) => arcaDateToIsoDate(parseDateInputAsArcaDate(value, 'day', systemClock.now()));

function validateDate(value: string, accepted: DateQuestion['accepted']): string | true {
  try {
    const date = readDate(value);

    return (date >= accepted.from && date <= accepted.to) || notAcceptedDateText(accepted);
  } catch (error) {
    if (error instanceof AppError) {
      return error.message;
    }

    throw error;
  }
}

/** Con qué fecha se emiten los que la tienen vencida; nada, si se dejan pendientes. */
async function askDate(question: DateQuestion): Promise<string | undefined> {
  const { accepted, pendings } = question;
  const isOne = pendings.length === 1;
  const today = formatDateAsArcaDate(systemClock.now());
  const isoToday = arcaDateToIsoDate(today);
  const acceptsToday = isoToday >= accepted.from && isoToday <= accepted.to;

  writeTerminalRaw(`\n${formatRetryDatesAsText(question)}\n`);

  for (;;) {
    const answer = await chooseOne<'dejar' | 'hoy' | 'otra'>(
      '¿Qué hacemos?',
      [
        ...(acceptsToday
          ? [
              actionChoice(
                'check',
                `${isOne ? 'Emitirlo' : 'Emitirlos'} con fecha de hoy (${formatArcaDateAsArgentineDate(today)})`,
                'hoy' as const,
              ),
            ]
          : []),
        actionChoice('edit', 'Elegir otra fecha', 'otra' as const),
        actionChoice('cross', isOne ? 'Dejarlo pendiente' : 'Dejarlos pendientes', 'dejar' as const),
      ],
      undefined,
      { compactTop: true, escapeLabel: 'dejar pendiente', escapeValue: 'dejar' },
    );

    if (answer !== 'otra') {
      return answer === 'hoy' ? isoToday : undefined;
    }

    const typed = await askTextStep('¿Con qué fecha?', {
      inputHelp: 'DD/MM/AAAA',
      validate: (value) => validateDate(value, accepted),
    });

    if (typed !== BACK) {
      return readDate(typed);
    }
  }
}

/** Ctrl+C en una pregunta cuenta como que no, y no se hace ninguna más. */
function untilCancelled() {
  let isCancelled = false;

  return async <T>(ask: () => Promise<T>, otherwise: T): Promise<T> => {
    if (isCancelled) {
      return otherwise;
    }

    try {
      return await ask();
    } catch (error) {
      if (!isPromptCancellation(error)) {
        throw error;
      }

      isCancelled = true;

      return otherwise;
    }
  };
}

/** Un spinner que cambia de paso, y se saca antes de preguntar. */
function createProgress(json: boolean) {
  let spinner: ReturnType<typeof startSpinner> = null;
  const stop = () => {
    spinner?.stop();
    spinner = null;
  };

  return {
    show(text: string) {
      stop();
      spinner = json ? null : startSpinner(text);
    },
    stop,
  };
}

const QUERYING = 'Consultando los pendientes en ARCA...';

const localSaveOf = (voucher: RetriedVoucher): LocalSaveSubject | undefined =>
  voucher.servicio === 'wsfe' ? localSaveOfBilling(voucher.result) : localSaveOfExport(voucher.result);

const vouchersOf = (results: readonly RetryResult[]) =>
  results.flatMap((result) => (result.kind !== 'sin-emitir' && result.voucher ? [result.voucher] : []));

/** Antes de mostrarlos: si no se puede escribir la salida, el aviso dice qué se emitió. */
function recordEmitted(results: readonly RetryResult[]): void {
  for (const voucher of vouchersOf(results)) {
    if (voucher.servicio === 'wsfe') {
      recordEmission(voucher.result);
    } else {
      recordExportEmission(voucher.result);
    }
  }
}

/** Como en una emisión común: en el `--json`, lo que pasó al guardarlo va en los `avisos` del comprobante. */
function withSaveWarnings(result: RetryResult): RetryResult {
  if (result.kind === 'sin-emitir' || !result.voucher) {
    return result;
  }

  const { voucher } = result;
  const subject = localSaveOf(voucher);

  return {
    ...result,
    voucher:
      voucher.servicio === 'wsfe'
        ? { ...voucher, result: withLocalSaveWarnings(voucher.result, subject) }
        : { ...voucher, result: withLocalSaveWarnings(voucher.result, subject) },
  };
}

interface Selection {
  readonly notices: readonly string[];
  readonly requested: readonly RequestedPending[];
}

/** Los de los ids o, sin ids, todos menos los que tiene que revisar una persona. */
async function selectPendings(context: PendingsContext, ids: readonly string[]): Promise<Selection> {
  if (ids.length > 0) {
    const { repeated, requested } = await readPendings(context, (store) => findRequestedPendings(store, ids));

    return { notices: repeatedIdsNotice(repeated), requested };
  }

  const all = await readPendings(context, (store) => store.list());
  const requested = all.filter(({ estado }) => estado !== 'a-revisar').map((pending) => ({ pending }));

  return { notices: leftForReviewNotice(all.length - requested.length, context.environment), requested };
}

/** El dudoso que `--es-otra-venta` manda con otro número. */
function findOtherSale({ requested }: Selection, { environment }: PendingsContext): StoredPending | undefined {
  const [item] = requested;

  if (!item || !('pending' in item)) {
    return undefined;
  }

  if (!isDoubtful(item.pending)) {
    throw notDoubtfulError(item.pending, environment);
  }

  return item.pending;
}

export async function retryPendingsCommand(
  ids: readonly string[],
  { emitir: emits = false, esOtraVenta = false, fecha }: RetryPendingsOptions,
  command: Command,
): Promise<void> {
  // Lo mal escrito, antes de tocar nada.
  const chosenDate = fecha === undefined ? undefined : readDate(fecha);

  if (esOtraVenta && ids.length !== 1) {
    throw otherSaleIdError();
  }

  const context = createPendingsContext(command);
  const { environment, json } = context;
  const asks = !emits && !json && isInteractiveTerminal();
  const selection = await selectPendings(context, ids);
  const otherSale = esOtraVenta ? findOtherSale(selection, context) : undefined;
  const pendings = selection.requested.flatMap((item) => ('pending' in item ? [item.pending] : []));

  /** Lo que se habría emitido, si nadie podía confirmarlo. */
  const notConfirmed = new Map<string, RetryItem>();

  async function deliver(results: readonly RetryResult[], certificateNotices: readonly string[] = []): Promise<void> {
    const byId = new Map(results.map((result) => [result.pending.id, result]));
    const reports = selection.requested.map((requested): RetryReport => {
      if (!('pending' in requested)) {
        return { kind: 'id-desconocido', requested };
      }

      // `retryPendings` da un resultado por pendiente.
      const result = byId.get(requested.pending.id)!;
      const item = notConfirmed.get(requested.pending.id);

      return item && result.kind === 'sin-emitir' && result.reason === 'cancelado'
        ? { item, kind: 'falta-emitir' }
        : { kind: 'reintentado', result: json ? withSaveWarnings(result) : result };
    });
    const clientNotices = retryClientNotices(reports);
    const saves = vouchersOf(results).map(localSaveOf);

    writeCommandOutput(json, {
      json: () => serializeRetry(reports, environment, [...certificateNotices, ...selection.notices, ...clientNotices]),
      text: () => formatRetryAsText(reports, environment),
    });

    if (json) {
      await writeLocalSaveNoticesAfterJson(saves);
    } else {
      writePendingNotices([...selection.notices, ...retryVoucherNotices(reports), ...clientNotices]);
      writeLocalSaveNotices(saves);
    }

    await context.pendings.writeNotices();

    if (isAllIssued(reports)) {
      return;
    }

    const exitCode = hasRejection(reports) ? REJECTED_EXIT_CODE : 1;

    // En texto ya se dijo qué pasó con cada uno: otro panel de error lo repetiría.
    if (json) {
      throw notEmittedError(reports, exitCode);
    }

    process.exitCode = exitCode;
  }

  if (pendings.length === 0) {
    await deliver([]);

    return;
  }

  const services = new Set(pendings.map(({ servicio }) => servicio));
  const { runtime, warnings } = resolvePendingsRuntime(command, services);
  const factory = new ArcaClientFactory();
  // Cada servicio puede tener su certificado: el que ningún pendiente usa no se abre, así que si falla no frena a los otros.
  const gateways: RetryOptions['gateways'] = {
    ...(services.has('wsfe') ? createBillingGateways(factory.create(runtime)) : ({} as BillingGateways)),
    exportation: services.has('wsfex') ? factory.createExportGateway(runtime) : ({} as ExportGateway),
  };
  const progress = createProgress(json);
  const asking = untilCancelled();

  async function chooseDate(question: DateQuestion): Promise<string | undefined> {
    if (chosenDate !== undefined || !asks) {
      return chosenDate;
    }

    progress.stop();

    const answer = await asking(() => askDate(question), undefined);

    progress.show(QUERYING);

    return answer;
  }

  async function confirm(items: readonly RetryItem[]): Promise<boolean> {
    progress.stop();

    if (!emits && !asks) {
      items.forEach((item) => notConfirmed.set(item.pending.id, item));

      return false;
    }

    const subject = items.length === 1 ? 'el comprobante' : `los ${items.length} comprobantes`;
    const isConfirmed =
      emits ||
      (await asking(
        () =>
          confirmBelow(
            formatRetryConfirmationAsText(items, environment, otherSale),
            formatEmissionQuestion(subject, environment),
            items.length === 1 ? 'Emitirlo' : 'Emitirlos',
            'Volver',
            { no: 'back' },
          ),
        false,
      ));

    if (isConfirmed) {
      progress.show(`Emitiendo ${subject} en ARCA...`);
    }

    return isConfirmed;
  }

  try {
    progress.show(QUERYING);
    await guardEmission<RetryResult>(
      { json, onCut: progress.stop },
      async (interruption) => {
        let hasGivenUp = false;

        void interruption.abandoned?.then(() => (hasGivenUp = true));

        const options: RetryOptions = {
          ...interruption,
          chooseDate,
          clock: systemClock,
          confirm,
          gateways,
          records: openLocalVoucherRecords(runtime, { onWaiting: () => progress.show(LOCAL_RECORDS_WAITING_TEXT) }),
          runtime,
          store: context.pendings.store,
        };
        const results = otherSale
          ? [await retryOtherSale(otherSale, options)]
          : [...(await retryPendings(pendings, options))];

        // Con el segundo Ctrl+C: sin `error`, `guardEmission` no corta el proceso después de escribir lo que se sabe.
        return hasGivenUp ? { error: new EmissionStoppedError(), results } : { results };
      },
      async ({ results }) => {
        progress.stop();
        recordEmitted(results);
        await deliver(results, warnings);
      },
    );
  } finally {
    progress.stop();
  }
}
