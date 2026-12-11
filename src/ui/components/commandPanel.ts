import { renderPanel } from '../primitives/renderPanel';
import { bold, colorize } from '../primitives/text';

/** Cómo se lee el texto que acompaña al comando. */
export interface CommandPanelOptions {
  /**
   * El texto dice qué hacer con el comando (cómo actualizar), en vez de rotularlo ("Esto equivale a:"): va sin atenuar,
   * con una línea en blanco antes del comando, y el comando en negrita.
   */
  readonly instruction?: boolean;
}

/**
 * Un comando para copiar, con el texto que lo presenta arriba: borde `command`, sin borde a la derecha, así se copia sin
 * arrastrar caracteres, y el comando en `info`. Lo usan "Esto equivale a:" del asistente y cómo actualizar.
 */
export function commandPanel(text: string, command: string, { instruction = false }: CommandPanelOptions = {}): string {
  const content = instruction
    ? [text, '', bold(colorize(command, 'info'))]
    : [colorize(text, 'muted'), colorize(command, 'info')];

  // El borde `command` no parte ni alinea las líneas: la terminal las ajusta y el comando se copia entero.
  return renderPanel({ borderType: 'command', content, preserveBlankLines: instruction });
}
