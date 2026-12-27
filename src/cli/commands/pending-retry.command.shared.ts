import { arcaDateToIsoDate, formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { RELATIVE_DAY_WORDS_TEXT } from '../../lib/dates/date-input-text';
import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { AppError } from '../../lib/errors/app-error';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { type EmissionInterruption, EmissionStoppedError } from '../../modules/emission/emission-interruption';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { BACK } from '../../modules/interactive/wizard';
import { retryOtherSale } from '../../modules/pending/pending-other-sale';
import { retryPendings } from '../../modules/pending/pending-retry';
import {
  formatRetryAsText,
  formatRetryConfirmationAsText,
  formatRetryDatesAsText,
  localSaveOfVoucher,
  notAcceptedDateText,
  resultsOf,
  retryLeftUndoneNotices,
  retryLocalSaves,
  type RetryReport,
  retryVoucherNotices,
} from '../../modules/pending/pending-retry.presenter';
import type { RetryItem, RetryOptions, RetryResult } from '../../modules/pending/pending-retry.types';
import type { PendingStore, StoredPending } from '../../modules/pending/pending-store';
import type { Surface } from '../../modules/pending/pendings.presenter';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalOutput, writeTerminalRaw } from '../../ui';
import type { CliArcaRuntime } from '../arca-runtime';
import { type BillingGateways, createBillingGateways } from '../billing-gateways';
import { confirmBelow } from '../confirm-below';
import { formatEmissionQuestion } from '../emission-texts';
import { recordEmission, recordExportEmission } from '../emitted-vouchers';
import { actionChoice } from '../interactive/action-choice';
import { askTextStep, chooseOne, isPromptCancellation } from '../interactive/prompts';
import { openLocalVoucherRecords, withLocalSaveWarnings, writeLocalSaveNotices } from '../local-records';

import { writePendingNotices } from './pending.command.shared';

/*
 * Lo común de reintentar los pendientes, para `arcli pendientes reintentar` y el asistente: las dos preguntas, la llamada
 * al motor y cómo se muestra lo que pasó. A quién se le pregunta, y si se pregunta, lo decide cada uno.
 */

export const QUERYING_PENDINGS = 'Consultando los pendientes en ARCA...';

export type RetryDateQuestion = Parameters<NonNullable<RetryOptions['chooseDate']>>[0];

/** Una fecha escrita, `YYYY-MM-DD`. */
export const readDate = (value: string) => arcaDateToIsoDate(parseDateInputAsArcaDate(value, 'day', systemClock.now()));

function validateDate(value: string, accepted: RetryDateQuestion['accepted']): string | true {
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
export async function askRetryDate(question: RetryDateQuestion): Promise<string | undefined> {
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
      inputHelp: RELATIVE_DAY_WORDS_TEXT,
      validate: (value) => validateDate(value, accepted),
    });

    if (typed !== BACK) {
      return readDate(typed);
    }
  }
}

/** `el comprobante` o `los 3 comprobantes`. */
export const retrySubject = (items: readonly RetryItem[]): string =>
  items.length === 1 ? 'el comprobante' : `los ${items.length} comprobantes`;

/** La única confirmación, con todos los que se van a mandar. Arranca en "Volver". */
export function askRetryConfirmation(
  items: readonly RetryItem[],
  environment: ArcliEnvironment,
  otherSale?: StoredPending,
): Promise<boolean> {
  return confirmBelow(
    formatRetryConfirmationAsText(items, environment, otherSale),
    formatEmissionQuestion(retrySubject(items), environment),
    items.length === 1 ? 'Emitirlo' : 'Emitirlos',
    'Volver',
    { no: 'back' },
  );
}

/** Ctrl+C en una pregunta cuenta como que no, y no se hace ninguna más. */
export function untilCancelled() {
  let isCancelled = false;

  const ask = async <T>(question: () => Promise<T>, otherwise: T): Promise<T> => {
    if (isCancelled) {
      return otherwise;
    }

    try {
      return await question();
    } catch (error) {
      if (!isPromptCancellation(error)) {
        throw error;
      }

      isCancelled = true;

      return otherwise;
    }
  };

  return Object.assign(ask, { wasCancelled: () => isCancelled });
}

