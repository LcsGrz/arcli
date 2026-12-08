/**
 * La descripción del comprobante en el PDF de A, B y C (`--descripcion`, `descripcion` de `--cargar`): lo que dice el
 * PDF sin ella y su largo. ARCA no la recibe: solo va al PDF y a lo guardado en esta computadora.
 */

/** Lo que dice el PDF sin `--descripcion`. */
export const DEFAULT_PDF_DESCRIPTION = 'Según detalle';

/** El largo máximo de `--descripcion` (`pdfDescription` de `billingCommandSchema`). */
export const PDF_DESCRIPTION_MAX = 200;

/** El error de una descripción más larga que `PDF_DESCRIPTION_MAX`, para las preguntas del asistente; si entra, nada. */
export function pdfDescriptionError(value: string): string | undefined {
  return value.trim().length > PDF_DESCRIPTION_MAX
    ? `La descripción puede tener hasta ${PDF_DESCRIPTION_MAX} caracteres.`
    : undefined;
}
