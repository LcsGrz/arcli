import { InputValidationError } from '../../lib/errors/app-error';
import { EXPORT_TEXT_LIMITS, type ExportTextField, exportTextFieldError } from '../catalog/export-texts';

import type { ExportVoucherInput } from './export.types';

/** Los largos maximos de los textos de la E (1642, 1651, 1661, 1665, 1770 y la tabla de campos), antes de ir a ARCA. */
export function assertExportTextLengths(input: ExportVoucherInput): void {
  for (const field of Object.keys(EXPORT_TEXT_LIMITS) as ExportTextField[]) {
    const error = exportTextFieldError(field, input[field]);

    if (error) {
      throw new InputValidationError(`${error} Acortá \`${EXPORT_TEXT_LIMITS[field].flag}\`.`);
    }
  }
}
