import { formatArgentineAmount } from '../../lib/numbers/argentine-amount';
import { toArcaText } from '../../lib/text/arca-rewrite';

/** Largo maximo de la descripcion del item (1770, WSFEX v3.1.0). */
export const MAX_EXPORT_ITEM_DESCRIPTION_LENGTH = 4000;

/** Cantidad de caracteres como los cuenta ARCA, no unidades UTF-16: un emoji es uno. */
function textLength(value: string): number {
  return [...value].length;
}

/** El error de un texto mas largo que lo que acepta ARCA, o `undefined` si entra. Cuenta lo que se manda. */
export function exportTextLengthError(options: {
  readonly code?: number;
  readonly label: string;
  readonly max: number;
  readonly value: string | undefined;
}): string | undefined {
  const length = textLength(toArcaText(options.value ?? '').trim());

  if (length <= options.max) {
    return undefined;
  }

  return `${options.label} no puede tener más de ${formatArgentineAmount(options.max)} caracteres y tiene ${formatArgentineAmount(length)}: ARCA lo rechaza${options.code === undefined ? '' : ` (error ${options.code})`}.`;
}

/**
 * Los textos de la E con su largo maximo en WSFEX v3.1.0: el codigo de control, si el manual lo da, y el flag.
 */
export const EXPORT_TEXT_LIMITS = {
  clientAddress: { code: 1661, flag: '--receptor-domicilio', label: 'El domicilio del cliente', max: 300 },
  clientName: { code: 1651, flag: '--receptor-nombre', label: 'El nombre del cliente', max: 200 },
  // Tabla de campos: `ID_impositivo` String (C50), sin codigo de control.
  clientTaxId: { code: undefined, flag: '--id-impositivo', label: 'El ID impositivo del cliente', max: 50 },
  commercialObservations: {
    code: 1665,
    flag: '--obs-comerciales',
    label: 'Las observaciones comerciales',
    max: 4000,
  },
  // Sin `--item`, la descripcion es el `Pro_ds` del unico renglon.
  description: { code: 1770, flag: '--descripcion', label: 'La descripción', max: MAX_EXPORT_ITEM_DESCRIPTION_LENGTH },
  incotermDescription: { code: 1642, flag: '--incoterms-desc', label: 'La descripción del incoterm', max: 20 },
  observations: { code: 1665, flag: '--observaciones', label: 'Las observaciones', max: 1000 },
  // Tabla de campos: `Forma_pago` String (C50), sin codigo de control.
  paymentTerms: { code: undefined, flag: '--forma-pago', label: 'La forma de pago', max: 50 },
} as const;

export type ExportTextField = keyof typeof EXPORT_TEXT_LIMITS;

/** El error de largo de un texto de la E, para el CLI y el asistente; `undefined` si entra. */
export function exportTextFieldError(field: ExportTextField, value: string | undefined): string | undefined {
  const limit = EXPORT_TEXT_LIMITS[field];

  return exportTextLengthError({ code: limit.code, label: limit.label, max: limit.max, value });
}
