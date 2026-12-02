import { createHash } from 'node:crypto';
import { copyFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { Clock } from '../../lib/time/clock';
import { companyClient, personClient } from '../../modules/clients/__tests__/client-store.fixtures';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import type { VoucherRecord } from '../../modules/vouchers/voucher-record-store';
import { openSqliteClientStore, openSqliteVoucherRecordStore } from '../../services/data';

/**
 * Bases locales de verdad (SQLite) con copias de nombre conocido, para los tests de DATOS-1 por los comandos y por el
 * asistente. Se arman con los adaptadores del paquete de datos y un reloj fijo:
 *
 * - comprobantes (testing, o el entorno que se pida): el 1 en `comprobantes-2026-11-26-120000.db`, el 2 una hora
 *   después, el 3 en `comprobantes-2026-11-27-120000.db` y el 4 una hora después. La base tiene los 4.
 * - clientes: la empresa en `clientes-2026-11-26-120000.db` y la persona una hora después. La base tiene los 2.
 */

/** CUIT de prueba (ficticio, con dígito verificador válido). */
export const CUIT = '20111111112';
export const COPY_26 = 'comprobantes-2026-11-26-120000.db';
export const COPY_27 = 'comprobantes-2026-11-27-120000.db';
export const MIGRATION_COPY_25 = 'comprobantes-2026-11-25-120000-antes-de-1001.db';
export const CLIENTS_COPY_26 = 'clientes-2026-11-26-120000.db';

const VERSION = '0.0.0-test';

/** Las rutas de las bases y las copias del CUIT de prueba en una carpeta de datos. */
export function localDataPaths(dataDirectory: string) {
  const cuitFolder = join(dataDirectory, 'datos', CUIT);

  return {
    clientCopy: (name: string) => join(cuitFolder, 'copias', name),
    clientsFile: () => join(cuitFolder, 'clientes.db'),
    cuitFolder,
    voucherCopy: (name: string, environment: ArcliEnvironment = 'testing') =>
      join(cuitFolder, environment, 'copias', name),
    vouchersFile: (environment: ArcliEnvironment = 'testing') => join(cuitFolder, environment, 'comprobantes.db'),
  };
}

function movableClock(): Clock & { set(iso: string): void } {
  let now = new Date(0);

  return {
    now: () => new Date(now),
    set(iso) {
      now = new Date(iso);
    },
  };
}

/** Una Factura C ficticia por número. */
const voucher = (numero: number): VoucherRecord => ({
  cae: String(76_000_000_000_000 + numero),
  fecha: '2026-11-26',
  fuente: 'emitido',
  numero,
  puntoVenta: 2,
  servicio: 'wsfe',
  tipo: 11,
  totalCentavos: 100_000,
});

/** Los 4 comprobantes del entorno con sus dos copias diarias. */
export async function seedVouchers(dataDirectory: string, environment: ArcliEnvironment = 'testing'): Promise<void> {
  const clock = movableClock();
  const steps = [
    [1, '2026-11-26T15:00:00.000Z'],
    [2, '2026-11-26T16:00:00.000Z'],
    [3, '2026-11-27T15:00:00.000Z'],
    [4, '2026-11-27T16:00:00.000Z'],
  ] as const;

  for (const [numero, at] of steps) {
    clock.set(at);
    await openSqliteVoucherRecordStore({
      backups: { enabled: true },
      clock,
      cuit: CUIT,
      dataDirectory,
      environment,
      version: VERSION,
    }).save(voucher(numero));
  }
}

/** La copia del 26 de testing también como una de antes de migrar del 25 (más vieja). */
export function addMigrationCopy(dataDirectory: string): void {
  const { voucherCopy } = localDataPaths(dataDirectory);

  copyFileSync(voucherCopy(COPY_26), voucherCopy(MIGRATION_COPY_25));
}

/** Los dos clientes con la copia diaria del 26. */
export async function seedClients(dataDirectory: string): Promise<void> {
  const clock = movableClock();
  const open = () =>
    openSqliteClientStore({ backups: { enabled: true }, clock, cuit: CUIT, dataDirectory, version: VERSION });

  clock.set('2026-11-26T15:00:00.000Z');
  await open().create(companyClient());
  clock.set('2026-11-26T16:00:00.000Z');
  await open().create(personClient());
}

function count(file: string, sql: string): number {
  const database = new DatabaseSync(file, { readOnly: true });

  try {
    return Number(Object.values(database.prepare(sql).get() ?? {})[0]);
  } finally {
    // En Windows, abierta no se puede mover ni borrar.
    database.close();
  }
}

/** Los comprobantes vigentes de una base o una copia, mirando el archivo sin pasar por el código probado. */
export const voucherCount = (file: string) =>
  count(file, 'SELECT count(*) FROM comprobantes WHERE reemplazado_por IS NULL');

/** Los clientes sin eliminar de una base o una copia. */
export const clientCount = (file: string) => count(file, 'SELECT count(*) FROM clientes WHERE borrado_el IS NULL');

/** El contenido de un archivo: cambia si alguien lo escribió. */
export const hashOf = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Las bases apartadas (reemplazadas o dañadas) de una carpeta. */
export const setAsideIn = (folder: string) =>
  readdirSync(folder).filter((name) => /\.(reemplazada|danada)-/.test(name));
