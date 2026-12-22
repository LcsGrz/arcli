import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { ClientData, StoredClient } from '../../../modules/clients/client-store';
import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import type { StoredVoucherRecord, VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { openSqliteVoucherRecordStore } from '../../../services/data';
import { systemClock } from '../../../services/time/system-clock';
import { findSavedByCae } from '../../../testing/voucher-record-stores';
import { stripAnsi } from '../../../ui';
import { clientsFileOf, clientStore, seedClientList } from '../../__tests__/clients-seed.fixture';
import { dataDirectory } from '../../data-directory';

/*
 * CLIENTES-1 PR 4, tests primero (docs/backlog/diseno-clientes-1-4.md): los clientes guardados del asistente. La base
 * es la de verdad (SQLite) en la carpeta de datos del test (`ARCLI_CONFIG_DIR`, la del setup): así no se supone cómo
 * la abre el asistente, solo que es la del CUIT de la config, como `arcli clientes` y `--cliente`. Todos los datos son
 * ficticios.
 */

/** El emisor de prueba de `screens.fixtures.ts` (`createBillingSession`) y de las demás sesiones de estos tests. */
export const ISSUER_CUIT = '20111111112';

/** Responsable inscripto con CUIT: sirve para A, B (no) y C, y para la FCE A. */
export const ACME: ClientData = {
  alias: 'acme',
  condicionIva: 1,
  domicilio: 'Av. Siempreviva 742, CABA',
  emails: ['compras@acme.example'],
  nombre: 'ACME S.A.',
  nombreFantasia: 'Acme',
  numeroDocumento: '30712222227',
  telefono: '11 4444-5555',
  tipoDocumento: 80,
};

/**
 * Exenta con CUIT: aparece en la lista de la A (tiene CUIT) pero su condición no sirve para la A. Su CUIT es el
 * receptor de la Factura A 3-8 de `screens.fixtures.ts`, para ver que Repetir y las notas sobre esa factura no la usan.
 */
export const COOP: ClientData = {
  alias: 'coop',
  condicionIva: 4,
  domicilio: 'Belgrano 100, Rosario',
  nombre: 'Cooperativa Exenta Ltda',
  numeroDocumento: '30709965812',
  tipoDocumento: 80,
};

/** Consumidor final con DNI: no sirve para la A ni la FCE. */
export const JUAN: ClientData = {
  alias: 'juan',
  condicionIva: 5,
  emails: ['juan@example.com'],
  nombre: 'Juan Pérez',
  numeroDocumento: '12345678',
  tipoDocumento: 96,
};

/** Del exterior, sin documento argentino: solo la E. */
export const ACME_US: ClientData = {
  alias: 'acme-us',
  domicilio: '123 Main St, Miami, FL',
  idImpositivo: '12-3456789',
  nombre: 'ACME LLC',
  pais: 212,
};

/** Sin documento, con su condición: va como consumidor final, en B y C (revisión de #367). */
export const SIN_DOC: ClientData = {
  alias: 'sin-doc',
  condicionIva: 5,
  domicilio: 'Mitre 50, Lanús',
  nombre: 'Cliente Sin Documento',
};

/** Exento sin documento: su condición guardada sirve en la B (revisión de #367, 8). */
export const EXENTO_SIN_DOC: ClientData = {
  alias: 'exento',
  condicionIva: 4,
  nombre: 'Asociación Exenta',
};

/** Con DNI y solo nombre de fantasía: el nombre del receptor es la fantasía (revisión de #367, 3). */
export const KIOSCO: ClientData = {
  alias: 'kiosco',
  condicionIva: 5,
  nombreFantasia: 'Kiosco Fantasía',
  numeroDocumento: '27123456',
  tipoDocumento: 96,
};

/** Del exterior con un país que la tabla de WSFEX de prueba no tiene (revisión de #367, 12). */
export const ACME_ZZ: ClientData = {
  alias: 'acme-zz',
  domicilio: '1 Unknown Rd',
  idImpositivo: 'ZZ-1',
  nombre: 'ACME Lejana',
  pais: 999,
};

/** Guarda los clientes en la base del emisor de prueba, en orden. */
export function seedClients(...clients: readonly ClientData[]): Promise<StoredClient[]> {
  return seedClientList(dataDirectory(), ISSUER_CUIT, clients);
}

/** Lo guardado de ese alias, como lo ve otro proceso. */
export async function savedClient(alias: string): Promise<StoredClient | undefined> {
  return clientStore(dataDirectory(), ISSUER_CUIT).findByAlias(alias);
}

/** Los clientes vigentes, como los ve otro proceso. */
export async function savedClients(): Promise<readonly StoredClient[]> {
  return clientStore(dataDirectory(), ISSUER_CUIT).list();
}

/** El cliente vigente con ese documento. */
export async function savedClientByDocument(numeroDocumento: string): Promise<StoredClient | undefined> {
  return clientStore(dataDirectory(), ISSUER_CUIT).findByDocument(numeroDocumento);
}

/** Otro ARCLI cambia el cliente mientras el asistente lo tiene abierto. */
export async function changeClientElsewhere(alias: string, notas: string): Promise<void> {
  const clock = { now: () => new Date('2026-12-01T15:00:00.000Z') };
  const store = clientStore(dataDirectory(), ISSUER_CUIT, clock);
  const client = await store.findByAlias(alias);

  if (!client) {
    throw new Error(`No está el cliente ${alias}`);
  }

  await store.update(client.id, { notas }, { expectedUpdatedAt: client.updatedAt });
}

/** Una base de clientes que no es SQLite: dañada, como la que no se puede leer. */
export function damageClientsBase(): void {
  const file = clientsFileOf(dataDirectory(), ISSUER_CUIT);

  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'esto no es una base de SQLite, es texto suelto para que no se pueda abrir'.repeat(20));
}

