import { formatBytes } from '../../lib/numbers/format-bytes';

/** Lo que dicen `pdf estado` y `config revisar` a quien le quedó el plugin de antes. */
export function describeOldPdfPlugin(bytes: number): string {
  return `ARCLI ya no usa el plugin de PDF que habías instalado, y ocupa ${formatBytes(bytes)}. Borralo con \`arcli pdf desinstalar\`.`;
}
