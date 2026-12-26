import { existsSync, renameSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import { debugLog } from '../../lib/debug/debug-log';
import { RECENT_DAMAGE_MS, RECENT_DAMAGE_WAIT_MS } from '../../lib/time/times';
import { LocalDataError, type LocalDataErrorReason } from '../../modules/local-data/local-data-error';
import type { LocalDataRecovery } from '../../modules/vouchers/voucher-record-store';

import { listBackupFiles, vacuumInto } from './backup-files';
import {
  buildEmptyDatabase,
  buildTemporary,
  createDatabase,
  databaseExists,
  type DatabaseSpec,
  debugBase,
  openOrCreateDatabase,
  openVerified,
  openVerifiedCopy,
  type OpenVerifiedOptions,
  openWritableConnection,
  publishBuilt,
  withLockOf,
} from './database-file';
import { hasLiveTemporary, removeTemporary } from './database-temporary';
import { inImmediateTransaction, type MigrationContext } from './migrations';
import {
  dropPlaceholders,
  isEmptyOrMissing,
  journalOf,
  listSetAsideFiles,
  moveAside,
  moveToReserved,
  moveWithoutClobbering,
  putBack,
  reserve,
  type SetAsideFile,
  withSetAside,
} from './set-aside';
import type { SqliteConnection, SqliteDriver } from './sqlite-driver';

/**
 * Una base dañada (ARQ-12 PR 4b): solo `save` la aparta y la repone; leer da `damaged` sin tocarla. Con el turno de la
 * base (database-lock.ts) y mirándola otra vez: si otro ya la repuso, se usa esa. Primero se arma la base nueva en un
 * temporal (desde la última copia sana, o la anterior si esa también está dañada, o vacía en la última versión, con el
 * evento `base-repuesta`); recién entonces se mueve el original, que nunca se borra ni se reescribe, a
 * `comprobantes.rota-<día>-<hora>.db` con su `-journal`, y se pone la nueva. Si algo falla después de moverlo, vuelve
 * a su lugar. Lo que no es daño (carpeta en lugar del archivo, tomada, solo lectura, disco lleno) no llega acá.
 */

type OnTablesRestored = OpenVerifiedOptions['onTablesRestored'];

/** Cada cuánto se vuelve a mirar una base cortada muy reciente, hasta `RECENT_DAMAGE_WAIT_MS`. */
const RECENT_DAMAGE_POLL_MS = 250;

/** Anota en la base nueva de dónde salió: el evento `base-repuesta` (sin CAE), con los nombres de los archivos. */
function addRestoredEvent(connection: SqliteConnection, context: MigrationContext, datos: Record<string, string>) {
  connection.run(
    `INSERT INTO eventos (cae, tipo, ocurrido_el, version_arcli, datos)
    VALUES (NULL, 'base-repuesta', :ocurrido_el, :version_arcli, :datos)`,
    { datos: JSON.stringify(datos), ocurrido_el: context.now, version_arcli: context.version },
  );
}

/**
 * Arma en un temporal una base desde `source` (una copia ya verificada con `openVerifiedCopy`), con el evento
 * `base-repuesta` si la base anota eventos (`eventLog`). La copia no se mueve ni se toca. Devuelve el temporal,
 * todavía sin ponerlo en su lugar.
 */
export function buildFromCopy(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
  source: SqliteConnection,
  datos: Record<string, string>,
): string {
  return buildTemporary(spec, context, (temporary) => {
    vacuumInto(source, temporary);

    const connection = openWritableConnection(driver, temporary, spec);

    try {
      if (spec.eventLog) {
        inImmediateTransaction(connection, () => addRestoredEvent(connection, context, datos));
      }
    } finally {
      connection.close();
    }
  });
}
/**
 * La base que va a reponer la que falta o está dañada, armada en un temporal: desde `preferred` si sirve (la
 * reemplazada de un restaurar que se cortó, que era la sana), o desde la copia más nueva que sea sana y de esta base
 * (una dañada, de otra base o de un ARCLI más nuevo se saltea, sin tocarla) o, sin ninguna, vacía. Un error al armarla
 * (sin lugar en el disco) sale: no se repone con una vacía por eso. Con `rebuildEmpty` (pendientes.db), siempre vacía.
 */
function buildReplacement(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
  datos: Record<string, string>,
  preferred?: string,
): { readonly temporary: string; readonly restoredFrom?: string } {
  const candidates = spec.rebuildEmpty
    ? []
    : [...(preferred === undefined ? [] : [preferred]), ...listBackupFiles(spec.backups).map(({ path }) => path)];

  for (const path of candidates) {
    let source: SqliteConnection;

    try {
      source = openVerifiedCopy(driver, spec, path);
    } catch {
      continue;
    }

    try {
      return {
        restoredFrom: path,
        temporary: buildFromCopy(driver, spec, context, source, { ...datos, copia: basename(path) }),
      };
    } finally {
      source.close();
    }
  }

  return {
    temporary: buildTemporary(spec, context, (temporary) =>
      buildEmptyDatabase(driver, spec, context, temporary, (connection) => {
        // clientes.db no tiene tabla `eventos` (`eventLog: false`).
        if (spec.eventLog) {
          addRestoredEvent(connection, context, datos);
        }
      }),
    ),
  };
}

/**
 * La reemplazada de un restaurar que se cortó es la base sana que estaba, pero solo es la mejor fuente si es más nueva
 * (o igual) que la copia más nueva: una vieja no gana sobre copias posteriores.
 */
function preferredSetAside(spec: DatabaseSpec, setAside: SetAsideFile | undefined): string | undefined {
  if (setAside?.reason !== 'reemplazada') {
    return undefined;
  }

  const newestCopy = listBackupFiles(spec.backups)[0];

  // En el mismo segundo gana la reemplazada: es la base de ese momento, con todo lo de la copia o más.
  return newestCopy === undefined || setAside.createdAt >= newestCopy.createdAt ? setAside.path : undefined;
}

/** La apartada más nueva de esta base (dañada o reemplazada al restaurar), por fecha y contador. */
const latestSetAside = (file: string): SetAsideFile | undefined => listSetAsideFiles(file).at(-1);

/**
 * Sin base, pero con copias o una apartada al lado: se perdió (la apartó otro que murió antes de reponerla, se cortó
 * un restaurar, o se borró). Se repone en vez de crear una vacía como la primera vez.
 */
function needsRebuild(spec: DatabaseSpec): boolean {
  return (
    !existsSync(spec.file) && (listBackupFiles(spec.backups).length > 0 || latestSetAside(spec.file) !== undefined)
  );
}

/**
 * Un `-journal` que quedó sin su base (la movió un proceso que murió antes de mover el journal) se reproduciría sobre
 * la base nueva: se aparta antes, al lado de la apartada que le corresponde o, si esa ya tiene el suyo, solo, con
 * nombre de rota. Nunca se borra.
 */
export async function setAsideOrphanJournal(
  file: string,
  setAside: SetAsideFile | undefined,
  now: Date,
): Promise<void> {
  const journal = journalOf(file);

  if (isEmptyOrMissing(journal)) {
    return;
  }

  if (setAside !== undefined && isEmptyOrMissing(journalOf(setAside.path))) {
    // Una reserva vacía que quedó en ese nombre no es "su journal": se reemplaza (es solo el lugar reservado).
    if (existsSync(journalOf(setAside.path))) {
      renameSync(journal, journalOf(setAside.path));
    } else {
      moveWithoutClobbering(journal, journalOf(setAside.path));
    }

    return;
  }

  const reservation = reserve(file, 'rota', now);

  try {
    await moveToReserved(journal, journalOf(reservation.aside), 'damaged');
  } finally {
    dropPlaceholders(reservation);
  }
}

/** Con el turno y sin base: la repone (desde la reemplazada de un restaurar cortado, una copia o vacía). */
async function rebuildMissing(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
): Promise<LocalDataRecovery> {
  const setAside = latestSetAside(spec.file);
  const { restoredFrom, temporary } = buildReplacement(
    driver,
    spec,
    context,
    setAside === undefined ? {} : { apartada: basename(setAside.path) },
    preferredSetAside(spec, setAside),
  );

  try {
    await setAsideOrphanJournal(spec.file, setAside, new Date(context.now));
  } catch (error) {
    removeTemporary(temporary);
    throw error;
  }

  publishBuilt(spec, temporary, 'fail');

  return {
    missing: true,
    ...(restoredFrom === undefined ? {} : { restoredFrom }),
    ...(setAside === undefined ? {} : { setAside: setAside.path }),
  };
}

/** Con el turno y sin base: la repone si se perdió, o la crea vacía si es la primera vez. */
async function createOrRebuild(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
): Promise<LocalDataRecovery | undefined> {
  if (needsRebuild(spec)) {
    return rebuildMissing(driver, spec, context);
  }

  await createFreshDatabase(driver, spec, context);

  return undefined;
}

/**
 * Con el turno y sin base, la primera vez: aparta el `-journal` huérfano que haya quedado al lado (de una base
 * anterior, se reproduciría sobre la nueva y la rompería) y crea una vacía. Lo usan comprobantes.db y clientes.db.
 */
export async function createFreshDatabase(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
): Promise<void> {
  await setAsideOrphanJournal(spec.file, undefined, new Date(context.now));
  createDatabase(driver, spec, context);
}

/**
 * `damaged` si la base está dañada; `undefined` si está sana o si no está. Como al abrir para guardar, crea vacías las
 * tablas que faltan: si falta una de la que dependen otras, es `damaged` también acá (schema-repair.ts).
 */
function damageOf(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
  onTablesRestored?: OnTablesRestored,
): LocalDataError | undefined {
  try {
    if (databaseExists(spec.file)) {
      openVerified(driver, spec, context, { onTablesRestored, restoreMissingTables: true }).close();
    }

    return undefined;
  } catch (error) {
    if (error instanceof LocalDataError && error.reason === 'damaged') {
      return error;
    }

    throw error;
  }
}

function isRecent(file: string): boolean {
  try {
    return Date.now() - statSync(file).mtimeMs < RECENT_DAMAGE_MS;
  } catch {
    return false;
  }
}

/**
 * Con el turno: si sigue dañada, arma la nueva, aparta la dañada y pone la nueva. Con un temporal vivo al lado no se
 * toca (otro puede estar copiándola a su lugar); una cortada muy reciente se vuelve a mirar unos segundos antes.
 */
async function recoverWithLock(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
  onTablesRestored?: OnTablesRestored,
): Promise<LocalDataRecovery | undefined> {
  // La espera, con `performance.now` (no retrocede si cambia la hora del sistema, ARQ-35); "reciente" y el temporal vivo
  // comparan con la fecha de un archivo, así que esos siguen con `Date.now`.
  for (const deadline = performance.now() + RECENT_DAMAGE_WAIT_MS; ; await pause(RECENT_DAMAGE_POLL_MS)) {
    const damage = damageOf(driver, spec, context, onTablesRestored);

    if (damage === undefined) {
      return databaseExists(spec.file) ? undefined : createOrRebuild(driver, spec, context);
    }

    if (hasLiveTemporary(spec.file, Date.now())) {
      throw damage;
    }

    if (!isRecent(spec.file) || performance.now() >= deadline) {
      break;
    }
  }

  return withSetAside(spec.file, 'rota', new Date(context.now), async (aside) => {
    const { restoredFrom, temporary } = buildReplacement(driver, spec, context, { apartada: basename(aside) });

    await swapIn(spec, aside, temporary, 'damaged');

    return restoredFrom === undefined ? { setAside: aside } : { restoredFrom, setAside: aside };
  });
}

/**
 * Cambia la base por la ya armada en `temporary`: aparta la actual (con su `-journal`) a su reserva y pone la nueva.
 * Si no se puede apartar, no se toca nada; si no se puede poner la nueva (también si apareció otro archivo en su
 * lugar: no se pisa), la apartada vuelve a su lugar si se puede y sale el error. La ventana sin base es solo la de
 * mover y poner: lo lento (armar la nueva) ya pasó.
 */
export async function swapIn(
  spec: DatabaseSpec,
  aside: string,
  temporary: string,
  busyReason: LocalDataErrorReason,
): Promise<void> {
  try {
    await moveAside(spec.file, aside, busyReason);
  } catch (error) {
    removeTemporary(temporary);
    throw error;
  }

  try {
    publishBuilt(spec, temporary, 'fail');
  } catch (error) {
    putBack(aside, spec.file);
    throw error;
  }
}

/**
 * Para `save`: la base abierta y verificada como `openOrCreateDatabase`, y si está dañada (o falta y hay copias o una
 * apartada), repuesta antes, con el dato de la recuperación. Todo lo que cambia qué archivo es la base corre con el
 * turno. Un error al pedir el turno (carpeta de solo lectura) sale como ese error (`read-only`) sin tocar la base: no
 * se pudo apartar, y arreglando el permiso el próximo `save` la repone.
 *
 * `onRecovered` se llama apenas se repone, antes de abrirla: si abrir falla después (tomada, `locked`), el reintento
 * de quien guarda ya la encuentra sana y sin esto no sabría que se repuso (ARQ-31, revisión de #340).
 * `onTablesRestored`, si al abrir para escribir se crearon tablas que faltaban (schema-repair.ts), por lo mismo.
 */
export async function openRecoveringDatabase(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
  onRecovered: (recovered: LocalDataRecovery) => void = () => undefined,
  onTablesRestored?: OnTablesRestored,
): Promise<{ readonly connection: SqliteConnection; readonly recovered?: LocalDataRecovery }> {
  let recovered: LocalDataRecovery | undefined;
  const noteRecovered = (now: LocalDataRecovery | undefined) => {
    if (now !== undefined) {
      recovered = now;
      debugLog('datos', { base: debugBase(spec), accion: 'repuesta' });
      onRecovered(now);
    }
  };
  /** Abre la base que esté; si falta, con el turno, la repone o la crea (el dato de una recuperación anterior queda). */
  const open = async () => {
    const connection = await openOrCreateDatabase(
      driver,
      spec,
      context,
      async () => {
        noteRecovered(await createOrRebuild(driver, spec, context));
      },
      onTablesRestored,
    );

    return recovered === undefined ? { connection } : { connection, recovered };
  };

  try {
    return await open();
  } catch (error) {
    if (!(error instanceof LocalDataError) || error.reason !== 'damaged') {
      throw error;
    }
  }

  noteRecovered(await withLockOf(driver, spec, () => recoverWithLock(driver, spec, context, onTablesRestored)));

  // Ya sin el turno, otro puede mover la repuesta (restaurar una copia) antes de abrirla: se abre como al principio,
  // que vuelve a mirar y, sin base, espera su turno (ARQ-34). Abrir directo daba `unavailable` en ese hueco.
  return open();
}
