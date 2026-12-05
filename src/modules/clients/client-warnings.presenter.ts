import { AppError } from '../../lib/errors/app-error';
import { toLocalDataAppError } from '../local-data/local-data-app-errors';
import type { LocalSaveNotice } from '../local-data/local-save.presenter';

import type { SavedClientLink } from './saved-client';

/**
 * Los avisos de los clientes guardados que no cortan, en texto y sin `ui`: los de `arcli clientes` (CLIENTES-1 PR 2,
 * `showClient`) y los de facturar a un cliente guardado (PR 3).
 */

/** La causa de un error en minúscula y sin el punto (para ir entre paréntesis, como `localDataProblemText`) y qué hacer. */
function causeOf(error: unknown): { readonly reason: string; readonly suggestion: string } {
  const known = toLocalDataAppError(error, 'read');
  const text = known instanceof Error ? known.message.replace(/\.$/, '') : String(known);

  return {
    reason: `${text.charAt(0).toLowerCase()}${text.slice(1)}`,
    suggestion: known instanceof AppError && known.suggestion ? ` ${known.suggestion}` : '',
  };
}

/**
 * La base de comprobantes no se pudo leer en `clientes ver`: la ficha sale igual, sin sus últimos comprobantes. Con
 * qué hacer, si el error lo trae (el `LOCAL_DATA_ERROR` que arma quien llama lleva el comando con la base).
 */
export function describeClientVouchersFailure(error: unknown): string {
  const known = toLocalDataAppError(error, 'read');
  // El mensaje ya dice qué base (`La base de comprobantes de testing está dañada.`), sin el error entre paréntesis.
  const message = known instanceof Error ? known.message.trim() : String(known);
  const reason = /[.!?]$/.test(message) ? message : `${message}.`;
  const suggestion = known instanceof AppError && known.suggestion ? ` ${known.suggestion}` : '';

  return `${reason} La ficha sale sin sus últimos comprobantes.${suggestion}`;
}

/**
 * Después del CAE no se pudo anotar el último uso de los clientes guardados (CLIENTES-1 PR 3): lo emitido no cambia.
 * Para el panel de stderr, nunca para el `--json` (la emisión sale igual). Sin fallas, ninguno.
 */
export function describeSavedClientUses(
  results: ReadonlyArray<{
    readonly savedClient?: SavedClientLink;
    /** En la E, el nombre del país que no se pudo guardar en el cliente (`rememberSavedClientCountry`). */
    readonly savedClientCountryFailed?: unknown;
    readonly savedClientUseFailed?: unknown;
  }>,
): LocalSaveNotice[] {
  return results.flatMap(({ savedClient, savedClientCountryFailed, savedClientUseFailed }) => {
    if (savedClient === undefined) {
      return [];
    }

    const name = savedClient.alias ?? savedClient.id;
    const notice = (failure: unknown, what: string): LocalSaveNotice[] => {
      if (failure === undefined) {
        return [];
      }

      const { reason, suggestion } = causeOf(failure);

      return [{ text: `No se pudo ${what} ${name} (${reason}): lo emitido no cambia.${suggestion}` }];
    };

    return [
      ...notice(savedClientUseFailed, 'anotar el último uso del cliente'),
      ...notice(savedClientCountryFailed, 'guardar el nombre del país en el cliente'),
    ];
  });
}

/**
 * En el asistente, la base de clientes que no se puede leer (CLIENTES-1 PR 4): "Cliente guardado…" y el menú Clientes
 * no la usan y se sigue a mano (`then`, lo que pasa ahora). Con qué hacer, si el error lo trae.
 */
export function describeUnreadableClients(error: unknown, then: string): string {
  const { reason, suggestion } = causeOf(error);
  // `la base de clientes está dañada` → `está dañada`: la oración ya dice qué base.
  const short = reason.replace(/^la base de clientes\s+/i, '');

  // Qué hacer, en su línea: así el comando no se parte al ancho del panel.
  return `No se pudo leer la base de clientes (${short}): ${then}.${suggestion ? `\n${suggestion.trim()}` : ''}`;
}

/**
 * En la E, `--cliente x` con la base de clientes ilegible (CLIENTES-1 PR 3, P4 a): no se sabe si `x` es un cliente
 * guardado, así que se toma como el nombre del receptor, como antes. Con qué hacer, si el error lo trae.
 */
export function describeUnreadableClientsForName(ref: string, error: unknown): string {
  const { reason, suggestion } = causeOf(error);

  return `No se pudo leer la base de clientes (${reason}): "${ref}" se toma como el nombre del receptor.${suggestion}`;
}
