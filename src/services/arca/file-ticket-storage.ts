import {
  type AccessTicket,
  type ArcaServiceName,
  FileSystemTicketStorage,
  type ITicketStoragePort,
} from '@arcasdk/core';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { debugLog } from '../../lib/debug/debug-log';
import { RENAME_PAUSE_MS } from '../../lib/time/times';
import { renameWithRetry } from '../files/rename-with-retry';

/** En Windows, un antivirus u otro ARCLI leyendo el ticket traba el rename un momento. */
const TICKET_RENAME = {
  attempts: 10,
  pauseMs: RENAME_PAUSE_MS,
  retries: ({ code = '' }: NodeJS.ErrnoException) => ['EACCES', 'EBUSY', 'EPERM'].includes(code),
} as const;

/** Solo para el dueño: da acceso a ARCA como este CUIT por unas horas. */
const OWNER_ONLY = 0o600;

export interface FileTicketStorageConfig {
  readonly cuit: number;
  readonly production: boolean;
  readonly ticketPath: string;
}

/**
 * Los tickets de WSAA en disco, como `FileSystemTicketStorage` del SDK (mismo nombre y mismo JSON: los ya guardados
 * siguen sirviendo y el SDK lee los nuestros), pero `save` no deja un ticket a medias. El del SDK escribe encima del
 * archivo: un corte en el medio lo deja roto y la próxima lectura falla con "Invalid access ticket format". Este escribe
 * un temporal en la misma carpeta y lo renombra, que en el mismo disco reemplaza de una vez.
 *
 * Si el rename sigue fallando después de los reintentos, escribe directo encima, como el SDK: WSAA ya entregó el ticket
 * y no da otro hasta que vence, así que perderlo deja horas sin poder emitir, y eso es peor que el riesgo de un corte.
 *
 * Leer y borrar quedan en el del SDK.
 */
export class FileTicketStorage implements ITicketStoragePort {
  private readonly sdk: FileSystemTicketStorage;

  public constructor(private readonly config: FileTicketStorageConfig) {
    this.sdk = new FileSystemTicketStorage(config);
  }

  /** El nombre de `FileSystemTicketStorage.createFileName`, que es privado. */
  private fileName(serviceName: ArcaServiceName): string {
    return `TA-${this.config.cuit}-${serviceName}${this.config.production ? '-production' : ''}.json`;
  }

  public async save(ticket: AccessTicket, serviceName: ArcaServiceName): Promise<void> {
    const { ticketPath } = this.config;
    const path = resolve(ticketPath, this.fileName(serviceName));
    // Como `writeOwnerOnlyFiles`: dos procesos que guardan a la vez no se pisan el temporal, y un error con esta ruta
    // lo describe `describeFileError` con el nombre del ticket.
    const temporary = `${path}.tmp-${randomBytes(4).toString('hex')}`;
    // En el orden del SDK, que no importa al leer pero deja el archivo igual al suyo.
    const data = JSON.stringify({ header: ticket.getHeaders(), credentials: ticket.getCredentials() }, null, 2);

    // Solo para el dueño, aunque la umask no sea la de ARCLI.
    await mkdir(ticketPath, { mode: 0o700, recursive: true });

    try {
      await writeFile(temporary, data, { encoding: 'utf8', flag: 'wx', mode: OWNER_ONLY });
      await ownerOnly(temporary);
    } catch (error) {
      await removeQuietly(temporary);

      throw error;
    }

    try {
      await renameWithRetry(temporary, path, TICKET_RENAME);
    } catch {
      await removeQuietly(temporary);
      await writeFile(path, data, { encoding: 'utf8', mode: OWNER_ONLY });
      await ownerOnly(path);
    }

    debugLog('ticket', { servicio: serviceName, origen: 'nuevo' });
  }

  public async get(serviceName: ArcaServiceName): Promise<AccessTicket | null> {
    const ticket = await this.sdk.get(serviceName);

    // Uno vencido no se usa: el SDK pide otro.
    if (ticket && !ticket.isExpired()) {
      debugLog('ticket', { servicio: serviceName, origen: 'guardado' });
    }

    return ticket;
  }

  public delete(serviceName: ArcaServiceName): Promise<void> {
    return this.sdk.delete(serviceName);
  }
}

/** Con una umask rara, el `mode` de `writeFile` puede quedar distinto: se fija igual. */
async function ownerOnly(path: string): Promise<void> {
  if (process.platform !== 'win32') {
    await chmod(path, OWNER_ONLY);
  }
}

/** Lo que no se puede borrar queda: el error que importa es otro. */
async function removeQuietly(path: string): Promise<void> {
  await rm(path, { force: true }).catch(() => undefined);
}

const storages = new Map<string, FileTicketStorage>();

/**
 * Uno por carpeta, CUIT y entorno en todo el proceso: los logins que van a la vez se comparten por almacenamiento (ver
 * `installSharedLogin`), así que dos clientes del mismo perfil tienen que recibir el mismo.
 */
export function fileTicketStorage(config: FileTicketStorageConfig): FileTicketStorage {
  const key = join(resolve(config.ticketPath), `${config.cuit}${config.production ? '-production' : ''}`);
  let storage = storages.get(key);

  if (!storage) {
    storage = new FileTicketStorage(config);
    storages.set(key, storage);
  }

  return storage;
}
