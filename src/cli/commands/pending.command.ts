import type { Command } from 'commander';

import { resolveCuit, resolveEnvironment } from '../../modules/config/arca-profile';
import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import {
  type DiscardOptions,
  discardPending,
  type DiscardQuestion,
  type DiscardResult,
  findRequestedPendings,
  needsArca,
  type RequestedPending,
} from '../../modules/pending/pending-discard';
import type { PendingStore } from '../../modules/pending/pending-store';
import {
  discardConfirmationError,
  discardNotices,
  type DiscardReport,
  formatDiscardAsText,
  formatDiscardQuestionAsText,
  formatPendingsAsText,
  notDiscardedError,
  otherEnvironmentNotice,
  repeatedIdsNotice,
  serializeDiscards,
  serializePendings,
} from '../../modules/pending/pendings.presenter';
import { createLocalRecorder } from '../../modules/vouchers/voucher-record-saving';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { ArcaVoucherHistoryGateway } from '../../services/arca/arca-voucher-history.gateway';
import { withCancellableQueries } from '../../services/arca/query-cancellation';
import { systemClock } from '../../services/time/system-clock';
import { attentionNoticesPanel, writeTerminalError, writeTerminalJson, writeTerminalOutput } from '../../ui';
import { certificateWarnings, exportCertificateWarnings, resolveArcaRuntime } from '../arca-runtime';
import { writeCommandOutput } from '../command-output';
import { withConfigService } from '../config-service';
import { confirmBelow } from '../confirm-below';
import { getGlobalOptions, registerEnvironmentOptions, registerJsonOption, resolveOutputJson } from '../global-options';
import { configureSpanishHelp } from '../help';
import { isPromptCancellation } from '../interactive/prompts';
import { isInteractiveTerminal } from '../interactive-terminal';
import { type LocalPendings, openLocalPendings, openLocalVoucherRecords } from '../local-records';
import { createDiscardPendingsHelp, createPendingsHelp } from '../pending-help';
import { queryWithSpinner } from '../spinner';

/*
 * `arcli pendientes` y `arcli pendientes descartar`: la cola de esta computadora. La lista no va a ARCA; descartar
 * consulta el número de cada uno y decide en src/modules/pending/pending-discard.ts.
 */

interface PendingsContext {
  readonly config: ArcliConfig;
  readonly cuit: number;
  readonly environment: ArcliEnvironment;
  readonly json: boolean;
  readonly pendings: LocalPendings;
}

/** Sin CUIT, `CONFIGURATION_ERROR` antes de tocar nada. */
function createContext(command: Command): PendingsContext {
  const config = withConfigService((service) => service.getConfig());
  const environment = resolveEnvironment(getGlobalOptions(command), config);
  const cuit = resolveCuit(config);

  return {
    config,
    cuit,
    environment,
    json: resolveOutputJson(command, config),
    pendings: openLocalPendings({ cuit, environment }),
  };
}

/** Lee y después vacía los cerrados viejos: vaciar es limpieza, y que falle no frena nada. */
async function readPendings<T>(
  { environment, pendings }: PendingsContext,
  read: (store: PendingStore) => Promise<T>,
): Promise<T> {
  let found: T;

  try {
    found = await read(pendings.store);
  } catch (error) {
    throw toLocalDataAppError(error, 'read', { base: 'pendientes', environment });
  }

  await pendings.store.emptyClosed().catch(() => undefined);

  return found;
}

function writeNotices(notices: readonly string[]): void {
  if (notices.length > 0) {
    writeTerminalError(() => attentionNoticesPanel('Avisos', notices));
  }
}

/** Los que hay en el otro entorno. Que no se pueda leer no frena la lista de este. */
async function otherEnvironmentNotices({ cuit, environment }: PendingsContext): Promise<string[]> {
  const other = environment === 'testing' ? 'produccion' : 'testing';
  const count = await openLocalPendings({ cuit, environment: other })
    .store.list()
    .then(
      ({ length }) => length,
      () => 0,
    );

  return count === 0 ? [] : [otherEnvironmentNotice(count, other)];
}

async function listPendings(command: Command): Promise<void> {
  const context = createContext(command);
  const { environment, json, pendings } = context;
  const found = await readPendings(context, (store) => store.list());
  const notices = await otherEnvironmentNotices(context);

  writeCommandOutput(json, {
    json: () => serializePendings(found, environment, notices),
    text: () => formatPendingsAsText(found, environment),
  });

  if (!json) {
    writeNotices(notices);
  }

  await pendings.writeNotices();
}

/** Pregunta por uno. Ctrl+C corta todas las que faltan. */
async function askToDiscard(question: DiscardQuestion): Promise<'no' | 'stop' | 'yes'> {
  try {
    const confirmed = await confirmBelow(
      formatDiscardQuestionAsText(question),
      '¿Lo descartamos?',
      'Sí, descartar',
      'No, dejarlo',
    );

    return confirmed ? 'yes' : 'no';
  } catch (error) {
    if (isPromptCancellation(error)) {
      return 'stop';
    }

    throw error;
  }
}

