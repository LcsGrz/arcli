/** "Revisar un CUIT": solo cómo está escrito, con el mismo control que ARCLI. */
import { parseCuit } from '../../../../../src/lib/identity/cuit';
import { formatCuit } from '../../../../../src/lib/identity/format-cuit';

import type { ToolResult } from './result';

const LINK = { href: 'mas/consultas/#datos-de-un-cuit', text: 'Ver de quién es un CUIT con ARCLI' };

export function cuitResult(raw: string): ToolResult {
  const parsed = parseCuit(raw);

  if (!parsed.ok) {
    const reason = parsed.reason.charAt(0).toUpperCase() + parsed.reason.slice(1);

    return { text: `${reason}.`, title: 'Ese CUIT está mal escrito', tone: 'aviso' };
  }

  return {
    command: `arcli padron ${parsed.value}`,
    link: LINK,
    text: 'No le preguntamos a ARCA: no sabemos si existe, de quién es ni si está activo. Eso lo ves con ARCLI y tu certificado.',
    title: `${formatCuit(parsed.value)} está bien escrito`,
    tone: 'bien',
  };
}
