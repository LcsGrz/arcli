import { join } from 'node:path';

import { ConfigurationError } from '../../lib/errors/app-error';
import { parseCuit } from '../../lib/identity/cuit';
import { type ArcliEnvironment, arcliEnvironmentSchema } from '../config/config.schemas';

/**
 * Las bases locales de un CUIT en la carpeta de datos (ARQ-12): los comprobantes, los recibidos y los
 * pendientes por entorno, y los clientes por CUIT.
 *
 * - `folder`: `datos/<CUIT>/<entorno>/`.
 * - `vouchers`: `datos/<CUIT>/<entorno>/comprobantes.db`.
 * - `pending`: `datos/<CUIT>/<entorno>/pendientes.db`.
 * - `received`: `datos/<CUIT>/<entorno>/recibidos.db`.
 * - `backups`: `datos/<CUIT>/<entorno>/copias/`.
 * - `clients`: `datos/<CUIT>/clientes.db`.
 */
export interface LocalDataFiles {
  readonly backups: string;
  readonly clients: string;
  readonly folder: string;
  readonly pending: string;
  readonly received: string;
  readonly vouchers: string;
}

/**
 * El CUIT de los datos locales no es un CUIT (formato o dígito verificador). Es el de la config: al emitir, el aviso
 * dice cómo corregirlo (LIBRO-1).
 */
export class InvalidLocalDataCuitError extends ConfigurationError {
  public constructor(
    public readonly cuit: string,
    reason: string,
  ) {
    super(`El CUIT de los datos locales no es válido: ${reason}.`, { cuit });
    this.name = 'InvalidLocalDataCuitError';
  }
}

/** `datos/<CUIT>/`, con el CUIT validado: uno que no es un CUIT (`../x`) no llega a una ruta. */
function cuitFolder(dataDirectory: string, cuit: string): string {
  const parsed = parseCuit(cuit);

  if (!parsed.ok) {
    throw new InvalidLocalDataCuitError(cuit, parsed.reason);
  }

  return join(dataDirectory, 'datos', parsed.value);
}

/**
 * La carpeta de los datos de un CUIT (`datos/<CUIT>/`), con el CUIT validado, sin tocar el disco.
 */
export function resolveLocalDataFolder(dataDirectory: string, cuit: string): string {
  return cuitFolder(dataDirectory, cuit);
}

/** La base de clientes de un CUIT (`datos/<CUIT>/clientes.db`), sin tocar el disco. */
export function resolveClientsDatabaseFile(dataDirectory: string, cuit: string): string {
  return join(cuitFolder(dataDirectory, cuit), 'clientes.db');
}

/**
 * Las rutas, sin tocar el disco. Valida el CUIT y el entorno antes de armar una ruta: uno inválido (`../x`, 10
 * dígitos) lanza. El CUIT puede venir con guiones: en la ruta va con los 11 dígitos.
 */
export function resolveLocalDataFiles(
  dataDirectory: string,
  cuit: string,
  environment: ArcliEnvironment,
): LocalDataFiles {
  const root = cuitFolder(dataDirectory, cuit);
  const parsedEnvironment = arcliEnvironmentSchema.safeParse(environment);

  if (!parsedEnvironment.success) {
    throw new ConfigurationError(`El entorno de los datos locales no es válido: ${JSON.stringify(environment)}.`, {
      entorno: environment,
    });
  }

  const folder = join(root, parsedEnvironment.data);

  return {
    backups: join(folder, 'copias'),
    clients: join(root, 'clientes.db'),
    folder,
    pending: join(folder, 'pendientes.db'),
    received: join(folder, 'recibidos.db'),
    vouchers: join(folder, 'comprobantes.db'),
  };
}
