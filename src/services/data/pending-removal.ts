import { existsSync } from 'node:fs';

import type { Clock } from '../../lib/time/clock';
import { DEFAULT_BUSY_TIMEOUT_MS } from '../../lib/time/times';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';

import { databaseExists, toLocalDataError, withLockOf } from './database-file';
import { pendingDatabaseSpec } from './pending-database';
import { journalOf, moveAside, putBack, withSetAside } from './set-aside';
import { loadSqliteDriver, type SqliteDriver } from './sqlite-driver';

export interface PendingRemovalOptions {
  /** @internal Solo tests: la espera si otro ARCLI tiene la base. */
  readonly busyTimeoutMs?: number;
  readonly clock: Clock;
  readonly cuit: string;
  readonly dataDirectory: string;
  /** @internal Solo tests: corre entre contar los pendientes y apartar la base, por si otro ARCLI suma uno justo ahí. */
  readonly onCounted?: () => void;
}

/** Los que falta resolver, también uno que se está mandando. Espera a que termine la escritura en curso de otro ARCLI. */
function countOpen(driver: SqliteDriver, file: string, timeoutMs: number): number {
  try {
    const connection = driver.open(file, { mustExist: true, timeoutMs });

    try {
      connection.exec('BEGIN EXCLUSIVE');

      return Number(
        connection.get("SELECT count(*) AS cantidad FROM pendientes WHERE estado NOT IN ('emitido', 'descartado')")
          ?.cantidad,
      );
    } finally {
      connection.close();
    }
  } catch (error) {
    throw toLocalDataError(error);
  }
}

/**
 * Corre `work`, que borra las bases de un CUIT, solo si ese entorno no tiene pendientes sin resolver, y sin que otro
 * ARCLI pueda sumar uno en el medio: con el turno de pendientes.db nadie la crea, y apartada, quien ya la tenía abierta
 * no puede escribir en ella. El que está por emitir espera el turno y guarda el suyo en una base nueva: no se pierde.
 *
 * `work` borra también la apartada. Si falla antes, la base vuelve a su lugar. Con pendientes devuelve cuántos hay, sin
 * correr `work`; una base que no se puede leer lanza: sin saber si hay pendientes no se borra.
 */
export async function withoutOpenPendings<T>(
  options: PendingRemovalOptions,
  environment: ArcliEnvironment,
  work: () => Promise<T>,
): Promise<{ readonly done: T } | { readonly open: number }> {
  const spec = pendingDatabaseSpec({ ...options, environment });
  const timeoutMs = options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS;
  const driver = await loadSqliteDriver();

  return withLockOf(driver, spec, async () => {
    if (!databaseExists(spec.file)) {
      return { done: await work() };
    }

    const open = countOpen(driver, spec.file, timeoutMs);

    if (open > 0) {
      return { open };
    }

    options.onCounted?.();

    return withSetAside(spec.file, 'reemplazada', options.clock.now(), async (aside) => {
      await moveAside(spec.file, aside, 'locked');

      try {
        const late = countOpen(driver, aside, timeoutMs);

        return late > 0 ? { open: late } : { done: await work() };
      } finally {
        if (existsSync(aside) || existsSync(journalOf(aside))) {
          putBack(aside, spec.file);
        }
      }
    });
  });
}
