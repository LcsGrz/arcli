import { type BatchRows, ofPlace, placeList } from '../../lib/text/batch-place';
import { upperFirst } from '../../lib/text/title-case';
import { BatchValidationError } from '../billing/billing.batch';
import type { ArcliEnvironment } from '../config/config.schemas';
import { BatchEmissionError } from '../emission/batch.errors';
import { reasonText } from '../local-data/local-save.presenter';

import { listCommand, RETRY_SENDS_NO_EMAIL, retryCommand, shortId } from './pending-commands';
import type { LeftPendings } from './unsent';

/** Lo que se dice al dejar pendiente lo que no se llegó a mandar. `isBatch`: cada uno se nombra por su lugar. */
interface LeftScope {
  readonly environment: ArcliEnvironment;
  readonly isBatch: boolean;
  /** La fila de cada lugar, si vino de una planilla. */
  readonly rows?: BatchRows;
}

const places = (items: ReadonlyArray<{ readonly index: number }>, rows: BatchRows) =>
  placeList(
    items.map(({ index }) => index),
    rows,
  );

/** Los que quedaron, o `undefined`. Uno solo, con su id. */
export function savedPendingsText(
  { saved }: LeftPendings,
  { environment, isBatch, rows }: LeftScope,
): string | undefined {
  const [first] = saved;

  if (!first) {
    return undefined;
  }

  const id = shortId(first);
  const list = listCommand(environment);
  const note = saved.some(({ withEmail }) => withEmail) ? ` ${RETRY_SENDS_NO_EMAIL}` : '';

  if (saved.length > 1) {
    return `Quedaron pendientes en esta computadora ${places(saved, rows)}: no están emitidos y no hace falta cargarlos de nuevo. Los ves con ${list} y, cuando ARCA conteste, los emitís con ${retryCommand(environment)}.${note}`;
  }

  return `Quedó pendiente en esta computadora${isBatch ? ` el ${ofPlace(first.index, rows)}` : ''} (${id}): no está emitido y no hace falta cargarlo de nuevo. Lo ves con ${list} y, cuando ARCA conteste, lo emitís con ${retryCommand(environment, id)}.${note}`;
}

/** Los que no se pudieron guardar y por qué, o `undefined`. */
export function notSavedPendingsText({ notSaved }: LeftPendings, { isBatch, rows }: LeftScope): string | undefined {
  const [first] = notSaved;

  if (!first) {
    return undefined;
  }

  const plural = notSaved.length > 1;
  const subject = `No ${plural ? 'quedaron pendientes' : 'quedó pendiente'}${isBatch ? ` ${plural ? places(notSaved, rows) : `el ${ofPlace(first.index, rows)}`}` : ''}`;

  return `${subject}: ${reasonText(first.reason)}. Cuando ARCA conteste, ${plural ? 'cargalos' : 'cargalo'} de nuevo.`;
}

/**
 * Los del lote que no quedaron ni se intentó guardar, y hay que volver a cargar sin los demás: con `BatchValidationError`,
 * los que tienen errores; con `BatchEmissionError`, los sin procesar que no se iban a emitir.
 */
export function leftOutText(error: unknown, { notSaved, saved }: LeftPendings, rows?: BatchRows): string | undefined {
  const mustFix = error instanceof BatchValidationError;
  const candidates = mustFix
    ? error.errors.filter(({ unanswered }) => unanswered === undefined).map(({ index }) => index)
    : error instanceof BatchEmissionError
      ? error.details.sinProcesar
      : [];
  const handled = new Set([...saved, ...notSaved].map(({ index }) => index));
  const indexes = candidates.filter((index) => !handled.has(index));

  const [first] = indexes;

  // Sin ninguno guardado, la sugerencia de siempre ya dice qué hacer.
  if (saved.length === 0 || first === undefined) {
    return undefined;
  }

  const which = placeList(indexes, rows);
  const plural = indexes.length > 1;

  if (mustFix) {
    return plural
      ? `Corregí ${which}, y cargalos de nuevo sin los que quedaron pendientes.`
      : `Corregí el ${ofPlace(first, rows)} y cargalo de nuevo, sin los que quedaron pendientes.`;
  }

  return plural
    ? `${upperFirst(which)} no quedaron pendientes: cargalos de nuevo, sin los demás.`
    : `El ${ofPlace(first, rows)} no quedó pendiente: cargalo de nuevo, sin los demás.`;
}
