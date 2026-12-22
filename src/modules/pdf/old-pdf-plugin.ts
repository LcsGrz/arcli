import { formatBytes } from '../../lib/numbers/format-bytes';

/** Lo que dicen `pdf estado` y `config revisar` a quien tiene guardada la clave `pdfNavegador`. */
export const BROWSER_KEY_NOTICE =
  'La clave "pdfNavegador" está guardada pero no se usa: ARCLI genera los PDF sin navegador. Sacala con `arcli config eliminar pdfNavegador`.';

/** Lo que dicen `pdf estado` y `config revisar` a quien le quedó el plugin de antes. */
export function describeOldPdfPlugin(bytes: number): string {
  return `ARCLI ya no usa el plugin de PDF que habías instalado, y ocupa ${formatBytes(bytes)}. Borralo con \`arcli pdf desinstalar\`.`;
}
