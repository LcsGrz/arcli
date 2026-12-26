import { InputValidationError } from '../../lib/errors/app-error';
import { spreadsheetTemplate } from '../../modules/billing/billing.spreadsheet';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalOutput } from '../../ui';
import { isCsvPath } from '../billing-file';
import { writeLocalDataNotices } from '../local-records';
import { leftoverNotices, writeNewExport } from '../period-vouchers-run';
import { formatSpreadsheetCreated } from '../spreadsheet-output';

export function createSpreadsheet(path: string, replace: boolean): void {
  if (!isCsvPath(path)) {
    throw new InputValidationError(`La planilla "${path}" tiene que terminar en .csv.`);
  }

  const written = writeNewExport(path, spreadsheetTemplate(systemClock.now()), replace);

  writeTerminalOutput(formatSpreadsheetCreated(written.path));
  writeLocalDataNotices(leftoverNotices(written.leftovers));
}
