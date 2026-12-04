import { join } from 'node:path';

import type { Clock } from '../../lib/time/clock';
import type { ClientData, ClientStore, StoredClient } from '../../modules/clients/client-store';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import type { VoucherRecord } from '../../modules/vouchers/voucher-record-store';
import { openSqliteClientStore, openSqliteVoucherRecordStore } from '../../services/data';

/**
 * Clientes y comprobantes guardados de verdad (SQLite) para los tests de los comandos `arcli clientes` (CLIENTES-1
 * PR 2). Se arman con los adaptadores del paquete de datos y un reloj que se mueve a mano, en la carpeta de datos del
 * test (la de `ARCLI_CONFIG_DIR`). Todos los datos son ficticios.
 */

const VERSION = '0.0.0-test';

/** Un reloj que se mueve a mano. */
function movableClock(start = '2026-11-20T15:00:00.000Z'): Clock & { set(iso: string): void } {
  let now = new Date(start);

  return {
    now: () => new Date(now),
    set(iso) {
      now = new Date(iso);
    },
  };
}

/** La base de clientes del CUIT emisor en esa carpeta de datos, con el reloj del test. */
export function clientStore(dataDirectory: string, cuit: string, clock: Clock = movableClock()): ClientStore {
  return openSqliteClientStore({ clock, cuit, dataDirectory, version: VERSION });
}

/** `datos/<CUIT>/clientes.db`. */
export const clientsFileOf = (dataDirectory: string, cuit: string) => join(dataDirectory, 'datos', cuit, 'clientes.db');

/** `datos/<CUIT>/<entorno>/comprobantes.db`. */
export const vouchersFileOf = (dataDirectory: string, cuit: string, environment: ArcliEnvironment) =>
  join(dataDirectory, 'datos', cuit, environment, 'comprobantes.db');

/**
 * Guarda los clientes en orden, cada uno un minuto después del anterior, desde el 20/11/2026 a las 12:00 de Argentina.
 * Devuelve lo guardado, en el mismo orden.
 */
export async function seedClientList(
  dataDirectory: string,
  cuit: string,
  clients: readonly ClientData[],
): Promise<StoredClient[]> {
  const clock = movableClock();
  const store = clientStore(dataDirectory, cuit, clock);
  const saved: StoredClient[] = [];

  for (const [index, client] of clients.entries()) {
    clock.set(new Date(Date.parse('2026-11-20T15:00:00.000Z') + index * 60_000).toISOString());
    saved.push(await store.create(client));
  }

  return saved;
}

/** Anota el último uso de un cliente a esa hora (ISO UTC), como al facturarle. */
export async function touchClientAt(dataDirectory: string, cuit: string, id: string, iso: string): Promise<void> {
  const clock = movableClock(iso);

  await clientStore(dataDirectory, cuit, clock).touch(id);
}

/** Una Factura C ficticia a un receptor, con fecha `YYYY-MM-DD` y total en pesos. */
export function voucherTo(
  numeroDocumento: string,
  numero: number,
  fecha: string,
  overrides: Partial<VoucherRecord> = {},
): VoucherRecord {
  return {
    cae: String(76_100_000_000_000 + numero),
    fecha,
    fuente: 'emitido',
    numero,
    puntoVenta: 2,
    receptorCondicionIva: 1,
    receptorNumeroDocumento: numeroDocumento,
    receptorTipoDocumento: numeroDocumento.length === 11 ? 80 : 96,
    servicio: 'wsfe',
    tipo: 11,
    totalCentavos: numero * 100_000,
    ...overrides,
  };
}

/** Guarda esos comprobantes en la base del entorno, en orden. */
export async function seedVoucherList(
  dataDirectory: string,
  cuit: string,
  environment: ArcliEnvironment,
  records: readonly VoucherRecord[],
): Promise<void> {
  const store = openSqliteVoucherRecordStore({
    clock: movableClock('2026-11-28T15:00:00.000Z'),
    cuit,
    dataDirectory,
    environment,
    version: VERSION,
  });

  await store.saveAll(records);
}
