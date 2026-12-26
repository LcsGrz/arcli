import type { Command } from 'commander';

import { explicitEnvironment } from '../../modules/config/arca-profile';
import { arcliEnvironmentSchema } from '../../modules/config/config.schemas';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import type { PendingStore } from '../../modules/pending/pending-store';
import type { ScheduledScope } from '../../modules/pending/scheduled.presenter';
import { issuersOfRun } from '../config-service';
import { getGlobalOptions } from '../global-options';
import { type LocalPendings, openLocalPendings } from '../local-records';

/** Los programados de un CUIT y entorno. */
export interface OpenScope extends ScheduledScope {
  readonly pendings: LocalPendings;
}

/** Cada programado queda atado a su CUIT y entorno, así que se miran todos, salvo que se pida uno. */
export function openScopes(command: Command): readonly OpenScope[] {
  const wanted = explicitEnvironment(getGlobalOptions(command));
  const environments = wanted ? [wanted] : arcliEnvironmentSchema.options;

  return issuersOfRun().flatMap((issuer) =>
    environments.map((environment) => ({
      environment,
      issuer,
      pendings: openLocalPendings({ cuit: Number(issuer.cuit), environment }),
    })),
  );
}

export async function readScope<T>(
  { environment, pendings }: OpenScope,
  read: (store: PendingStore) => Promise<T>,
): Promise<T> {
  try {
    return await read(pendings.store);
  } catch (error) {
    throw toLocalDataAppError(error, 'read', { base: 'pendientes', environment });
  }
}
