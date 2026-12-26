import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { Clock } from '../lib/time/clock';
import type { ClientData, ClientStore } from '../modules/clients/client-store';
import type { ArcliEnvironment } from '../modules/config/config.schemas';
import type { SaveOutcome, VoucherRecord } from '../modules/vouchers/voucher-record-store';
import { openSqliteClientStore, openSqliteVoucherRecordStore } from '../services/data';

import { removeFolder } from './remove-folder';

/**
 * Siembra de bases locales de verdad (SQLite) con un reloj fijo, para que las copias diarias salgan con nombre conocido.
 * La usan los tests de DATOS-1 (src/cli/__tests__/local-data-seed.fixture.ts) y `bun run datos:ejemplo`
 * (scripts/dev/datos-ejemplo.ts, TEST-26): una sola fuente, al día con el esquema.
 */

/** La versión de ARCLI que queda anotada en las bases sembradas. */
export const SEED_VERSION = '0.0.0-test';

/** Un reloj que se mueve a mano. */
export function movableClock(start = new Date(0)): Clock & { set(iso: string): void } {
  let now = new Date(start);

  return {
    now: () => new Date(now),
    set(iso) {
      now = new Date(iso);
    },
  };
}

/** Las rutas de las bases y las copias de un CUIT en una carpeta de datos. */
export function localDataPathsFor(dataDirectory: string, cuit: string) {
  const cuitFolder = join(dataDirectory, 'datos', cuit);

  return {
    clientCopy: (name: string) => join(cuitFolder, 'copias', name),
    clientsFile: () => join(cuitFolder, 'clientes.db'),
    cuitFolder,
    voucherCopy: (name: string, environment: ArcliEnvironment = 'testing') =>
      join(cuitFolder, environment, 'copias', name),
    vouchersFile: (environment: ArcliEnvironment = 'testing') => join(cuitFolder, environment, 'comprobantes.db'),
  };
}

/**
 * Borra lo emitido en testing, con sus copias y sus pendientes, para comparar dos corridas iguales: si no, la segunda avisa
 * que ya hay un comprobante igual.
 */
export const forgetIssued = (dataDirectory: string, cuit: string): Promise<void> =>
  removeFolder(dirname(localDataPathsFor(dataDirectory, cuit).vouchersFile()));

interface SeedTarget {
  readonly cuit: string;
  readonly dataDirectory: string;
}

/** Un paso: lo que se guarda y a qué hora (ISO UTC). */
export interface At<T> {
  readonly at: string;
  readonly value: T;
}

/** Guarda cada comprobante a su hora, con copias diarias: la primera escritura de cada día argentino deja una. */
export async function saveVouchersAt(
  { cuit, dataDirectory }: SeedTarget,
  environment: ArcliEnvironment,
  steps: readonly At<VoucherRecord>[],
): Promise<SaveOutcome[]> {
  const clock = movableClock();
  const outcomes: SaveOutcome[] = [];

  for (const { at, value } of steps) {
    clock.set(at);
    outcomes.push(
      await openSqliteVoucherRecordStore({
        backups: { enabled: true },
        clock,
        cuit,
        dataDirectory,
        environment,
        version: SEED_VERSION,
      }).save(value),
    );
  }

  return outcomes;
}

/** La base de clientes con copias diarias, con el reloj que se pase. */
export function seedClientStore({ cuit, dataDirectory }: SeedTarget, clock: Clock): ClientStore {
  return openSqliteClientStore({ backups: { enabled: true }, clock, cuit, dataDirectory, version: SEED_VERSION });
}

/** Crea cada cliente a su hora. */
export async function createClientsAt(target: SeedTarget, steps: readonly At<ClientData>[]): Promise<void> {
  const clock = movableClock();

  for (const { at, value } of steps) {
    clock.set(at);
    await seedClientStore(target, clock).create(value);
  }
}

/**
 * Copia una copia de comprobantes de testing con otro nombre (una de antes de migrar, por ejemplo). Si la de destino
 * ya estaba, no la pisa (`existing`); si no está la de origen, no hace nada (`missing`).
 */
export function copyVoucherBackup(
  { cuit, dataDirectory }: SeedTarget,
  from: string,
  to: string,
): 'copied' | 'existing' | 'missing' {
  const { voucherCopy } = localDataPathsFor(dataDirectory, cuit);

  if (existsSync(voucherCopy(to))) return 'existing';
  if (!existsSync(voucherCopy(from))) return 'missing';

  copyFileSync(voucherCopy(from), voucherCopy(to));

  return 'copied';
}
