import type { StoredVoucherRecord } from '../../modules/vouchers/voucher-record-store';

import type { SqliteConnection } from './sqlite-driver';
import {
  CHILD_TABLES,
  type ColumnKind,
  compact,
  damaged,
  decode,
  SCALAR_COLUMNS,
  type Stored,
} from './voucher-record-rows';

/**
 * Leer comprobantes guardados de comprobantes.db v1 con su detalle (LIBRO-1): el encabezado y las tablas hijas. Uno
 * solo lee cada hija por su CAE; varios (un período del Libro IVA) leen cada hija una sola vez para todos. Qué campo va
 * en qué columna está en voucher-record-rows.ts.
 */

/** Lo que devuelve `decode` para cada clase de columna. */
interface Decoded {
  readonly bool: boolean;
  readonly int: number;
  readonly json: unknown;
  readonly text: string;
}

/** Las filas de las hijas de varios comprobantes: por tabla, por CAE, en su `orden`. */
type ChildRows = ReadonlyMap<string, ReadonlyMap<string, ReadonlyArray<Record<string, unknown>>>>;

/**
 * Lee cada tabla hija una sola vez para los comprobantes que elige `where` (una condición sobre `cae`, armada en este
 * adaptador, nunca con datos de afuera; los valores van en `parameters`).
 */
function readChildRows(connection: SqliteConnection, where: string, parameters: Record<string, Stored>): ChildRows {
  return new Map(
    CHILD_TABLES.map((table) => {
      const byCae = new Map<string, Array<Record<string, unknown>>>();
      const rows = connection.all(
        `SELECT cae, ${table.columns.map(([, column]) => column).join(', ')} FROM ${table.table}
        WHERE ${where}${table.single ? '' : ' ORDER BY cae, orden'}`,
        parameters,
      );

      for (const row of rows) {
        const list = byCae.get(String(row.cae)) ?? [];

        list.push(compact(table.columns.map(([field, column, kind]) => [field, decode(row, column, kind)])));
        byCae.set(String(row.cae), list);
      }

      return [table.table, byCae] as const;
    }),
  );
}

/** @internal Exportada para voucher-record-period.ts y voucher-record-receivers.ts. Una columna que no puede faltar: NULL o de otro tipo es dañada. */
export function decodeRequired<K extends ColumnKind>(
  row: Readonly<Record<string, unknown>>,
  column: string,
  kind: K,
  what: string,
): Decoded[K] {
  const value = decode(row, column, kind);

  if (value === undefined) {
    throw damaged(what);
  }

  return value as Decoded[K];
}

/**
 * Un comprobante guardado con su detalle, con las hijas ya leídas. Lo NULL no aparece; las listas aparecen si tienen
 * filas o si el detalle está completo (vacía es "no tiene"). Los documentos no se leen.
 */
function assembleRecord(row: Readonly<Record<string, unknown>>, childRows: ChildRows): StoredVoucherRecord {
  for (const column of ['cae', 'servicio', 'fuente', 'guardado_el', 'fecha']) {
    decodeRequired(row, column, 'text', 'Un comprobante guardado');
  }

  for (const column of ['tipo_arca', 'punto_venta', 'numero', 'total_centavos']) {
    decodeRequired(row, column, 'int', 'Un comprobante guardado');
  }

  const cae = row.cae as string;
  const complete = decode(row, 'detalle_completo', 'bool') === true;
  const extras = decode(row, 'extras', 'json');

  if (extras !== undefined && (typeof extras !== 'object' || extras === null || Array.isArray(extras))) {
    throw damaged('Los extras de un comprobante guardado');
  }

  const children = CHILD_TABLES.map((table): readonly [string, unknown] => {
    const rows = childRows.get(table.table)?.get(cae) ?? [];

    if (table.single) {
      return [table.field, rows[0]];
    }

    const applies = table.service === undefined || table.service === row.servicio;

    return [table.field, rows.length > 0 || (complete && applies) ? rows : undefined];
  });

  return compact([
    ['cae', cae],
    ['servicio', row.servicio],
    ['tipo', row.tipo_arca],
    ['puntoVenta', row.punto_venta],
    ['numero', row.numero],
    ['fuente', row.fuente],
    ['savedAt', row.guardado_el],
    ['detalleCompleto', complete ? true : undefined],
    ['extras', extras],
    ...SCALAR_COLUMNS.map(({ column, field, kind }): readonly [string, unknown] => [field, decode(row, column, kind)]),
    ...children,
  ]) as unknown as StoredVoucherRecord;
}

/** Un comprobante guardado con su detalle (una consulta por tabla hija). */
export function decodeRecord(
  connection: SqliteConnection,
  row: Readonly<Record<string, unknown>>,
): StoredVoucherRecord {
  const cae = typeof row.cae === 'string' ? row.cae : null;

  return assembleRecord(row, readChildRows(connection, 'cae = :cae', { cae }));
}

/**
 * Varios comprobantes guardados con su detalle, leyendo cada tabla hija una sola vez (no una por comprobante): `where`
 * elige en las hijas los mismos CAE que `rows`, como en `readChildRows`.
 */
export function decodeRecords(
  connection: SqliteConnection,
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  where: string,
  parameters: Record<string, Stored>,
): StoredVoucherRecord[] {
  if (rows.length === 0) {
    return [];
  }

  const childRows = readChildRows(connection, where, parameters);

  return rows.map((row) => assembleRecord(row, childRows));
}