interface RetryRun {
  readonly chooseDate: NonNullable<RetryOptions['chooseDate']>;
  readonly confirm: RetryOptions['confirm'];
  readonly isScheduledRun?: boolean;
  /** El dudoso que va como otra venta; es el único de `pendings`. */
  readonly otherSale?: StoredPending;
  /** Se está esperando la base de comprobantes. */
  readonly onWaiting: () => void;
  readonly pendings: readonly StoredPending[];
  readonly runtime: CliArcaRuntime;
  readonly store: PendingStore;
}

/** Cada servicio puede tener su certificado: el que ningún pendiente usa no se abre, así que si falla no frena a los otros. */
export function createRetryGateways(
  runtime: CliArcaRuntime,
  pendings: readonly StoredPending[],
): RetryOptions['gateways'] {
  const services = new Set(pendings.map(({ servicio }) => servicio));
  const factory = new ArcaClientFactory();

  return {
    ...(services.has('wsfe') ? createBillingGateways(factory.create(runtime)) : ({} as BillingGateways)),
    exportation: services.has('wsfex') ? factory.createExportGateway(runtime) : ({} as ExportGateway),
  };
}

/** Corre el motor adentro de `guardEmission`. */
export async function runRetry(
  interruption: EmissionInterruption,
  { chooseDate, confirm, isScheduledRun, onWaiting, otherSale, pendings, runtime, store }: RetryRun,
) {
  let hasGivenUp = false;

  void interruption.abandoned?.then(() => (hasGivenUp = true));

  const options: RetryOptions = {
    ...interruption,
    chooseDate,
    clock: systemClock,
    confirm,
    gateways: createRetryGateways(runtime, pendings),
    isScheduledRun,
    records: openLocalVoucherRecords(runtime, { onWaiting }),
    runtime,
    store,
  };
  const results = otherSale
    ? [await retryOtherSale(otherSale, options)]
    : [...(await retryPendings(pendings, options))];

  // Con el segundo Ctrl+C: sin `error`, `guardEmission` no corta el proceso después de escribir lo que se sabe.
  return hasGivenUp ? { error: new EmissionStoppedError(), results } : { results };
}

const vouchersOf = (results: readonly RetryResult[]) =>
  results.flatMap((result) => (result.kind !== 'sin-emitir' && result.voucher ? [result.voucher] : []));

/** Antes de mostrarlos: si no se puede escribir la salida, el aviso dice qué se emitió. */
export function recordEmitted(results: readonly RetryResult[]): void {
  for (const voucher of vouchersOf(results)) {
    if (voucher.servicio === 'wsfe') {
      recordEmission(voucher.result);
    } else {
      recordExportEmission(voucher.result);
    }
  }
}

/** Como en una emisión común: en el `--json`, lo que pasó al guardarlo va en los `avisos` del comprobante. */
export function withSaveWarnings(result: RetryResult): RetryResult {
  if (result.kind === 'sin-emitir' || !result.voucher) {
    return result;
  }

  const { voucher } = result;
  const subject = localSaveOfVoucher(voucher);

  return {
    ...result,
    voucher:
      voucher.servicio === 'wsfe'
        ? { ...voucher, result: withLocalSaveWarnings(voucher.result, subject) }
        : { ...voucher, result: withLocalSaveWarnings(voucher.result, subject) },
  };
}

/** Lo que pasó, en texto: el panel, los avisos y lo que no se pudo guardar. */
export function writeRetryReport(
  reports: readonly RetryReport[],
  environment: ArcliEnvironment,
  {
    notices = [],
    surface,
    title,
  }: { readonly notices?: readonly string[]; readonly surface?: Surface; readonly title?: string } = {},
): void {
  writeTerminalOutput(formatRetryAsText(reports, environment, title, surface));
  writePendingNotices([
    ...notices,
    ...retryVoucherNotices(reports),
    ...retryLeftUndoneNotices(reports, environment, surface),
  ]);
  writeLocalSaveNotices(retryLocalSaves(resultsOf(reports), environment));
}
