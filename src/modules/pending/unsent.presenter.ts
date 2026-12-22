import { joinWithAnd } from '../../lib/text/join-with-and';
import { formatIndexRuns } from '../billing/billing.batch';
import type { ArcliEnvironment } from '../config/config.schemas';
import { reasonText } from '../local-data/local-save.presenter';

import { SHORT_ID_LENGTH } from './pendings.presenter';
import type { LeftPendings } from './unsent';

/** Lo que se dice al dejar pendiente lo que no se llegó a mandar. `isBatch`: cada uno se nombra por su lugar. */
interface LeftScope {
  readonly environment: ArcliEnvironment;
  readonly isBatch: boolean;
}

const places = (items: ReadonlyArray<{ readonly index: number }>) =>
  joinWithAnd(formatIndexRuns(items.map(({ index }) => index)));

/** Los que quedaron, o `undefined`. Uno solo, con su id. */
export function savedPendingsText({ saved }: LeftPendings, { environment, isBatch }: LeftScope): string | undefined {
  const [first] = saved;

  if (!first) {
    return undefined;
  }

  const id = `(${first.id.slice(0, SHORT_ID_LENGTH)})`;
  const command = `\`arcli pendientes --${environment}\``;

  if (saved.length > 1) {
    return `Quedaron pendientes en esta computadora ${places(saved)}: no están emitidos y no hace falta cargarlos de nuevo. Los ves con ${command}.`;
  }

  return `Quedó pendiente en esta computadora${isBatch ? ` el ${places(saved)}` : ''} ${id}: no está emitido y no hace falta cargarlo de nuevo. Lo ves con ${command}.`;
}

/** Los que no se pudieron guardar y por qué, o `undefined`. */
export function notSavedPendingsText({ notSaved }: LeftPendings, { isBatch }: LeftScope): string | undefined {
  const [first] = notSaved;

  if (!first) {
    return undefined;
  }

  const plural = notSaved.length > 1;
  const subject = `No ${plural ? 'quedaron pendientes' : 'quedó pendiente'}${isBatch ? ` ${plural ? '' : 'el '}${places(notSaved)}` : ''}`;

  return `${subject}: ${reasonText(first.reason)}. Cuando ARCA conteste, ${plural ? 'cargalos' : 'cargalo'} de nuevo.`;
}
