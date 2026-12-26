import { AppError } from '../../lib/errors/app-error';
import { lowerFirst } from '../../lib/text/title-case';
import { toLocalDataAppError } from '../local-data/local-data-app-errors';
import { describeBackupFailure, type LocalSaveNotice, recoveryText } from '../local-data/local-save.presenter';

import { clientCommandRef, clientDisplayName } from './client-rules';
import type { StoredClient } from './client-store';
import type { EmittedClientSave, SaveClientSkipReason } from './client-to-save';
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

/** Lo de un resultado de la emisión que miran los avisos de los clientes guardados. */
interface SavedClientOutcome {
  readonly savedClient?: SavedClientLink;
  /** En la E, el nombre del país que no se pudo guardar en el cliente (`rememberSavedClientCountry`). */
  readonly savedClientCountryFailed?: unknown;
  /** Al guardar el receptor (`--guardar-cliente`, CLIENTES-1 PR 5): lo que pasó, con el vínculo y el último uso. */
  readonly savedClientSave?: EmittedClientSave;
  /** En un lote con `--guardar-cliente`, por qué este comprobante no guardó su receptor. */
  readonly savedClientSkipped?: SaveClientSkipReason;
  readonly savedClientUseFailed?: unknown;
  readonly savedItemsUseFailed?: unknown;
  readonly voucherKind?: { readonly shortcut: string };
  readonly voucherNumber?: number;
}

/**
 * Después del CAE, lo de los clientes guardados que no corta (CLIENTES-1 PR 3 y 5), para el panel de stderr: el último
 * uso que no se pudo anotar, el receptor que no se guardó o ya estaba, el vínculo que no quedó, y los comprobantes de un
 * lote que se saltearon. Lo emitido no cambia. Sin nada que avisar, ninguno.
 */
export function describeSavedClientUses(
  results: readonly SavedClientOutcome[],
  options: {
    /**
     * Los comprobantes salteados del lote (B): ya van en sus `avisos`. Con `--json` también en stderr; en la salida
     * humana los `avisos` se ven en el comprobante, así que no se repiten (`false`). Por defecto, sí.
     */
    readonly skipped?: boolean;
  } = {},
): LocalSaveNotice[] {
  return [
    ...results.flatMap((outcome) => describeSavedClientUse(outcome, options).map((text) => ({ text }))),
    ...describeClientsNotTried(results),
  ];
}

/**
 * Lo de `describeSavedClientUses` de un solo comprobante, sin el aviso de los que no se intentaron guardar
 * (`describeClientsNotTried`): para ir debajo de su recuadro en el resultado de un lote.
 */
export function describeSavedClientUse(
  outcome: SavedClientOutcome,
  options: { readonly skipped?: boolean } = {},
): string[] {
  const { savedClient, savedClientCountryFailed, savedClientSave, savedClientSkipped, savedClientUseFailed } = outcome;
  const { savedItemsUseFailed } = outcome;
  const prefix = voucherPrefix(outcome);
  const skipped =
    savedClientSkipped === undefined || options.skipped === false
      ? []
      : [`${prefix}${lowerFirst(describeSaveClientSkip(savedClientSkipped))}`];
  const saving = savedClientSave === undefined ? [] : describeClientSaveReport(savedClientSave);
  // Sin alias, el cliente va sin nombre: su id es un UUID que nadie reconoce.
  const name = savedClient?.alias === undefined ? '' : ` ${savedClient.alias}`;
  const notice = (failure: unknown, what: string): string[] => {
    if (failure === undefined) {
      return [];
    }

    const { reason, suggestion } = causeOf(failure);

    return [`No se pudo ${what} (${reason}): lo emitido no cambia.${suggestion}`];
  };

  return [
    ...skipped,
    ...saving,
    ...(savedClient
      ? [
          ...notice(savedClientUseFailed, `anotar el último uso del cliente${name}`),
          ...notice(savedClientCountryFailed, `guardar el nombre del país en el cliente${name}`),
        ]
      : []),
    ...notice(savedItemsUseFailed, 'anotar el último uso de los ítems guardados'),
  ];
}

