import type { ArcliDataCorrection } from '../../modules/vouchers/voucher-record-store';

import type { SqliteConnection } from './sqlite-driver';
import { SCALAR_COLUMNS, type Stored } from './voucher-record-rows';

/*
 * Corregir lo que solo tiene ARCLI de un comprobante guardado (`correctArcliData`): lo del PDF que el asistente pregunta
 * después del CAE. A diferencia de completar (`completeRecord`), pisa lo que estaba: lo indicado gana.
 */

/** Los campos de texto que se pueden corregir; los `arcli-en-wsfe` (nombre y domicilio), solo en A/B/C. */
const TEXT_FIELDS = ['condicionVenta', 'descripcion', 'receptorDomicilio', 'receptorNombre'] as const;

/** Las columnas que lee la corrección. */
const CORRECTION_COLUMNS = ['servicio', 'extras', ...TEXT_FIELDS.map((field) => columnOf(field).column)].join(', ');

function columnOf(field: (typeof TEXT_FIELDS)[number]) {
  const column = SCALAR_COLUMNS.find((candidate) => candidate.field === field);

  if (!column) {
    throw new Error(`Falta la columna de ${field}.`);
  }

  return column;
}

/** Lo que cambia: por columna, el valor nuevo (`updates`) y el evento con lo anterior (`changes`). */
interface CorrectionChanges {
  readonly changes: Record<string, { readonly anterior: unknown; readonly nuevo: unknown }>;
  readonly updates: Record<string, Stored>;
}

const parseExtras = (stored: unknown): Record<string, unknown> =>
  typeof stored === 'string' ? (JSON.parse(stored) as Record<string, unknown>) : {};

/** Qué cambia `correction` en la fila guardada; lo que ya era igual no cuenta. */
export function correctionChanges(
  row: Readonly<Record<string, unknown>>,
  correction: ArcliDataCorrection,
): CorrectionChanges {
  const changes: CorrectionChanges['changes'] = {};
  const updates: Record<string, Stored> = {};

  for (const field of TEXT_FIELDS) {
    const { column, owner } = columnOf(field);
    const value = correction[field];

    if (value === undefined || (owner === 'arcli-en-wsfe' && row.servicio !== 'wsfe')) {
      continue;
    }

    const previous = row[column] ?? null;

    if (previous !== value) {
      updates[column] = value;
      changes[column] = { anterior: previous, nuevo: value };
    }
  }

  if (correction.extras !== undefined) {
    const previous = row.extras === null || row.extras === undefined ? null : parseExtras(row.extras);
    const merged = { ...previous, ...correction.extras };

    if (JSON.stringify(merged) !== JSON.stringify(previous ?? {})) {
      updates.extras = JSON.stringify(merged);
      changes.extras = { anterior: previous, nuevo: merged };
    }
  }

  return { changes, updates };
}

/** El vigente con ese CAE, con lo que lee la corrección. Uno reemplazado no se corrige: es historial. */
export function readCorrectable(
  connection: SqliteConnection,
  cae: string,
): Readonly<Record<string, unknown>> | undefined {
  return connection.get(`SELECT ${CORRECTION_COLUMNS} FROM comprobantes WHERE cae = :cae AND reemplazado_por IS NULL`, {
    cae,
  });
}
