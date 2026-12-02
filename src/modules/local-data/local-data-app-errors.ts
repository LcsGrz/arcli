import { AppError } from '../../lib/errors/app-error';

import { LocalDataError, type LocalDataErrorReason } from './local-data-error';

/*
 * Los errores de los comandos `datos` y de Configuración > Datos locales (DATOS-1, P3 del diseño de LIBRO-1):
 * `LOCAL_DATA_ERROR`, con el motivo en `details.motivo`, y `LOCAL_DATA_RESTORE_CONFIRMATION`, como
 * `CERTIFICATE_REPLACE_CONFIRMATION`. Los avisos al emitir no usan código (local-save.presenter.ts): no son errores.
 */

/** El `detalles.motivo` de `LOCAL_DATA_ERROR`: el de `LocalDataError`, más `not-found` (esa copia no está). */
type LocalDataFailureReason = LocalDataErrorReason | 'not-found';

/** Qué se estaba haciendo: mirar las bases (`datos`, `datos copias`) o restaurar una copia. */
export type LocalDataOperation = 'read' | 'restore';

const NOTHING_TOUCHED = 'no se restauró nada';
const CLOSE_OTHERS = 'Cerrá los otros ARCLI (y lo que tenga abierta la base) y probá de nuevo.';

interface FailureText {
  readonly message: string;
  readonly suggestion?: string;
}

/**
 * Qué se dice de cada motivo. Al restaurar, `damaged`, `mismatch` y `newer-version` son de la copia (la base actual se
 * aparta igual, sana o dañada); al mirar, de la base.
 */
function failureText(reason: LocalDataErrorReason, operation: LocalDataOperation): FailureText {
  const subject = operation === 'restore' ? 'La copia' : 'La base';
  const outcome = operation === 'restore' ? `: ${NOTHING_TOUCHED}` : '';

  switch (reason) {
    case 'damaged':
      return {
        message: `${subject} está dañada${outcome}.`,
        suggestion:
          operation === 'restore'
            ? 'Elegí otra con `arcli datos copias`.'
            : 'Podés volver a una copia con `arcli datos restaurar`.',
      };
    case 'mismatch':
      return {
        message: `${subject} es de otra base, de otro CUIT o de otro entorno${outcome}.`,
        suggestion: operation === 'restore' ? 'Elegí otra con `arcli datos copias`.' : undefined,
      };
    case 'newer-version':
      return {
        message: `${subject} la escribió un ARCLI más nuevo${outcome}.`,
        suggestion: 'Actualizá ARCLI para usarla.',
      };
    case 'locked':
      return { message: `La base la está usando otro ARCLI${outcome}.`, suggestion: CLOSE_OTHERS };
    case 'read-only':
      return { message: `No se puede escribir en la carpeta de datos${outcome}.`, suggestion: 'Revisá sus permisos.' };
    case 'disk-full':
      return { message: `No hay lugar en el disco${outcome}.`, suggestion: 'Liberá espacio y probá de nuevo.' };
    case 'path-too-long':
      return { message: `La ruta de la carpeta de datos es demasiado larga para Windows${outcome}.` };
    case 'unavailable':
      return { message: `No se pudo abrir la carpeta de datos${outcome}.`, suggestion: 'Revisá sus permisos.' };
  }
}

/**
 * Lo que se dice de una base que no se pudo leer, sin el punto final (`la base está dañada`) y qué hacer: el panel de
 * `arcli datos` la muestra en vez de cortar (decidido el 2/12). Las que se arreglan volviendo a una copia (dañada, de
 * otra base) no llevan sugerencia: la arma el panel con la base.
 */
export function localDataProblemText(reason: LocalDataErrorReason): {
  readonly reason: string;
  readonly suggestion?: string;
} {
  const { message, suggestion } = failureText(reason, 'read');
  const text = message.replace(/\.$/, '');
  const restorable = reason === 'damaged' || reason === 'mismatch';

  return {
    reason: `${text.charAt(0).toLowerCase()}${text.slice(1)}`,
    ...(restorable || suggestion === undefined ? {} : { suggestion }),
  };
}

/** Un `LocalDataError` como `LOCAL_DATA_ERROR`, con su motivo en `details.motivo` y la causa original. */
function localDataAppError(error: LocalDataError, operation: LocalDataOperation): AppError {
  const { message, suggestion } = failureText(error.reason, operation);

  return new AppError(message, {
    cause: error,
    code: 'LOCAL_DATA_ERROR',
    details: { motivo: error.reason satisfies LocalDataFailureReason },
    suggestion,
  });
}

/** Un `LocalDataError` pasa a `LOCAL_DATA_ERROR`; cualquier otro error sale como vino. */
export function toLocalDataAppError(error: unknown, operation: LocalDataOperation): unknown {
  return error instanceof LocalDataError ? localDataAppError(error, operation) : error;
}

/**
 * La copia pedida no está entre las de esa base (un nombre que no está, una ruta, `ultima` sin copias):
 * `LOCAL_DATA_ERROR` con motivo `not-found`. Restaurar es solo por nombre de copia (decidido el 1/12).
 */
export function localBackupNotFoundError(requested: string, clients: boolean): AppError {
  const listCommand = clients ? '`arcli datos copias --clientes`' : '`arcli datos copias`';

  return new AppError(
    requested === 'ultima' ? 'Todavía no hay copias de esa base.' : `No hay una copia llamada "${requested}".`,
    {
      code: 'LOCAL_DATA_ERROR',
      details: { motivo: 'not-found' satisfies LocalDataFailureReason },
      suggestion: `Mirá cuáles hay con ${listCommand} y usá su nombre.`,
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