/** Sin bases: cada test arranca con la carpeta de datos vacía. */
export function removeLocalData(): void {
  rmSync(join(dataDirectory(), 'datos'), { force: true, recursive: true });
}

let seededNumber = 0;

/**
 * Comprobantes guardados en la base de testing del emisor de prueba ("Agregar desde tus comprobantes"): cada uno con su
 * propio CAE y número, una Factura C del 10/11/2026 salvo lo que se pase.
 */
export function seedVoucherRecords(...records: ReadonlyArray<Partial<VoucherRecord>>): Promise<void> {
  return seedVoucherRecordsIn('testing', ...records);
}

/** Como `seedVoucherRecords`, en la base de ese entorno. */
export async function seedVoucherRecordsIn(
  environment: ArcliEnvironment,
  ...records: ReadonlyArray<Partial<VoucherRecord>>
): Promise<void> {
  const store = openSqliteVoucherRecordStore({
    clock: systemClock,
    cuit: ISSUER_CUIT,
    dataDirectory: dataDirectory(),
    environment,
    version: '0.0.0-test',
  });

  await store.saveAll(
    records.map((record) => {
      seededNumber += 1;

      return {
        cae: String(76_500_000_000_000 + seededNumber),
        fecha: '2026-11-10',
        fuente: 'emitido',
        numero: seededNumber,
        puntoVenta: 3,
        servicio: 'wsfe',
        tipo: 11,
        totalCentavos: 100_000,
        ...record,
      };
    }),
  );
}

/** El comprobante guardado al emitir, por su CAE, en la base del entorno. */
export async function emittedRecord(
  cae: string,
  environment: ArcliEnvironment = 'testing',
): Promise<StoredVoucherRecord | undefined> {
  return findSavedByCae(
    openSqliteVoucherRecordStore({
      clock: systemClock,
      cuit: ISSUER_CUIT,
      dataDirectory: dataDirectory(),
      environment,
      version: '0.0.0-test',
    }),
    cae,
  );
}

/** El aviso de la base de clientes que no se puede leer (diseño §5). */
export const UNREADABLE_CLIENTS = 'No se pudo leer la base de clientes';

/** Cuántas veces aparece `text` en lo escrito, sin color. */
export function occurrences(written: string, text: string): number {
  return stripAnsi(written).split(text).length - 1;
}

/** Los errores del guion (`createScript`): un flujo que los atrapa y muestra igual tiene que hacer fallar el test. */
export function isScriptError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /Se esperaba|no esta entre|Pregunta sin respuesta|tenia que dar|espera una sola|deshabilitada|no pasa la validacion|no cierra|es una lista/.test(
      error.message,
    )
  );
}
