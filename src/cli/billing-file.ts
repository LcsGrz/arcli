import { InputValidationError } from '../lib/errors/app-error';
import {
  type BillingSpreadsheet,
  ignoredColumnsNotice,
  notCsvError,
  readBillingSpreadsheet,
} from '../modules/billing/billing.spreadsheet';
import type { VoucherShortcut } from '../modules/catalog/voucher-kind.types';
import { readInputBytes } from '../services/files/read-input-bytes';
import { readJsonFile } from '../services/files/read-json-file';

/** Lo de `--cargar`, sin validar. */
export interface BillingFile {
  /** Un aviso de la planilla, para mostrar una vez. */
  readonly notice?: string;
  /** El "hoy" con el que se leyó: lo que sigue usa el mismo. */
  readonly now?: Date;
  /** La fila de cada comprobante, si es una planilla. */
  readonly rows?: BillingSpreadsheet['rows'];
  readonly source: unknown;
}

/** Los comprobantes que se cargan desde una planilla. */
const SPREADSHEET_SHORTCUTS: readonly VoucherShortcut[] = ['fa', 'fb', 'fc'];

const isSpreadsheetPath = (path: string): boolean => /\.(?:csv|xlsx?|ods|numbers)$/i.test(path);

export const isCsvPath = (path: string): boolean => /\.csv$/i.test(path);

/** El error de una planilla en un comprobante que no se carga desde una. */
export function assertSpreadsheetApplies(path: string, shortcut: string): void {
  if (isSpreadsheetPath(path) && !SPREADSHEET_SHORTCUTS.some((allowed) => allowed === shortcut)) {
    throw new InputValidationError(
      'La planilla sirve para facturas A, B y C (`fa`, `fb` y `fc`).',
      undefined,
      'Los demás comprobantes se cargan desde un JSON.',
    );
  }
}

/** El archivo de `--cargar` de A, B y C, del comando y del asistente: un JSON o, en una factura, una planilla CSV. */
export function readBillingFile(path: string, shortcut: VoucherShortcut, now: Date): BillingFile {
  assertSpreadsheetApplies(path, shortcut);

  if (!isSpreadsheetPath(path)) {
    return { now, source: readJsonFile<unknown>(path) };
  }

  if (!isCsvPath(path)) {
    throw notCsvError();
  }

  const { ignoredColumns, rows, source } = readBillingSpreadsheet(readInputBytes(path), now);

  return { now, rows, source, ...(ignoredColumns.length > 0 && { notice: ignoredColumnsNotice(ignoredColumns) }) };
}
