import { defined } from '../../lib/objects/defined';
import type { StoredPending } from '../../modules/pending/pending-store';

import type { SqliteConnection, SqliteParameters } from './sqlite-driver';

/** Las filas de `pendientes`: qué dato de `StoredPending` va en qué columna, para leer y para escribir. */

type ColumnKind = 'flag' | 'json' | 'plain';
type ColumnField = Exclude<keyof StoredPending, 'error' | 'lote'>;

/** Un dato por columna; `error` y `lote` van en dos cada uno. */
const COLUMNS: Readonly<Record<ColumnField, readonly [column: string, kind: ColumnKind]>> = {
  atajo: ['atajo', 'plain'],
  cae: ['cae', 'plain'],
  cerradoEl: ['cerrado_el', 'plain'],
  contexto: ['contexto', 'json'],
  creadoEl: ['creado_el', 'plain'],
  entrada: ['entrada', 'json'],
  enviadoAntes: ['enviado_antes', 'flag'],
  enviadoEl: ['enviado_el', 'plain'],
  estado: ['estado', 'plain'],
  fecha: ['fecha', 'plain'],
  hallazgo: ['hallazgo', 'json'],
  huella: ['huella', 'plain'],
  id: ['id', 'plain'],
  idSolicitud: ['id_solicitud', 'plain'],
  intento: ['intento', 'plain'],
  moneda: ['moneda', 'plain'],
  motivo: ['motivo', 'plain'],
  numero: ['numero', 'plain'],
  origen: ['origen', 'plain'],
  puntoVenta: ['punto_venta', 'plain'],
  receptor: ['receptor', 'plain'],
  servicio: ['servicio', 'plain'],
  solicitud: ['solicitud', 'json'],
  tipo: ['tipo_arca', 'plain'],
  totalCentavos: ['total_centavos', 'plain'],
  vaciadoEl: ['vaciado_el', 'plain'],
  verificadoEl: ['verificado_el', 'plain'],
};
const FIELDS = Object.entries(COLUMNS) as ReadonlyArray<[ColumnField, (typeof COLUMNS)[ColumnField]]>;
const COLUMN_NAMES = [
  ...FIELDS.map(([, [column]]) => column),
  'error_codigo',
  'error_texto',
  'lote_id',
  'lote_orden',
  'version_arcli',
];

type Row = Readonly<Record<string, unknown>>;

function encode(value: unknown, kind: ColumnKind): number | string | null {
  if (value === undefined) {
    return null;
  }

  return kind === 'json' ? JSON.stringify(value) : kind === 'flag' ? Number(value) : (value as number | string);
}

function decode(value: unknown, kind: ColumnKind): unknown {
  if (value === null || value === undefined) {
    return undefined;
  }

  return kind === 'json' ? JSON.parse(String(value)) : kind === 'flag' ? value === 1 : value;
}

function parametersOf(pending: StoredPending, version: string): SqliteParameters {
  return {
    ...Object.fromEntries(FIELDS.map(([field, [column, kind]]) => [column, encode(pending[field], kind)])),
    error_codigo: pending.error?.codigo ?? null,
    error_texto: pending.error?.texto ?? null,
    lote_id: pending.lote?.id ?? null,
    lote_orden: pending.lote?.orden ?? null,
    version_arcli: version,
  };
}

function decodeRow(row: Row): StoredPending {
  const fields = Object.fromEntries(FIELDS.map(([field, [column, kind]]) => [field, decode(row[column], kind)]));
  const { error_codigo: codigo, error_texto: texto, lote_id: loteId, lote_orden: loteOrden } = row;

  return defined({
    ...fields,
    error: texto === null ? undefined : defined({ codigo: codigo ?? undefined, texto }),
    lote: loteId === null ? undefined : { id: loteId, orden: loteOrden },
  }) as unknown as StoredPending;
}

export function insertPending(connection: SqliteConnection, pending: StoredPending, version: string): void {
  connection.run(
    `INSERT INTO pendientes (${COLUMN_NAMES.join(', ')}) VALUES (${COLUMN_NAMES.map((name) => `:${name}`).join(', ')})`,
    parametersOf(pending, version),
  );
}

/** Guarda `pending` entero encima de su fila; se corre en el `BEGIN IMMEDIATE` que la leyó. */
export function updatePending(connection: SqliteConnection, pending: StoredPending, version: string): void {
  connection.run(
    `UPDATE pendientes SET ${COLUMN_NAMES.filter((name) => name !== 'id')
      .map((name) => `${name} = :${name}`)
      .join(', ')} WHERE id = :id`,
    parametersOf(pending, version),
  );
}

export function findPending(connection: SqliteConnection, id: string): StoredPending | undefined {
  const row = connection.get(`SELECT ${COLUMN_NAMES.join(', ')} FROM pendientes WHERE id = :id`, { id });

  return row === undefined ? undefined : decodeRow(row);
}

/** Con `substr` y no `LIKE`: `%` y `_` no son comodines. */
export function readPendingsByStart(connection: SqliteConnection, start: string): readonly StoredPending[] {
  return connection
    .all(`SELECT ${COLUMN_NAMES.join(', ')} FROM pendientes WHERE substr(id, 1, length(:start)) = :start`, { start })
    .map(decodeRow);
}

/** Los que tienen los datos de alguna de esas ventas (`saleKeyText`, armada igual en el SQL), sin los vaciados. */
export function readPendingsByKey(connection: SqliteConnection, keys: readonly string[]): readonly StoredPending[] {
  return connection
    .all(
      `SELECT ${COLUMN_NAMES.join(', ')} FROM pendientes WHERE vaciado_el IS NULL
        AND tipo_arca || '/' || punto_venta || '/' || moneda || '/' || total_centavos
          IN (SELECT value FROM json_each(:claves))`,
      { claves: JSON.stringify(keys) },
    )
    .map(decodeRow);
}

/** Los otros que pueden tener el mismo comprobante que `pending`: con ese CAE, o con su tipo, punto de venta y número. */
export function readRivals(
  connection: SqliteConnection,
  pending: StoredPending,
  cae: string,
): readonly StoredPending[] {
  return connection
    .all(
      `SELECT ${COLUMN_NAMES.join(', ')} FROM pendientes WHERE id <> :id AND servicio = :servicio
        AND (cae = :cae OR (tipo_arca = :tipo_arca AND punto_venta = :punto_venta AND numero = :numero))`,
      {
        cae,
        id: pending.id,
        numero: pending.numero ?? null,
        punto_venta: pending.puntoVenta,
        servicio: pending.servicio,
        tipo_arca: pending.tipo,
      },
    )
    .map(decodeRow);
}

export function readOpenPendings(connection: SqliteConnection): readonly StoredPending[] {
  return connection
    .all(`SELECT ${COLUMN_NAMES.join(', ')} FROM pendientes WHERE estado NOT IN ('emitido', 'descartado')`)
    .map(decodeRow);
}

/** Todos los que no se vaciaron. */
export function readFullPendings(connection: SqliteConnection): readonly StoredPending[] {
  return connection.all(`SELECT ${COLUMN_NAMES.join(', ')} FROM pendientes WHERE vaciado_el IS NULL`).map(decodeRow);
}
