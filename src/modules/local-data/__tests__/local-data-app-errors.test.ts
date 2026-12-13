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
      'La base de comprobantes de testing la está usando otro ARCLI.',
      'Cerrá los otros ARCLI y lo que tenga abierta la base (o retomá con `fg` el que pausaste con Ctrl+Z) y probá de nuevo. Si no hay ninguno abierto, puede ser OneDrive o un antivirus: no sincronices la carpeta de datos.',
    ],
    ['read-only', 'No se puede escribir en la carpeta de datos.', 'Revisá los permisos de la carpeta de datos.'],
    ['disk-full', 'No hay lugar en el disco.', 'Liberá espacio y probá de nuevo.'],
    ['path-too-long', 'La ruta de la carpeta de datos es demasiado larga para Windows.', null],
    [
      'newer-version',
      'La base de comprobantes de testing la escribió un ARCLI más nuevo.',
      'Actualizá ARCLI para usarla.',
    ],
    [
      'unavailable',
      'No se pudo abrir la base de comprobantes de testing o su carpeta.',
      'Revisá los permisos de la carpeta de datos.',
    ],
  ])('%s: el motivo en castellano, con la base, sin decir que no se restauró nada', (reason, message, suggestion) => {
    const failure = appError(reason, 'read', TESTING);

    expect(failure.codigo).toBe('LOCAL_DATA_ERROR');
    expect(failure.error).toBe(message);
    expect(failure.sugerencia).toBe(suggestion);
  });

  it('dañada, con la base: volver a la última copia de esa base, con su entorno', () => {
    expect(appError('damaged', 'read', PRODUCTION)).toMatchObject({
      error: 'La base de comprobantes de producción está dañada.',
      sugerencia: 'Volvé a la última copia con `arcli datos restaurar ultima --produccion`.',
    });
    expect(appError('mismatch', 'read', CLIENTS).sugerencia).toBe(
      'Volvé a la última copia con `arcli datos restaurar ultima --clientes`.',
    );
  });

  // Revisión de la galería de la 2.7: "La base está dañada." no decía cuál (hay una por entorno y la de clientes).
  it('dañada, con la base de clientes: el mensaje dice cuál', () => {
    expect(appError('damaged', 'read', CLIENTS).error).toBe('La base de clientes está dañada.');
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

describe('localDataProblemText: la base que no se puede leer en arcli datos (decidido el 2/12 y el 4/12)', () => {
  it('el estado corto para la fila y el aviso con la base y qué hacer', () => {
    expect(localDataProblemText('damaged', TESTING, true)).toEqual({
      notice:
        'La base de comprobantes de testing está dañada. Volvé a la última copia con `arcli datos restaurar ultima --testing`.',
      // Revisión de #362: solo "Dañada", como en el plan; que no se puede leer ya lo dice el aviso.
      status: 'Dañada',
    });
  });

  // Las arregla volver a una copia: sin copias, lo dice.
  it.each(['damaged', 'mismatch'] as const)('%s sin copias: lo dice en vez de sugerir restaurar', (reason) => {
    expect(localDataProblemText(reason, CLIENTS, false).notice).toMatch(/\. No hay copias para volver a una\.$/);
  });

  it('las demás traen lo que las arregla', () => {
    expect(localDataProblemText('read-only', TESTING, false).notice).toBe(
      'No se puede escribir en la carpeta de datos. Revisá los permisos de la carpeta de datos.',
    );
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

/**
 * La base o su turno tomados más que la espera: lo tiene otro ARCLI, que puede estar pausado (Ctrl+Z) y no soltarlo
 * nunca (no se le saca a un proceso vivo), o en Windows OneDrive o un antivirus con el `-journal` abierto.
 */
describe('LOCAL_DATA_ERROR con la base tomada', () => {
  it('sugiere cerrar o retomar con `fg` el otro ARCLI, y nombra OneDrive y el antivirus', () => {
    expect(appError('locked', 'read', TESTING)).toMatchObject({
      error: 'La base de comprobantes de testing la está usando otro ARCLI.',
      sugerencia:
        'Cerrá los otros ARCLI y lo que tenga abierta la base (o retomá con `fg` el que pausaste con Ctrl+Z) y probá de nuevo. Si no hay ninguno abierto, puede ser OneDrive o un antivirus: no sincronices la carpeta de datos.',
    });
  });
});
