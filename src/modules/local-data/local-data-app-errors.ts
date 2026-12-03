import { AppError } from '../../lib/errors/app-error';
import { maskPath } from '../../lib/paths/mask-path';

import { backupsCommandFor, restoreCommandFor } from './local-data-commands';
import { LocalDataError, type LocalDataErrorReason } from './local-data-error';
import type { LocalDatabaseRef } from './local-data-status';
import { serializeLocalDataReason } from './local-save.presenter';

/*
 * Los errores de los comandos `datos` y de Configuración > Datos locales (DATOS-1, P3 del diseño de LIBRO-1):
 * `LOCAL_DATA_ERROR`, con el motivo en `details.motivo` (en castellano, como `guardadoLocal.motivo`), y
 * `LOCAL_DATA_RESTORE_CONFIRMATION`, como `CERTIFICATE_REPLACE_CONFIRMATION`. Los avisos al emitir no usan código
 * (local-save.presenter.ts): no son errores.
 */

/** El `detalles.motivo` de una copia que no está en la lista de su base. */
const NOT_FOUND_REASON = 'no-existe';

/** Qué se estaba haciendo: mirar las bases (`datos`, `datos copias`) o restaurar una copia. */
export type LocalDataOperation = 'read' | 'restore';

const NOTHING_TOUCHED = 'no se restauró nada';
const CLOSE_OTHERS = 'Cerrá los otros ARCLI (y lo que tenga abierta la base) y probá de nuevo.';
const CHECK_PERMISSIONS = 'Revisá los permisos de la carpeta de datos.';

interface FailureText {
  readonly message: string;
  readonly suggestion?: string;
}

/** De quién no es una base o una copia que no corresponde: clientes.db no tiene entorno. */
function mismatchText(database: LocalDatabaseRef | undefined): string {
  return database?.base === 'clientes'
    ? 'es de otro CUIT o no es una base de clientes'
    : 'es de otro CUIT, de otro entorno o no es una base de comprobantes';
}

/**
 * Qué se dice de cada motivo. Al restaurar, `damaged`, `mismatch`, `newer-version` y `unavailable` son de la copia (la
 * base actual se aparta igual, sana o dañada); al mirar, de la base. Con la base, las sugerencias llevan su comando
 * completo (`--clientes` o el entorno).
 */
function failureText(
  reason: LocalDataErrorReason,
  operation: LocalDataOperation,
  database?: LocalDatabaseRef,
): FailureText {
  const restoring = operation === 'restore';
  const subject = restoring ? 'La copia' : 'La base';
  const outcome = restoring ? `: ${NOTHING_TOUCHED}` : '';
  const listCommand = database === undefined ? '`arcli datos copias`' : backupsCommandFor(database);
  const otherCopy = `Elegí otra con ${listCommand}.`;
  const backToCopy =
    database === undefined
      ? `Mirá las copias con ${listCommand}.`
      : `Volvé a la última copia con ${restoreCommandFor(database)}.`;

  switch (reason) {
    case 'damaged':
      return { message: `${subject} está dañada${outcome}.`, suggestion: restoring ? otherCopy : backToCopy };
    case 'mismatch':
      return {
        message: `${subject} ${mismatchText(database)}${outcome}.`,
        suggestion: restoring ? otherCopy : backToCopy,
      };
    case 'newer-version':
      return {
        message: `${subject} la escribió un ARCLI más nuevo${outcome}.`,
        suggestion: 'Actualizá ARCLI para usarla.',
      };
    case 'locked':
      return { message: `La base la está usando otro ARCLI${outcome}.`, suggestion: CLOSE_OTHERS };
    case 'read-only':
      return { message: `No se puede escribir en la carpeta de datos${outcome}.`, suggestion: CHECK_PERMISSIONS };
    case 'disk-full':
      return { message: `No hay lugar en el disco${outcome}.`, suggestion: 'Liberá espacio y probá de nuevo.' };
    case 'path-too-long':
      return { message: `La ruta de la carpeta de datos es demasiado larga para Windows${outcome}.` };
    case 'unavailable':
      return restoring
        ? {
            message: `No se pudo abrir la copia (puede que ya no esté) o la carpeta de datos${outcome}.`,
            suggestion: `Mirá cuáles hay con ${listCommand}.`,
          }
        : { message: 'No se pudo abrir la base o su carpeta.', suggestion: CHECK_PERMISSIONS };
  }
}

