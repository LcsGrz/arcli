import type { ArcliConfig } from '../config/config.schemas';

import { resolvePdfDecision } from './pdf-decision';
import { listMissingIssuerKeys } from './pdf-issuer';

/**
 * El aviso de un comprobante que pide PDF sin los datos del emisor, cuando no hay nadie que confirme la emisión y no se
 * pueden pedir. `flag`, el PDF decidido de ese comprobante. Con `pdf preguntar` y sin flag no genera y no avisa.
 */
export function missingIssuerWarning(
  config: Pick<ArcliConfig, 'cuit' | 'emisor' | 'pdf'>,
  flag: boolean | undefined,
): string | undefined {
  const missing = listMissingIssuerKeys(config);

  if (missing.length === 0 || resolvePdfDecision({ flag, interactive: false, mode: config.pdf }) !== 'generar') {
    return undefined;
  }

  return `Faltan datos del emisor para el PDF: ${missing.join(', ')}. El comprobante se emite igual, sin PDF, hasta que los cargues con \`arcli config establecer\`.`;
}
