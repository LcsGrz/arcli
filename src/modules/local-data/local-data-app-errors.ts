import { AppError } from '../../lib/errors/app-error';
import { formatCuit } from '../../lib/identity/format-cuit';
import { maskPath } from '../../lib/paths/mask-path';
import { withIssuerFlags } from '../../lib/shell/issuer-flag';
import { upperFirst } from '../../lib/text/title-case';
import { formatEnvironmentLabel } from '../config/config.schemas';

import { backupsCommandFor, restoreCommandFor } from './local-data-commands';
import { LocalDataError, type LocalDataErrorReason } from './local-data-error';
import type { AnyLocalDatabaseRef, LocalDatabaseRef } from './local-data-status';
import { serializeLocalDataReason } from './local-save.presenter';
import { LOCKED_RETRY_ADVICE } from './locked-advice';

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
const CHECK_PERMISSIONS = 'Revisá los permisos de la carpeta de datos.';

interface FailureText {
  readonly message: string;
  readonly suggestion?: string;
}

/** De qué base son, en minúscula: `comprobantes de testing`, `clientes e ítems` (clientes.db guarda los dos). */
export function databaseNoun(database: AnyLocalDatabaseRef): string {
  return database.base === 'clientes'
    ? 'clientes e ítems'
    : `${database.base} de ${formatEnvironmentLabel(database.environment)}`;
}

/** La base que falló, con su nombre si se sabe cuál es: `la base de clientes e ítems`. */
function baseOf(database: AnyLocalDatabaseRef | undefined): string {
  return database === undefined ? 'la base' : `la base de ${databaseNoun(database)}`;
}

/** De quién no es una base o una copia que no corresponde: clientes.db no tiene entorno. */
function mismatchText(database: AnyLocalDatabaseRef | undefined): string {
  return database?.base === 'clientes'
    ? 'es de otro CUIT o no es una base de clientes e ítems'
    : `es de otro CUIT, de otro entorno o no es una base de ${database?.base ?? 'comprobantes'}`;
}

/** Una base de pendientes que no se puede leer: no tiene copias, y la próxima emisión empieza otra. */
const LOST_PENDINGS_ADVICE =
  'No tiene copias: la próxima vez que emitas se empieza una nueva, vacía. Antes de repetir uno que no se confirmó, revisalo en ARCA con `arcli ultimos`.';

/** Una de otro CUIT o entorno no se reemplaza nunca: mientras esté, al emitir no se guarda nada. */
const FOREIGN_PENDINGS_ADVICE =
  'Mientras esté ahí, los comprobantes que emitas no se guardan entre los pendientes. Mové `pendientes.db` a la carpeta del CUIT y el entorno que le corresponden: la de este se crea al emitir. Con `arcli datos` ves la carpeta.';

/**
 * Qué se dice de cada motivo. Al restaurar, `damaged`, `mismatch`, `newer-version` y `unavailable` son de la copia (la
 * base actual se aparta igual, sana o dañada); al mirar, de la base. Con la base, las sugerencias llevan su comando
 * completo (`--clientes` o el entorno).
 */
function failureText(
  reason: LocalDataErrorReason,
  operation: LocalDataOperation,
  database?: AnyLocalDatabaseRef,
): FailureText {
  const restoring = operation === 'restore';
  // Con la base, dice cuál (LOCAL_DATA_ERROR de `arcli clientes` o de `consultar`: hay una por entorno y la de clientes).
  const base = upperFirst(baseOf(database));
  const subject = restoring ? 'La copia' : base;
  const outcome = restoring ? `: ${NOTHING_TOUCHED}` : '';
  const withBackups = database?.base === 'pendientes' ? undefined : database;
  const listCommand = withBackups === undefined ? '`arcli datos copias`' : backupsCommandFor(withBackups);
  const otherCopy = `Elegí otra con ${listCommand}.`;
  const backToCopy =
    database?.base === 'pendientes'
      ? LOST_PENDINGS_ADVICE
      : withBackups === undefined
        ? `Mirá las copias con ${listCommand}.`
        : `Volvé a la última copia con ${restoreCommandFor(withBackups)}.`;

  switch (reason) {
    case 'damaged':
      return { message: `${subject} está dañada${outcome}.`, suggestion: restoring ? otherCopy : backToCopy };
    case 'mismatch':
      return {
        message: `${subject} ${mismatchText(database)}${outcome}.`,
        suggestion: restoring ? otherCopy : database?.base === 'pendientes' ? FOREIGN_PENDINGS_ADVICE : backToCopy,
      };
    case 'newer-version':
      return {
        message: `${subject} la escribió un ARCLI más nuevo${outcome}.`,
        suggestion: 'Actualizá ARCLI para usarla.',
      };
    case 'locked':
      return { message: `${base} la está usando otro ARCLI${outcome}.`, suggestion: LOCKED_RETRY_ADVICE };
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
        : { message: `No se pudo abrir ${baseOf(database)} o su carpeta.`, suggestion: CHECK_PERMISSIONS };
  }
}

