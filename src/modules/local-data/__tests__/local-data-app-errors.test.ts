import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import {
  localBackupNotFoundError,
  type LocalDataOperation,
  localDataProblemText,
  toLocalDataAppError,
} from '../local-data-app-errors';
import { LocalDataError, type LocalDataErrorReason } from '../local-data-error';
import type { LocalDatabaseRef } from '../local-data-status';

/**
 * DATOS-1 (P3 del diseño de LIBRO-1, revisión de #356): lo que dice `LOCAL_DATA_ERROR` en cada caso, en castellano y
 * con el comando de la base explícito (`--testing`, `--produccion` o `--clientes`): sin él, `ultima` usaría el entorno
 * de la config y podría restaurar otra base.
 */

const TESTING = { base: 'comprobantes', environment: 'testing' } as const;
const PRODUCTION = { base: 'comprobantes', environment: 'produccion' } as const;
const CLIENTS = { base: 'clientes' } as const;

/** El error como en el `--json`. La ruta del mensaje original no sale: el texto es el de ARCLI. */
const appError = (reason: LocalDataErrorReason, operation: LocalDataOperation = 'read', database?: LocalDatabaseRef) =>
  serializeError(toLocalDataAppError(new LocalDataError(reason, '/Users/ana-ficticia/x.db'), operation, database));

describe('LOCAL_DATA_ERROR al mirar una base (DATOS-1)', () => {
  it.each<[LocalDataErrorReason, string, string | null]>([
    [
      'locked',
      'La base la está usando otro ARCLI.',
      'Cerrá los otros ARCLI (y lo que tenga abierta la base) y probá de nuevo.',
    ],
    ['read-only', 'No se puede escribir en la carpeta de datos.', 'Revisá los permisos de la carpeta de datos.'],
    ['disk-full', 'No hay lugar en el disco.', 'Liberá espacio y probá de nuevo.'],
    ['path-too-long', 'La ruta de la carpeta de datos es demasiado larga para Windows.', null],
    ['newer-version', 'La base la escribió un ARCLI más nuevo.', 'Actualizá ARCLI para usarla.'],
    ['unavailable', 'No se pudo abrir la base o su carpeta.', 'Revisá los permisos de la carpeta de datos.'],
  ])('%s: el motivo en castellano, sin decir que no se restauró nada', (reason, message, suggestion) => {
    const failure = appError(reason, 'read', TESTING);

    expect(failure.codigo).toBe('LOCAL_DATA_ERROR');
    expect(failure.error).toBe(message);
    expect(failure.sugerencia).toBe(suggestion);
  });

  it('dañada, con la base: volver a la última copia de esa base, con su entorno', () => {
    expect(appError('damaged', 'read', PRODUCTION)).toMatchObject({
      error: 'La base está dañada.',
      sugerencia: 'Volvé a la última copia con `arcli datos restaurar ultima --produccion`.',
    });
    expect(appError('mismatch', 'read', CLIENTS).sugerencia).toBe(
      'Volvé a la última copia con `arcli datos restaurar ultima --clientes`.',
    );
  });

  // `arcli datos` no sabe qué base falló al listar: no puede sugerir restaurar una.
  it('dañada, sin saber qué base: mirar las copias, sin sugerir restaurar', () => {
    expect(appError('damaged')).toMatchObject({
      error: 'La base está dañada.',
      sugerencia: 'Mirá las copias con `arcli datos copias`.',
    });
  });

  it('de otra base, sin saber cuál: el texto de comprobantes (con entornos), sin romperse', () => {
    expect(appError('mismatch').error).toBe(
      'La base es de otro CUIT, de otro entorno o no es una base de comprobantes.',
    );
  });
});

describe('LOCAL_DATA_ERROR al restaurar (DATOS-1)', () => {
  it.each<[LocalDataErrorReason, string]>([
    ['read-only', 'No se puede escribir en la carpeta de datos: no se restauró nada.'],
    ['disk-full', 'No hay lugar en el disco: no se restauró nada.'],
    ['path-too-long', 'La ruta de la carpeta de datos es demasiado larga para Windows: no se restauró nada.'],
  ])('%s: dice que no se restauró nada', (reason, message) => {
    expect(appError(reason, 'restore', TESTING).error).toBe(message);
  });
});

describe('localDataProblemText: el motivo en el panel de arcli datos (decidido el 2/12)', () => {
  it('el motivo en minúscula y sin el punto final', () => {
    expect(localDataProblemText('damaged', TESTING).reason).toBe('la base está dañada');
    expect(localDataProblemText('unavailable', TESTING).reason).toBe('no se pudo abrir la base o su carpeta');
  });

  // Las arregla volver a una copia: la sugerencia la arma el panel (con o sin copias).
  it.each(['damaged', 'mismatch'] as const)('%s: sin sugerencia propia', (reason) => {
    expect(localDataProblemText(reason, TESTING)).not.toHaveProperty('suggestion');
    expect(localDataProblemText(reason, CLIENTS)).not.toHaveProperty('suggestion');
  });

  it('las demás traen lo que las arregla', () => {
    expect(localDataProblemText('read-only', TESTING).suggestion).toBe('Revisá los permisos de la carpeta de datos.');
  });
});

describe('localBackupNotFoundError: la copia pedida no está (DATOS-1)', () => {
  it('un nombre se muestra tal cual, sin enmascarar', () => {
    expect(serializeError(localBackupNotFoundError('comprobantes-2026-01-01-120000.db', TESTING))).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      detalles: { motivo: 'no-existe' },
      error: 'No hay una copia llamada "comprobantes-2026-01-01-120000.db".',
      sugerencia: 'Mirá cuáles hay con `arcli datos copias --testing` y usá su nombre.',
    });
  });

  it('una ruta se enmascara', () => {
    const path = join('/', 'Users', 'ana-ficticia', 'copias', 'comprobantes-2026-01-01-120000.db');

    expect(localBackupNotFoundError(path, TESTING).message).toBe(
      'No hay una copia llamada ".../copias/comprobantes-2026-01-01-120000.db".',
    );
  });

  it('ultima sin copias: lo dice, con el comando de esa base', () => {
    expect(serializeError(localBackupNotFoundError('ultima', CLIENTS))).toMatchObject({
      error: 'Todavía no hay copias de esa base.',
      sugerencia: 'Mirá cuáles hay con `arcli datos copias --clientes` y usá su nombre.',
    });
  });
});
