import { type CopyOutcome, copyText } from '../../services/clipboard/clipboard';
import { colorize, uiSymbol } from '../../ui';

import type { ListSelectKey } from './list-select';

/** Lo que queda debajo de la lista despues de apretar la tecla: "Copiado" solo si la herramienta lo copio. */
const COPY_NOTICES: Readonly<Record<CopyOutcome, string>> = {
  copiado: 'Copiado.',
  fallo: 'No se pudo copiar: seleccioná el comando de arriba y copialo a mano.',
};

function copyNotice(outcome: CopyOutcome): string {
  return outcome === 'copiado'
    ? colorize(`${uiSymbol('check')} ${COPY_NOTICES.copiado}`, 'success')
    : colorize(COPY_NOTICES.fallo, 'warning');
}

/**
 * "c copiar el comando": pone el comando equivalente en el portapapeles (`copyText`) y dice como salio. Va en la lista
 * que esta debajo del comando, que sigue en pantalla salga como salga.
 */
export function copyCommandKey(command: () => string): ListSelectKey {
  return { action: 'copiar el comando', key: 'c', run: () => copyNotice(copyText(command())) };
}
