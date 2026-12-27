import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import type { ArcliEnvironment } from '../modules/config/config.schemas';
import { resolveLocalDataFiles } from '../modules/local-data/local-data-files';
import type { PendingRequest, StoredPending } from '../modules/pending/pending-store';

/** Una fila de `pendientes.db`, también una cerrada: `PendingStore.list` muestra solo las que se ven en la cola. */
export interface PendingRow {
  readonly atajo: string | null;
  readonly cae: string | null;
  readonly contexto: StoredPending['contexto'] | null;
  readonly entrada: StoredPending['entrada'] | null;
  readonly error_codigo: string | null;
  readonly error_texto: string | null;
  readonly estado: string;
  readonly id: string;
  readonly id_solicitud: number | null;
  readonly intento: number;
  readonly lote_id: string | null;
  readonly lote_orden: number | null;
  readonly motivo: string | null;
  readonly numero: number | null;
  readonly origen: string;
  readonly punto_venta: number;
  readonly receptor: string | null;
  readonly servicio: string;
  readonly solicitud: PendingRequest | null;
  readonly tipo_arca: number;
}

export interface PendingDatabaseLocation {
  readonly cuit: string;
  readonly dataDirectory: string;
  /** Por defecto, testing. */
  readonly environment?: ArcliEnvironment;
}

export const pendingDatabaseFile = ({ cuit, dataDirectory, environment = 'testing' }: PendingDatabaseLocation) =>
  resolveLocalDataFiles(dataDirectory, cuit, environment).pending;

/**
 * Lo que hay guardado en este momento, leído del archivo sin pasar por el store: sirve también mientras ARCA (falso)
 * recibe la solicitud. Sin base, ninguna fila. No va en solo lectura: tras un corte, SQLite no podría deshacer lo que
 * quedó a medias y fallaría.
 */
export function readPendingRows(location: PendingDatabaseLocation): readonly PendingRow[] {
  const file = pendingDatabaseFile(location);

  if (!existsSync(file)) {
    return [];
  }

  const database = new DatabaseSync(file);

  try {
    const parse = (value: unknown) => (typeof value === 'string' ? (JSON.parse(value) as unknown) : null);

    return database
      .prepare('SELECT * FROM pendientes ORDER BY rowid')
      .all()
      .map(
        (row) =>
          ({
            ...row,
            contexto: parse(row.contexto),
            entrada: parse(row.entrada),
            solicitud: parse(row.solicitud),
          }) as unknown as PendingRow,
      );
  } finally {
    database.close();
  }
}
