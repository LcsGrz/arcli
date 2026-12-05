import { AppError } from '../../lib/errors/app-error';
import { toLocalDataAppError } from '../local-data/local-data-app-errors';
import type { LocalSaveNotice } from '../local-data/local-save.presenter';

import { clientDisplayName } from './client-rules';
import { alreadySavedNotice, type ClientSaveNotice, type EmittedClientSave } from './client-to-save';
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
    /** Al guardar el receptor (`--guardar-cliente`, CLIENTES-1 PR 5): ya estaba, o no se pudo. */
    readonly savedClientNotice?: ClientSaveNotice;
    readonly savedClientUseFailed?: unknown;
  }>,
): LocalSaveNotice[] {
  return results.flatMap(({ savedClient, savedClientCountryFailed, savedClientNotice, savedClientUseFailed }) => {
    const saving = savedClientNotice === undefined ? [] : [describeClientSave(savedClientNotice)];

    if (savedClient === undefined) {
      return saving;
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
      ...saving,
      ...notice(savedClientUseFailed, 'anotar el último uso del cliente'),
      ...notice(savedClientCountryFailed, 'guardar el nombre del país en el cliente'),
    ];
  });
}

/**
 * Lo que se avisa al guardar el receptor como cliente después del CAE (CLIENTES-1 PR 5): su documento ya estaba
 * guardado (P1: no se cambia, para eso está `clientes editar`), o no se pudo guardar. Lo emitido no cambia.
 *
 * @internal Exportado para los tests: lo usan `describeSavedClientUses` y `describeEmittedClientSave`.
 */
export function describeClientSave(notice: ClientSaveNotice): LocalSaveNotice {
  if (notice.kind === 'already-saved') {
    return {
      text: `Ya es tu cliente ${notice.name}: no se guardó de nuevo. Para cambiar sus datos: \`arcli clientes editar ${notice.ref}\`.`,
    };
  }

  const { reason, suggestion } = causeOf(notice.error);

  return { text: `No se pudo guardar el cliente (${reason}): lo emitido no cambia.${suggestion}` };
}

/**
 * "Sí, guardarlo" en el asistente (CLIENTES-1 PR 5, criterios 12 y 16): la línea de lo guardado ("Guardado: ACME S.A.
 * (acme-sa)") o, si su documento ya estaba, el aviso de P1; y los avisos de lo que falló (el guardado, el vínculo con
 * el comprobante o el último uso). Lo emitido no cambia.
 *
 * @internal Hasta que el asistente lo llame (CLIENTES-1 PR 5, parte de `interfaz`): entonces se saca la marca.
 */
export function describeEmittedClientSave(save: EmittedClientSave): {
  readonly saved?: string;
  readonly warnings: readonly string[];
} {
  const { result } = save;

  if (result.kind === 'failed') {
    return { warnings: [describeClientSave({ error: result.error, kind: 'failed' }).text] };
  }

  const name = clientDisplayName(result.client);
  const extra = (failure: unknown, what: string): string[] => {
    if (failure === undefined) {
      return [];
    }

    const { reason, suggestion } = causeOf(failure);

    return [`No se pudo ${what} (${reason}): el cliente quedó guardado.${suggestion}`];
  };
  const warnings = [
    ...extra(save.linkFailed, 'vincular el comprobante con el cliente'),
    ...extra(save.useFailed, 'anotar el último uso del cliente'),
  ];

  if (result.kind === 'already-saved') {
    return { warnings: [describeClientSave(alreadySavedNotice(result.client)).text, ...warnings] };
  }

  const alias = result.client.alias;

  return { saved: `Guardado: ${name}${alias && alias !== name ? ` (${alias})` : ''}`, warnings };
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
