import {
  type AccessTicket,
  type ArcaServiceName,
  FileSystemTicketStorage,
  type ITicketStoragePort,
} from '@arcasdk/core';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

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
    // El sufijo al lado del nombre: dos procesos que guardan a la vez no se pisan el temporal.
    const temporary = `${path}.${randomBytes(4).toString('hex')}.tmp`;
    // En el orden del SDK, que no importa al leer pero deja el archivo igual al suyo.
    const data = JSON.stringify({ header: ticket.getHeaders(), credentials: ticket.getCredentials() }, null, 2);

    // Da acceso a ARCA como este CUIT por unas horas: solo para el dueño, aunque la umask no sea la de ARCLI.
    await mkdir(ticketPath, { mode: 0o700, recursive: true });

    try {
      await writeFile(temporary, data, { encoding: 'utf8', flag: 'wx', mode: 0o600 });

      if (process.platform !== 'win32') {
        await chmod(temporary, 0o600);
      }

      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);

      throw error;
    }
  }

  public get(serviceName: ArcaServiceName): Promise<AccessTicket | null> {
    return this.sdk.get(serviceName);
  }

  public delete(serviceName: ArcaServiceName): Promise<void> {
    return this.sdk.delete(serviceName);
  }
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
