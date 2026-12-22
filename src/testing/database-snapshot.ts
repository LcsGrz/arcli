import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect } from 'vitest';

type Row = Readonly<Record<string, unknown>>;

/** Todas las filas de todas las tablas de una base, leídas del archivo sin pasar por ARCLI. */
export type DatabaseSnapshot = Readonly<Record<string, readonly Row[]>>;

/** Sin la base, `null`: no haberla creado también es no haber escrito. */
export function databaseSnapshot(file: string): DatabaseSnapshot | null {
  if (!existsSync(file)) {
    return null;
  }

  const database = new DatabaseSync(file, { readOnly: true, timeout: 5000 });

  try {
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all();

    return Object.fromEntries(
      tables.map(({ name }) => [
        String(name),
        database
          .prepare(`SELECT * FROM "${String(name)}"`)
          .all()
          .map((row) => ({ ...row })),
      ]),
    );
  } finally {
    database.close();
  }
}

/** Cuándo y con qué versión se tocó la fila: cambian al completarla. */
const BOOKKEEPING = new Set(['actualizado_el', 'esquema_actualizado', 'version_arcli_actualizado']);
/** Lo que cuelga de un comprobante: puede haber filas nuevas, pero ninguna de antes cambia ni se va. */
const CHILD_TABLES = [
  'alicuotas_iva',
  'asociados',
  'documentos',
  'eventos',
  'exportacion',
  'items',
  'opcionales',
  'permisos',
  'tributos',
];

/** Cada dato que ya estaba en comprobantes.db sigue igual; lo que estaba vacío puede haberse llenado. */
export function expectNothingLost(before: DatabaseSnapshot | null, after: DatabaseSnapshot | null): void {
  const rowsAfter = new Map((after?.comprobantes ?? []).map((row) => [row.cae, row]));

  for (const row of before?.comprobantes ?? []) {
    const known = Object.entries(row).filter(([column, value]) => value !== null && !BOOKKEEPING.has(column));

    expect(rowsAfter.get(row.cae), `cambió lo guardado con el CAE ${String(row.cae)}`).toMatchObject(
      Object.fromEntries(known),
    );
    // Quedar reemplazado no es completarse.
    expect(rowsAfter.get(row.cae)?.reemplazado_por).toBe(row.reemplazado_por);
  }

  for (const table of CHILD_TABLES) {
    const rows = before?.[table] ?? [];

    expect(
      rows.filter((row) => !(after?.[table] ?? []).some((other) => JSON.stringify(other) === JSON.stringify(row))),
      `cambiaron filas de ${table}`,
    ).toEqual([]);
  }
}
