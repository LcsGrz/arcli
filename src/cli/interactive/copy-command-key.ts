import { withIssuerFlag } from '../../lib/shell/issuer-flag';
import { copyToClipboard } from '../../services/clipboard/clipboard';
import { colorize, uiSymbol } from '../../ui';

import type { ListSelectKey } from './list-select';

/** Lo que queda debajo de la lista despues de apretar la tecla: "Comando copiado" solo si la herramienta lo copio. */
function copyNotice(copied: boolean): string {
  return copied
    ? colorize(`${uiSymbol('check')} Comando copiado.`, 'success')
    : colorize('No se pudo copiar: seleccioná el comando de arriba y copialo a mano.', 'warning');
}

/**
 * "c copiar el comando": pone el comando equivalente en el portapapeles (`copyToClipboard`) y dice como salio. Va en
 * la lista que esta debajo del comando, que sigue en pantalla salga como salga.
 */
export function copyCommandKey(command: () => string): ListSelectKey {
  return { action: 'copiar el comando', key: 'c', run: () => copyNotice(copyToClipboard(withIssuerFlag(command()))) };
}
