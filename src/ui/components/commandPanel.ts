import { withIssuerFlag } from '../../lib/shell/issuer-flag';
import { renderPanel } from '../primitives/renderPanel';
import { colorize } from '../primitives/text';

/**
 * Un comando para copiar, con el texto que lo presenta arriba: borde `command`, sin borde a la derecha, así se copia sin
 * arrastrar caracteres; el texto en `caption` y el comando pegado debajo en `code`, como los comandos de un texto y la
 * barra. Lo usan "Esto equivale a:" del asistente y cómo actualizar, con el mismo aspecto.
 */
export function commandPanel(text: string, command: string): string {
  // El borde `command` no parte ni alinea las líneas: la terminal las ajusta y el comando se copia entero.
  return renderPanel({
    borderType: 'command',
    content: [colorize(text, 'caption'), colorize(withIssuerFlag(command), 'code')],
  });
}
