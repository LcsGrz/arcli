import type { Command } from 'commander';

import { resolveCuit, resolveEnvironment } from '../../modules/config/arca-profile';
import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import type { DiscardOptions, DiscardQuestion } from '../../modules/pending/pending-discard';
import type { PendingStore, StoredPending } from '../../modules/pending/pending-store';
import {
  discardNotices,
  type DiscardReport,
  formatDiscardAsText,
  formatDiscardQuestionAsText,
  otherEnvironmentNotice,
  type Surface,
} from '../../modules/pending/pendings.presenter';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { ArcaVoucherHistoryGateway } from '../../services/arca/arca-voucher-history.gateway';
import { attentionNoticesPanel, writeTerminalError, writeTerminalOutput } from '../../ui';
import {
  certificateWarnings,
  type CliArcaRuntime,
  exportCertificateWarnings,
  resolveArcaRuntime,
} from '../arca-runtime';
import { withConfigService } from '../config-service';
import { confirmBelow } from '../confirm-below';
import { getGlobalOptions } from '../global-options';
import { isPromptCancellation } from '../interactive/prompts';
import { type LocalPendings, openLocalPendings } from '../local-records';
import { resolveOutputJson } from '../output-json';

/* Lo común de `arcli pendientes`, `descartar` y `reintentar`; lo de descartar y el otro entorno, también del asistente. */

export interface PendingsContext {
  readonly config: ArcliConfig;
  readonly cuit: number;
  readonly environment: ArcliEnvironment;
  readonly json: boolean;
  readonly pendings: LocalPendings;
}

/** Sin CUIT, `CONFIGURATION_ERROR` antes de tocar nada. */
export function createPendingsContext(command: Command): PendingsContext {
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
export async function readPendings<T>(
  { environment, pendings }: Pick<PendingsContext, 'environment' | 'pendings'>,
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

export const PENDINGS_NOUN = ['comprobante pendiente', 'comprobantes pendientes'] as const;

export function writePendingNotices(notices: readonly string[]): void {
  if (notices.length > 0) {
    writeTerminalError(() => attentionNoticesPanel('Avisos', notices));
  }
}

/** El perfil de ARCA para esos servicios, y los avisos del certificado para el `--json`. */
export function resolvePendingsRuntime(command: Command, services: ReadonlySet<StoredPending['servicio']>) {
  const usesWsfe = services.has('wsfe');
  const runtime = resolveArcaRuntime(getGlobalOptions(command), { service: usesWsfe ? 'wsfe' : 'wsfex' });

  // Los de A, B y C ya incluyen el de exportación.
  return { runtime, warnings: usesWsfe ? certificateWarnings(runtime) : exportCertificateWarnings(runtime) };
}

/** Los que hay en el otro entorno. Que no se pueda leer no frena la lista de este. */
export async function otherEnvironmentNotices({
  cuit,
  environment,
}: Pick<PendingsContext, 'cuit' | 'environment'>): Promise<string[]> {
  const other = environment === 'testing' ? 'produccion' : 'testing';
  const count = await openLocalPendings({ cuit, environment: other })
    .store.list()
    .then(
      ({ length }) => length,
      () => 0,
    );

  return count === 0 ? [] : [otherEnvironmentNotice(count, other)];
}

/** Pregunta por uno. Ctrl+C corta todas las que faltan. */
export async function askToDiscard(question: DiscardQuestion): Promise<'no' | 'stop' | 'yes'> {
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

export const QUERYING_NUMBER = 'Consultando su número en ARCA...';

/** Cómo se espera cada consulta: con el spinner, que termina antes de preguntar. */
type RunQuery = <T>(run: () => Promise<T>) => Promise<T>;

/** Lo que consulta en ARCA `descartar`, solo de los servicios que usan esos pendientes. */
export function createDiscardGateways(
  runtime: CliArcaRuntime,
  services: ReadonlySet<StoredPending['servicio']>,
  query: RunQuery,
): Pick<DiscardOptions, 'exportHistory' | 'history'> {
  const factory = new ArcaClientFactory();

  return withQueries(
    {
      exportHistory: services.has('wsfex') ? factory.createExportGateway(runtime) : NOT_NEEDED,
      history: services.has('wsfe') ? new ArcaVoucherHistoryGateway(factory.create(runtime)) : NOT_NEEDED,
    },
    query,
  );
}

export const NOT_NEEDED = {
  getVoucher: () => Promise.reject(new Error('Ningún pendiente se consulta en este servicio.')),
};

function withQueries(gateways: Pick<DiscardOptions, 'exportHistory' | 'history'>, query: RunQuery) {
  return {
    exportHistory: {
      getVoucher: (...args) => query(() => gateways.exportHistory.getVoucher(...args)),
    },
    history: { getVoucher: (...args) => query(() => gateways.history.getVoucher(...args)) },
  } satisfies typeof gateways;
}

/** En texto, cada resultado sale apenas se sabe: el próximo puede tardar, o preguntar. */
export function writeDiscardResult(report: DiscardReport, surface?: Surface): void {
  if (report.result.kind === 'sin-descartar') {
    writeTerminalError(() => formatDiscardAsText(report, surface));
  } else {
    writeTerminalOutput(formatDiscardAsText(report, surface));
  }

  writePendingNotices(discardNotices(report, surface));
}