/**
 * Los comprobantes con los que no se intentó guardar el receptor porque la base de clientes dejó de poder usarse, en un
 * aviso. Sin ninguno, ninguno.
 */
function describeClientsNotTried(results: readonly SavedClientOutcome[]): LocalSaveNotice[] {
  const notTried = results.filter(({ savedClientSave }) => savedClientSave?.result.kind === 'skipped').length;

  return notTried === 0
    ? []
    : [
        {
          text: `Tampoco se intentó guardar el receptor de ${notTried === 1 ? '1 comprobante más' : `${notTried} comprobantes más`}: la base de clientes sigue sin poder usarse. Lo emitido no cambia.`,
        },
      ];
}

/**
 * El receptor de este comprobante no quedó guardado o vinculado como cliente: el guardado falló, no se intentó porque
 * la base de clientes dejó de poder usarse, el comprobante no quedó guardado para vincularlo, o el vínculo falló o no
 * quedó. Es un problema en el resultado de un lote; el que se salteó a propósito (`savedClientSkipped`), ya era
 * cliente, o el último uso que no se anotó, no.
 */
export function hasSavedClientProblem(outcome: SavedClientOutcome): boolean {
  const save = outcome.savedClientSave;

  if (save === undefined) {
    return false;
  }

  return (
    save.result.kind === 'failed' ||
    save.result.kind === 'skipped' ||
    save.result.kind === 'voucher-not-saved' ||
    save.linkFailed !== undefined ||
    save.link?.linked === false
  );
}

/** `fc 43: ` en un aviso de un comprobante del lote; sin número, nada. */
function voucherPrefix({ voucherKind, voucherNumber }: SavedClientOutcome): string {
  return voucherKind && voucherNumber !== undefined ? `${voucherKind.shortcut} ${voucherNumber}: ` : '';
}

/**
 * Por qué un comprobante con `--guardar-cliente` no guardó su receptor (`SaveClientSkipReason`): va en sus
 * `avisos` y en stderr.
 */
export function describeSaveClientSkip(reason: SaveClientSkipReason): string {
  switch (reason) {
    case 'asociado':
      return 'No se guardó el receptor como cliente: es una nota sobre un comprobante asociado, y el receptor sale de ese comprobante.';
    case 'cliente':
      return 'No se guardó el receptor como cliente: ya es un cliente guardado (la clave `cliente`).';
    case 'consumidor-final':
      return 'No se guardó el receptor como cliente: es un consumidor final sin documento.';
    case 'pasaporte':
      return 'No se guardó el receptor como cliente: todavía no se guardan clientes con pasaporte.';
  }
}

/**
 * P1: el receptor ya era un cliente guardado; no se cambian sus datos, salvo el CUIT del país y el ID impositivo que le
 * faltaban.
 */
function alreadySavedText(client: StoredClient, countryCuitAdded: boolean, taxIdAdded: boolean): string {
  const name = client.alias ?? clientDisplayName(client);
  const ref = clientCommandRef(client);
  const added =
    countryCuitAdded && taxIdAdded
      ? '; se le sumaron el CUIT del país y el ID impositivo'
      : countryCuitAdded
        ? '; se le sumó el CUIT del país'
        : taxIdAdded
          ? '; se le sumó el ID impositivo'
          : '';

  return `Ya es tu cliente ${name}: no se guardó de nuevo${added}. Para cambiar sus datos: \`arcli clientes editar ${ref}\`.`;
}

/**
 * Lo que se avisa al guardar el receptor después del CAE (CLIENTES-1 PR 5), con flags o en el asistente: P1 (ya era un
 * cliente; en un lote, no si se guardó con un comprobante anterior), el guardado que falló, el comprobante que no quedó
 * guardado, y del vínculo: si falló, si no quedó (`linked: false`) o lo que pasó además en la base (la copia diaria, la
 * base repuesta). El último uso que no se pudo anotar, también. Lo emitido no cambia. `created` sin problemas y
 * `skipped` (lo cuenta `describeSavedClientUses`), ninguno.
 *
 * @internal Exportado para los tests: lo usan `describeSavedClientUses` y `describeEmittedClientSave`.
 */