/** El estado corto de una base que no se pudo leer, para su fila en el panel de `arcli datos`. */
const PROBLEM_STATUS: Readonly<Record<LocalDataErrorReason, string>> = {
  damaged: 'Dañada',
  'disk-full': 'No hay lugar en el disco',
  locked: 'La está usando otro ARCLI',
  mismatch: 'De otra base: no se puede leer',
  'newer-version': 'De un ARCLI más nuevo: no se puede leer',
  'path-too-long': 'La ruta es demasiado larga',
  'read-only': 'Sin permiso para escribir',
  unavailable: 'No se pudo abrir',
};

/**
 * Lo que dice `arcli datos` de una base que no se pudo leer (la muestra en vez de cortar, decidido el 2/12): el estado
 * corto para su fila (`Dañada`) y, para el aviso de debajo del panel, qué pasó con la base nombrada y
 * qué hacer. Las que se arreglan volviendo a una copia (dañada, de otra base) lo sugieren si hay copias; si no, lo dicen.
 */
export function localDataProblemText(
  reason: LocalDataErrorReason,
  database: AnyLocalDatabaseRef,
  hasBackup: boolean,
): {
  readonly notice: string;
  readonly status: string;
} {
  const { message, suggestion } = failureText(reason, 'read', database);
  const restorable = database.base !== 'pendientes' && (reason === 'damaged' || reason === 'mismatch');
  const advice = restorable && !hasBackup ? 'No hay copias para volver a una.' : suggestion;

  return { notice: advice === undefined ? message : `${message} ${advice}`, status: PROBLEM_STATUS[reason] };
}

/**
 * Un `LocalDataError` como `LOCAL_DATA_ERROR`, con la causa original. `details.motivo` va con el vocabulario de
 * `guardadoLocal.motivo` y de `problema` en `arcli datos` (`danada`, `base-tomada`, …; decidido el 2/12).
 */
function localDataAppError(
  error: LocalDataError,
  operation: LocalDataOperation,
  database?: AnyLocalDatabaseRef,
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
  database?: AnyLocalDatabaseRef,
): unknown {
  return error instanceof LocalDataError ? localDataAppError(error, operation, database) : error;
}

/**
 * Lo mismo al copiar los clientes de un CUIT a otro (`emisores agregar --copiar-de`): dice de cuál es la base, y el
 * comando que la arregla lleva su `--emisor`. Sin él iría a la del que está en uso, que está sana. La del que se agrega
 * (`isNew`) todavía no se puede nombrar en un comando.
 */
export function toClientsCopyError(
  error: unknown,
  { cuit, isNew }: { readonly cuit: string; readonly isNew: boolean },
): unknown {
  if (!(error instanceof LocalDataError)) {
    return error;
  }

  const { code, details, message, suggestion } = localDataAppError(error, 'read', { base: 'clientes' });
  const needsCopy = error.reason === 'damaged' || error.reason === 'mismatch';

  return new AppError(`${message.replace(/\.$/, '')} (CUIT ${formatCuit(cuit)}).`, {
    cause: error,
    code,
    details,
    suggestion:
      isNew && needsCopy
        ? 'Es de cuando ese CUIT ya estuvo en esta computadora. Agregalo sin `--copiar-de` y después arreglala con una de sus copias.'
        : suggestion && withIssuerFlags(suggestion, cuit),
  });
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
