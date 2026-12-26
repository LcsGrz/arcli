import type { ArcliEnvironment } from '../config/config.schemas';

import { toLocalDataAppError } from './local-data-app-errors';
import type { LocalDataErrorReason } from './local-data-error';
import { resolveLocalDataFolder } from './local-data-files';

/*
 * DATOS-1 (docs/backlog/diseno-libro-1-4.md): qué hay guardado en esta computadora, para `arcli datos` y Configuración
 * > Datos locales del asistente. El núcleo no toca el disco: lo que sabe de cada base lo pide a un `LocalDataPort`, que
 * arma la app sobre los adaptadores de src/services/data (`describeVoucherDatabase`, `listVoucherBackups`, …).
 */

/** Las bases con copias (comprobantes.db y recibidos.db, una por entorno, y clientes.db, una para los dos) y pendientes.db, sin copias. */
export type LocalDatabaseName = 'clientes' | 'comprobantes' | 'pendientes' | 'recibidos';

/** Qué base con copias: comprobantes o recibidos de un entorno, o clientes. */
export type LocalDatabaseRef =
  | { readonly base: 'clientes' }
  | { readonly base: 'comprobantes' | 'recibidos'; readonly environment: ArcliEnvironment };

/**
 * Cualquiera, para mostrarla. La de pendientes va aparte porque no tiene copias ni se restaura: una vieja reviviría como
 * pendiente algo ya emitido.
 */
export type AnyLocalDatabaseRef =
  LocalDatabaseRef | { readonly base: 'pendientes'; readonly environment: ArcliEnvironment };

/** Una copia, como la dan `listVoucherBackups` y `listClientBackups`. */
export interface LocalDataBackupView {
  readonly createdAt: string;
  /** `daily`: la diaria; `migration`: la de antes de actualizar ARCLI (antes de migrar la base). */
  readonly kind: 'daily' | 'migration';
  /** La ruta absoluta. */
  readonly path: string;
  readonly sizeBytes: number;
}

/**
 * Lo que dicen `describeVoucherDatabase`, `describeClientDatabase` y `describePendingDatabase`, con el mismo nombre para
 * el conteo de cada una.
 *
 * @internal Exportada para el puerto falso de los tests.
 */
export interface LocalDatabaseDescription {
  readonly exists: boolean;
  readonly sizeBytes?: number;
  /** Por qué no se pudo leer: con un problema, `records` no vale (no se sabe) y no hay `savedSince`. */
  readonly problem?: LocalDataErrorReason;
  /** Comprobantes vigentes, clientes sin eliminar, recibidos o pendientes sin resolver. */
  readonly records: number;
  /** Solo en clientes: los ítems sin eliminar, que están en la misma base. */
  readonly items?: number;
  /** Lo guardado o cambiado después de `since`; solo si se pidió. */
  readonly savedSince?: number;
  /** Las apartadas, con su ruta. */
  readonly setAside: readonly string[];
}

/**
 * Lo que devuelve restaurar: de qué copia salió y dónde quedó la base que estaba (sin base, no hay).
 *
 * @internal Exportada para el puerto falso de los tests.
 */
export interface RestoredLocalBackup {
  readonly restoredFrom: string;
  readonly replaced?: string;
}

/**
 * Lo que el núcleo necesita de las bases locales de un CUIT. `describe` no lanza por una base que no se puede leer:
 * la devuelve con `problem`. Los demás errores son `LocalDataError` (`damaged`, `mismatch`, `locked`, …): quien llama
 * los pasa por `toLocalDataAppError`.
 */
export interface LocalDataPort {
  describe(database: AnyLocalDatabaseRef, since?: string): Promise<LocalDatabaseDescription>;
  /** De la más nueva a la más vieja. */
  listBackups(database: LocalDatabaseRef): Promise<readonly LocalDataBackupView[]>;
  /** `backup` es la ruta de una copia de `listBackups`. */
  restore(database: LocalDatabaseRef, backup: string): Promise<RestoredLocalBackup>;
}