export function describeClientSaveReport(save: EmittedClientSave): string[] {
  const { result } = save;

  switch (result.kind) {
    case 'failed': {
      const { reason, suggestion } = causeOf(result.error);

      return [`No se pudo guardar el cliente (${reason}): lo emitido no cambia.${suggestion}`];
    }
    case 'skipped':
      return [];
    case 'voucher-not-saved':
      return [
        'No se guardó el receptor como cliente: el comprobante no quedó guardado en esta computadora y no hay con qué vincularlo. Lo emitido no cambia.',
      ];
    case 'already-saved':
    case 'created':
      break;
  }

  const name = clientDisplayName(result.client);
  const after = (failure: unknown, what: string): string[] => {
    if (failure === undefined) {
      return [];
    }

    const { reason, suggestion } = causeOf(failure);

    return [`No se pudo ${what} (${reason}): el cliente quedó guardado.${suggestion}`];
  };
  const link = save.link;

  return [
    ...(result.kind === 'already-saved' && !save.repeated
      ? [alreadySavedText(result.client, result.countryCuitAdded === true, result.taxIdAdded === true)]
      : []),
    ...after(save.linkFailed, 'vincular el comprobante con el cliente'),
    ...(link && !link.linked
      ? [
          `No se vinculó el comprobante con ${name}: no está guardado en esta computadora o ya es de otro cliente. El cliente quedó guardado.`,
        ]
      : []),
    ...(link?.recovered ? [recoveryText(link.recovered)] : []),
    ...(link?.backupFailed ? [describeBackupFailure(link.backupFailed.reason)] : []),
    ...after(save.useFailed, 'anotar el último uso del cliente'),
  ];
}

/**
 * "Sí, guardarlo" en el asistente (CLIENTES-1 PR 5, criterios 12 y 16): la línea de lo guardado ("Guardado: ACME S.A.
 * (acme-sa)") y los avisos de `describeClientSaveReport`. Lo emitido no cambia.
 */
export function describeEmittedClientSave(save: EmittedClientSave): {
  readonly saved?: string;
  readonly warnings: readonly string[];
} {
  const { result } = save;
  const warnings = describeClientSaveReport(save);

  if (result.kind !== 'created') {
    return { warnings };
  }

  const name = clientDisplayName(result.client);
  const alias = result.client.alias;

  return { saved: `Guardado: ${name}${alias && alias !== name ? ` (${alias})` : ''}`, warnings };
}

/**
 * En el asistente, la base de clientes que no se puede leer (CLIENTES-1 PR 4): "Cliente guardado" y el menú Clientes
 * no la usan y se sigue a mano (`then`, lo que pasa ahora). Con qué hacer, si el error lo trae.
 */
export function describeUnreadableClients(error: unknown, then: string, base = 'clientes'): string {
  const { reason, suggestion } = causeOf(error);
  // `la base de clientes e ítems está dañada` → `está dañada`: la oración ya dice qué base.
  const short = reason.replace(/^la base de clientes e ítems\s+/i, '');

  // Qué hacer, en su línea: así el comando no se parte al ancho del panel.
  return `No se pudo leer la base de ${base} (${short}): ${then}.${suggestion ? `\n${suggestion.trim()}` : ''}`;
}

/**
 * En la E, `--cliente x` con la base de clientes ilegible (CLIENTES-1 PR 3, P4 a): no se sabe si `x` es un cliente
 * guardado, así que se toma como el nombre del receptor, como antes. Con qué hacer, si el error lo trae.
 */
export function describeUnreadableClientsForName(ref: string, error: unknown): string {
  const { reason, suggestion } = causeOf(error);

  return `No se pudo leer la base de clientes (${reason}): "${ref}" se toma como el nombre del receptor.${suggestion}`;
}