/** Con la consulta del número, el spinner: termina antes de preguntar. */
function withQueries(gateways: Pick<DiscardOptions, 'exportHistory' | 'history'>, json: boolean) {
  const query = <T>(run: () => Promise<T>) => queryWithSpinner(json ? null : 'Consultando su número en ARCA...', run);

  return {
    exportHistory: {
      getVoucher: (...args) => query(() => gateways.exportHistory.getVoucher(...args)),
    },
    history: { getVoucher: (...args) => query(() => gateways.history.getVoucher(...args)) },
  } satisfies typeof gateways;
}

/** Lo que consulta en ARCA. Con el certificado o la config mal, falla antes de tocar un pendiente. */
function openArca(command: Command, requested: readonly RequestedPending[], json: boolean) {
  const services = new Set(
    requested.flatMap((item) => ('pending' in item && needsArca(item.pending) ? [item.pending.servicio] : [])),
  );
  const notNeeded = { getVoucher: () => Promise.reject(new Error('Ningún pendiente se consulta en este servicio.')) };

  if (services.size === 0) {
    return { gateways: { exportHistory: notNeeded, history: notNeeded }, warnings: [] };
  }

  const runtime = resolveArcaRuntime(getGlobalOptions(command), { service: services.has('wsfe') ? 'wsfe' : 'wsfex' });
  const factory = new ArcaClientFactory();

  return {
    gateways: withQueries(
      {
        exportHistory: services.has('wsfex') ? factory.createExportGateway(runtime) : notNeeded,
        history: services.has('wsfe') ? new ArcaVoucherHistoryGateway(factory.create(runtime)) : notNeeded,
      },
      json,
    ),
    // Los de A, B y C ya incluyen el de exportación.
    warnings: services.has('wsfe') ? certificateWarnings(runtime) : exportCertificateWarnings(runtime),
  };
}

/** En texto, cada resultado sale apenas se sabe: el próximo puede tardar, o preguntar. */
function writeResult(report: DiscardReport): void {
  if (report.result.kind === 'sin-descartar') {
    writeTerminalError(() => formatDiscardAsText(report));
  } else {
    writeTerminalOutput(formatDiscardAsText(report));
  }

  writeNotices(discardNotices(report));
}

async function discardPendings(ids: readonly string[], confirmed: boolean, command: Command): Promise<void> {
  const context = createContext(command);
  const { config, cuit, environment, json, pendings } = context;

  if (!confirmed && (json || !isInteractiveTerminal())) {
    throw discardConfirmationError();
  }

  const { repeated, requested } = await readPendings(context, (store) => findRequestedPendings(store, ids));
  const { gateways, warnings } = openArca(command, requested, json);
  const options: DiscardOptions = {
    ...gateways,
    ask: confirmed ? undefined : askToDiscard,
    cancellable: (signal, run) => withCancellableQueries(signal, run, { login: true }),
    clock: systemClock,
    emisor: config.emisor,
    recorder: createLocalRecorder(openLocalVoucherRecords({ config, cuit, environment })),
    store: pendings.store,
  };
  const reports: DiscardReport[] = [];
  let isStopped = false;

  if (!json) {
    writeNotices(repeatedIdsNotice(repeated));
  }

  for (const item of requested) {
    const result: DiscardResult = isStopped
      ? { kind: 'sin-descartar', reason: 'cancelado' }
      : 'pending' in item
        ? await discardPending(item.pending, options)
        : { kind: 'sin-descartar', reason: item.reason };
    const report = { environment, requested: item, result };

    isStopped ||= result.kind === 'sin-descartar' && result.stopped === true;
    reports.push(report);

    if (!json) {
      writeResult(report);
    }
  }

  if (json) {
    writeTerminalJson(
      serializeDiscards(reports, environment, [
        ...warnings,
        ...repeatedIdsNotice(repeated),
        ...reports.flatMap(discardNotices),
      ]),
    );
  }

  await pendings.writeNotices();

  if (reports.every(({ result }) => result.kind !== 'sin-descartar')) {
    return;
  }

  // En texto ya se dijo qué pasó con cada uno: otro panel de error lo repetiría.
  if (json) {
    throw notDiscardedError(reports);
  }

  process.exitCode = 1;
}

export function registerPendingsCommand(program: Command): void {
  const pendingsCommand = registerJsonOption(
    registerEnvironmentOptions(
      program
        .command('pendientes')
        .description('los comprobantes que se enviaron y no se sabe si se emitieron, y descartarlos'),
    ),
  )
    .addHelpText('after', createPendingsHelp())
    .action((_options: unknown, command: Command) => listPendings(command));

  configureSpanishHelp(pendingsCommand);

  const discardCommand = registerJsonOption(
    registerEnvironmentOptions(
      pendingsCommand
        .command('descartar')
        .argument('<id...>', 'los ids de `arcli pendientes`, enteros o su principio')
        .description('sacar pendientes de la lista: antes consulta en ARCA que no estén emitidos'),
    ),
  )
    .option('--confirmar', 'descartar sin preguntar (sin terminal o con --json, hace falta)')
    .addHelpText('after', createDiscardPendingsHelp())
    .action((ids: string[], options: { readonly confirmar?: boolean }, command: Command) =>
      discardPendings(ids, options.confirmar === true, command),
    );

  configureSpanishHelp(discardCommand);
}