/** Una base en el panel y en el JSON de `arcli datos`. */
export interface LocalDatabaseStatus {
  readonly base: LocalDatabaseName;
  /** `null` en clientes: una base por CUIT para los dos entornos. */
  readonly environment: ArcliEnvironment | null;
  readonly exists: boolean;
  readonly sizeBytes?: number;
  /** Comprobantes vigentes, clientes sin eliminar o pendientes sin resolver; `null` si la base no se pudo leer (`problem`). */
  readonly records: number | null;
  /** Solo en clientes, si se pudo leer: los ítems sin eliminar, que están en la misma base. */
  readonly items?: number;
  /** Por qué no se pudo leer (dañada, de otra base, sin permiso, tomada): no corta `arcli datos` (decidido el 2/12). */
  readonly problem?: LocalDataErrorReason;
  readonly lastBackup?: LocalDataBackupView;
  /** Las apartadas, con su ruta. */
  readonly setAside: readonly string[];
}

export interface LocalDataStatus {
  readonly cuit: string;
  /** `datos/<CUIT>/`, absoluta (el presenter la enmascara). */
  readonly folder: string;
  /** La clave `copias`. */
  readonly backupsEnabled: boolean;
  readonly databases: readonly LocalDatabaseStatus[];
}

/** Los entornos en el orden en que se muestran: producción primero. */
const LOCAL_DATA_ENVIRONMENTS: readonly ArcliEnvironment[] = ['produccion', 'testing'];

export interface LocalDataStatusRequest {
  readonly backupsEnabled: boolean;
  /** Sin el `-` del CUIT: el de la config. */
  readonly cuit: string;
  readonly dataDirectory: string;
  /** Los entornos de comprobantes que se muestran (`--testing` o `--produccion` dejan uno). Clientes va siempre. */
  readonly environments?: readonly ArcliEnvironment[];
}

/** El entorno de una base (`null` en clientes), como va en el JSON. */
export function environmentOf(database: AnyLocalDatabaseRef): ArcliEnvironment | null {
  return database.base === 'clientes' ? null : database.environment;
}

/**
 * Cómo están las bases de un CUIT: comprobantes de cada entorno y clientes, cada una con su última copia, y recibidos y
 * pendientes solo donde ya hay una (es lo normal que no haya). Sin base no
 * se crea nada; una que existe se abre como en cualquier lectura y, si es de un ARCLI más viejo, se migra (con su copia
 * de antes de migrar). Un CUIT inválido es `InvalidLocalDataCuitError` antes de tocar el puerto. Una base que no se
 * puede leer (dañada, de otro CUIT, sin permiso, tomada) no corta: va con su `problem` y lo que se sabe sin abrirla;
 * `records` es `null`. Otro `LocalDataError` del puerto (al listar las copias) es `LOCAL_DATA_ERROR`.
 */
export async function readLocalDataStatus(
  port: LocalDataPort,
  request: LocalDataStatusRequest,
): Promise<LocalDataStatus> {
  try {
    return await readStatus(port, request);
  } catch (error) {
    throw toLocalDataAppError(error, 'read');
  }
}

async function readStatus(port: LocalDataPort, request: LocalDataStatusRequest): Promise<LocalDataStatus> {
  const folder = resolveLocalDataFolder(request.dataDirectory, request.cuit);
  const environments = request.environments ?? LOCAL_DATA_ENVIRONMENTS;
  const databases: readonly AnyLocalDatabaseRef[] = [
    ...environments.map((environment) => ({ base: 'comprobantes', environment }) as const),
    { base: 'clientes' },
    ...environments.map((environment) => ({ base: 'recibidos', environment }) as const),
    ...environments.map((environment) => ({ base: 'pendientes', environment }) as const),
  ];
  const statuses: LocalDatabaseStatus[] = [];

  // Una por vez: cada una espera su turno si otro ARCLI la tiene tomada, y el orden de los errores es el de la lista.
  for (const database of databases) {
    const description = await port.describe(database);

    const [lastBackup] = database.base === 'pendientes' ? [] : await port.listBackups(database);
    const isOptional = database.base === 'pendientes' || database.base === 'recibidos';

    if (isOptional && !description.exists && description.setAside.length === 0 && lastBackup === undefined) {
      continue;
    }

    statuses.push({
      base: database.base,
      environment: environmentOf(database),
      exists: description.exists,
      records: description.problem === undefined ? description.records : null,
      setAside: description.setAside,
      ...(description.problem === undefined ? {} : { problem: description.problem }),
      ...(description.items === undefined || description.problem !== undefined ? {} : { items: description.items }),
      ...(description.sizeBytes === undefined ? {} : { sizeBytes: description.sizeBytes }),
      ...(lastBackup === undefined ? {} : { lastBackup }),
    });
  }

  return { backupsEnabled: request.backupsEnabled, cuit: request.cuit, databases: statuses, folder };
}
