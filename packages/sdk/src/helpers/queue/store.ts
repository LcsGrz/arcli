import { mkdir, open } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

import { ArcaError } from '../../arca/transport/errors.js';

/**
 * Dónde quedan las ventas de una cola. Guarda textos por clave: puede ser cualquier base de datos. Lo usan a la vez
 * todos los programas que comparten la cola.
 */
export interface GuardadoVentas {
  borrar(clave: string): Promise<void>;
  /**
   * Corre `tarea` sin que corra otra de este guardado, tampoco desde otro programa. Si el programa se corta en el medio,
   * tiene que quedar libre.
   */
  exclusivo<T>(tarea: () => Promise<T>): Promise<T>;
  /** Cuando termina, tiene que estar en el disco: con lo guardado se sabe si una venta pudo haber salido. */
  guardar(clave: string, texto: string): Promise<void>;
  leer(clave: string): Promise<string | undefined>;
  /** En el orden en que se guardaron por primera vez. */
  listar(): Promise<ReadonlyArray<{ readonly clave: string; readonly texto: string }>>;
}

/** Se pierde al cerrar el programa: para probar. */
export function ventasEnMemoria(): GuardadoVentas {
  const rows = new Map<string, string>();
  let last: Promise<unknown> = Promise.resolve();

  return {
    borrar: async (clave) => {
      rows.delete(clave);
    },
    exclusivo: async (tarea) => {
      const current = last.then(tarea, tarea);

      last = current;

      return current;
    },
    guardar: async (clave, texto) => {
      rows.set(clave, texto);
    },
    leer: async (clave) => rows.get(clave),
    listar: async () => [...rows].map(([clave, texto]) => ({ clave, texto })),
  };
}

const SQLITE_BUSY = 5;
const LOCK_PAUSE_MS = 50;
const LOCK_WAIT_MS = 180_000;
const BUSY_TIMEOUT_MS = 5000;

const isBusy = (error: unknown): boolean =>
  error instanceof Error && 'errcode' in error && error.errcode === SQLITE_BUSY;

/**
 * Solo si no existe. Uno que ya está no se puede abrir y cerrar por fuera de SQLite: en Linux y macOS eso le suelta a
 * este programa el turno que tenga tomado, y otro entraría a la vez.
 */
async function createPrivate(path: string): Promise<void> {
  await mkdir(dirname(path), { mode: 0o700, recursive: true });

  try {
    await (await open(path, 'wx', 0o600)).close();
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }
}

/** El último turno de cada archivo en este programa: entre ellos esperan en orden y sin plazo. */
const turns = new Map<string, Promise<unknown>>();

async function afterOthers<T>(path: string, task: () => Promise<T>): Promise<T> {
  const current = (turns.get(path) ?? Promise.resolve()).then(task, task);

  turns.set(path, current);

  try {
    return await current;
  } finally {
    if (turns.get(path) === current) turns.delete(path);
  }
}

/**
 * En una base SQLite, que se crea sola. `archivo` tiene que estar en un disco de esta máquina: en una carpeta de red el
 * turno entre programas no es seguro. Tiene los datos de tus clientes, y los guarda solo para el dueño.
 */
export function ventasEnArchivo(archivo: string): GuardadoVentas {
  const connect = async (path: string) => {
    // Se carga recién acá: en Node 22 avisa que es experimental, y no todos la usan.
    const { DatabaseSync } = await import('node:sqlite');

    await createPrivate(path);

    return new DatabaseSync(path);
  };

  const use = async <T>(run: (database: Awaited<ReturnType<typeof connect>>) => T): Promise<T> => {
    const database = await connect(archivo);

    try {
      database.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      database.exec(
        'CREATE TABLE IF NOT EXISTS ventas (orden INTEGER PRIMARY KEY, clave TEXT NOT NULL UNIQUE, texto TEXT NOT NULL)',
      );

      return run(database);
    } finally {
      database.close();
    }
  };

  return {
    borrar: async (clave) =>
      use((database) => {
        database.prepare('DELETE FROM ventas WHERE clave = ?').run(clave);
      }),
    exclusivo: async (tarea) =>
      afterOthers(resolve(archivo), async () => {
        // El turno es una transacción en otra base: si el programa se corta, el sistema operativo la suelta.
        const lock = await connect(`${archivo}.turno`);

        try {
          for (const start = Date.now(); ; await wait(LOCK_PAUSE_MS)) {
            try {
              lock.exec('BEGIN EXCLUSIVE');
              break;
            } catch (error) {
              if (!isBusy(error)) throw error;

              if (Date.now() - start > LOCK_WAIT_MS) {
                throw new ArcaError('VENTAS_SIN_GUARDAR', 'Otro programa está usando la cola y no la soltó.', {
                  causa: error,
                  enviado: false,
                });
              }
            }
          }

          return await tarea();
        } finally {
          lock.close();
        }
      }),
    guardar: async (clave, texto) =>
      use((database) => {
        database
          .prepare(
            'INSERT INTO ventas (clave, texto) VALUES (?, ?) ON CONFLICT (clave) DO UPDATE SET texto = excluded.texto',
          )
          .run(clave, texto);
      }),
    leer: async (clave) =>
      use((database) => {
        const texto = database.prepare('SELECT texto FROM ventas WHERE clave = ?').get(clave)?.['texto'];

        return typeof texto === 'string' ? texto : undefined;
      }),
    listar: async () =>
      use((database) =>
        database
          .prepare('SELECT clave, texto FROM ventas ORDER BY orden')
          .all()
          .map(({ clave, texto }) => ({ clave: String(clave), texto: String(texto) })),
      ),
  };
}
