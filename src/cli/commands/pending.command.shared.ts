import type { Command } from 'commander';

import { resolveCuit, resolveEnvironment } from '../../modules/config/arca-profile';
import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import type { PendingStore, StoredPending } from '../../modules/pending/pending-store';
import { attentionNoticesPanel, writeTerminalError } from '../../ui';
import { certificateWarnings, exportCertificateWarnings, resolveArcaRuntime } from '../arca-runtime';
import { withConfigService } from '../config-service';
import { getGlobalOptions, resolveOutputJson } from '../global-options';
import { type LocalPendings, openLocalPendings } from '../local-records';

/* Lo común de `arcli pendientes`, `descartar` y `reintentar`. */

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