/**
 * Lo que se dice de una base que no se pudo leer, sin el punto final (`la base está dañada`) y qué hacer: el panel de
 * `arcli datos` la muestra en vez de cortar (decidido el 2/12). Las que se arreglan volviendo a una copia (dañada, de
 * otra base) no llevan sugerencia: la arma el panel con la base.
 */
export function localDataProblemText(
  reason: LocalDataErrorReason,
  database: LocalDatabaseRef,
): {
  readonly reason: string;
  readonly suggestion?: string;
} {
  const { message, suggestion } = failureText(reason, 'read', database);
  const text = message.replace(/\.$/, '');
  const restorable = reason === 'damaged' || reason === 'mismatch';

  return {
    reason: `${text.charAt(0).toLowerCase()}${text.slice(1)}`,
    ...(restorable || suggestion === undefined ? {} : { suggestion }),
  };
}

/**
 * Un `LocalDataError` como `LOCAL_DATA_ERROR`, con la causa original. `details.motivo` va con el vocabulario de
 * `guardadoLocal.motivo` y de `problema` en `arcli datos` (`danada`, `base-tomada`, …; decidido el 2/12).
 */
function localDataAppError(
  error: LocalDataError,
  operation: LocalDataOperation,
  database?: LocalDatabaseRef,
): AppError {
  const { message, suggestion } = failureText(error.reason, operation, database);

  return new AppError(message, {
    cause: error,
    code: 'LOCAL_DATA_ERROR',
    details: { motivo: serializeLocalDataReason(error.reason) },
    suggestion,
  });
}

/**
 * Un `LocalDataError` pasa a `LOCAL_DATA_ERROR`; cualquier otro error sale como vino. Con la base, las sugerencias
 * llevan su comando completo.
 */
export function toLocalDataAppError(
  error: unknown,
  operation: LocalDataOperation,
  database?: LocalDatabaseRef,
): unknown {
  return error instanceof LocalDataError ? localDataAppError(error, operation, database) : error;
}

/** Lo pedido como se muestra: una ruta, enmascarada (no deja la carpeta del usuario en el mensaje). */
function requestedText(requested: string): string {
  return /[\\/]/.test(requested) ? maskPath(requested) : requested;
}

/**
 * La copia pedida no está entre las de esa base (un nombre que no está, una ruta, `ultima` sin copias):
 * `LOCAL_DATA_ERROR` con motivo `no-existe`. Restaurar es solo por nombre de copia (decidido el 1/12).
 */
export function localBackupNotFoundError(requested: string, database: LocalDatabaseRef): AppError {
  return new AppError(
    requested === 'ultima'
      ? 'Todavía no hay copias de esa base.'
      : `No hay una copia llamada "${requestedText(requested)}".`,
    {
      code: 'LOCAL_DATA_ERROR',
      details: { motivo: NOT_FOUND_REASON },
      suggestion: `Mirá cuáles hay con ${backupsCommandFor(database)} y usá su nombre.`,
    },
  );
}

/** Sin terminal (o con `--json`) y sin `--reemplazar`, o quien usa el CLI dijo que no: no se restauró nada. */
export function localDataRestoreConfirmationError(): AppError {
  return new AppError(`Restaurar reemplaza la base actual: ${NOTHING_TOUCHED}.`, {
    code: 'LOCAL_DATA_RESTORE_CONFIRMATION',
    suggestion: 'Para restaurar sin preguntar, sumá `--reemplazar`.',
  });
}
