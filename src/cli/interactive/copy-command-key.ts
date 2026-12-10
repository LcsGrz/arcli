import { type CopyOutcome, copyText } from '../../services/clipboard/clipboard';
import { colorize, uiSymbol } from '../../ui';

import type { ListSelectKey } from './list-select';

/**
 * Lo que queda debajo de la lista despues de apretar la tecla. Por SSH (OSC 52) la terminal no contesta si lo copio:
 * no se dice "Copiado", se dice que se pidio y que el comando sigue arriba por si no llego.
 *
 * @internal Exportado para los tests.
 */
export const COPY_NOTICES: Readonly<Record<CopyOutcome, string>> = {
  copiado: 'Copiado.',
  enviado: 'Se lo pedimos a tu terminal: si al pegar no aparece, copialo de arriba.',
  fallo: 'No se pudo copiar: seleccioná el comando de arriba y copialo a mano.',
};

function copyNotice(outcome: CopyOutcome): string {
  if (outcome === 'copiado') {
    return colorize(`${uiSymbol('check')} ${COPY_NOTICES.copiado}`, 'success');
  }

  return colorize(COPY_NOTICES[outcome], 'warning');
}

/**
 * "c copiar el comando": pone el comando equivalente en el portapapeles (`copyText`) y dice como salio. Va en la lista
 * que esta debajo del comando, que sigue en pantalla salga como salga.
 */
export function copyCommandKey(command: () => string): ListSelectKey {
  return { action: 'copiar el comando', key: 'c', run: () => copyNotice(copyText(command())) };
}
