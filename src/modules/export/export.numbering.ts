import { InputValidationError } from '../../lib/errors/app-error';
import { isPositiveInteger, POSITIVE_INTEGER_REASON } from '../../lib/numbers/strict-integer';
import { INVALID_POINT_OF_SALE_MESSAGE } from '../billing/billing.schemas';
import { MAX_EXPORT_POINT_OF_SALE } from '../catalog/export-values';
import { type ArcliConfig, MISSING_POINT_OF_SALE_MESSAGE } from '../config/config.schemas';

type ExportConfig = Pick<ArcliConfig, 'puntoVentaPorDefecto'>;

/** 1510 (WSFEX v3.1.0): el punto de venta de la E va de 1 a 99.998. */
export function exportPointOfSaleLimitProblem(label: string, pointOfSale: number): string | undefined {
  return pointOfSale > MAX_EXPORT_POINT_OF_SALE
    ? `${label} de la E va de 1 a ${MAX_EXPORT_POINT_OF_SALE}: ARCA rechaza ${pointOfSale} (error 1510).`
    : undefined;
}

/** El punto de venta del asociado de una nota E, igual en la entrada y en la pregunta del asistente. */
export const EXPORT_ASSOCIATED_POINT_OF_SALE_LABEL = 'El punto de venta del comprobante asociado';

export function assertExportPointOfSaleRange(pointOfSale: number, label: string): void {
  const problem = exportPointOfSaleLimitProblem(label, pointOfSale);

  if (problem) {
    throw new InputValidationError(problem);
  }
}

export function resolveExportPointOfSale(value: number | undefined, config: ExportConfig): number {
  const pointOfSale = value ?? config.puntoVentaPorDefecto;

  if (pointOfSale === undefined) {
    throw new InputValidationError(MISSING_POINT_OF_SALE_MESSAGE);
  }

  if (!isPositiveInteger(pointOfSale)) {
    throw new InputValidationError(INVALID_POINT_OF_SALE_MESSAGE);
  }

  assertExportPointOfSaleRange(pointOfSale, 'El punto de venta');

  return pointOfSale;
}

/**
 * Numero del comprobante o de la solicitud: el indicado por el usuario o el que sigue al ultimo de ARCA, hasta `max`
 * (el comprobante, 99.999.999 por la 1520; la solicitud, 15 digitos).
 */
export function resolveExportNumber(options: {
  /** El control de ARCA que fija el tope, si el manual lo da. */
  readonly code?: number;
  readonly label: string;
  readonly last: number;
  readonly max: number;
  readonly provided?: number;
}): number {
  const value = options.provided ?? (Number.isFinite(options.last) ? options.last : 0) + 1;

  if (options.provided !== undefined && !isPositiveInteger(options.provided)) {
    throw new InputValidationError(`${options.label} ${POSITIVE_INTEGER_REASON}.`);
  }

  if (value > options.max) {
    throw new InputValidationError(
      `${options.label} supera el máximo de ARCA (${options.max})${options.code === undefined ? '' : ` y ARCA lo rechaza (error ${options.code})`}.`,
    );
  }

  return value;
}
