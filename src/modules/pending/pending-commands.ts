import type { ArcliEnvironment } from '../config/config.schemas';

import type { StoredPending } from './pending-store';

/*
 * Los comandos de `arcli pendientes` que nombran los textos, con su entorno. Los usan también los errores de emisión
 * (src/modules/emission), que no tienen que cargar las pantallas de los pendientes.
 */

/** Lo que se muestra de un id: alcanza para escribirlo. */
const SHORT_ID_LENGTH = 8;

/** El principio del id: alcanza para escribirlo. */
export const shortId = ({ id }: Pick<StoredPending, 'id'>) => id.slice(0, SHORT_ID_LENGTH);
export const discardCommand = (environment: ArcliEnvironment, id = '<id>') =>
  `\`arcli pendientes descartar ${id} --${environment}\``;
/** Sin ids, todos los que no hay que revisar. */
export const retryCommand = (environment: ArcliEnvironment, ...args: readonly string[]) =>
  `\`${['arcli pendientes reintentar', ...args, `--${environment}`].join(' ')}\``;
export const listCommand = (environment: ArcliEnvironment) => `\`arcli pendientes --${environment}\``;

/** Lo que emite los programados: lo corre la tarea del sistema o, sin ella, la persona. */
export const RUN_SCHEDULED_COMMAND = '`arcli programadas correr`';
/** Crea la tarea del sistema que los emite. */
export const ACTIVATE_COMMAND = '`arcli programadas activar`';
export const DEACTIVATE_COMMAND = '`arcli programadas desactivar`';
export const cancelScheduledCommand = (id = '<id>'): string => `\`arcli programadas cancelar ${id}\``;
export const editScheduledCommand = (id = '<id>'): string => `\`arcli programadas editar ${id}\``;

/** Si se había pedido con `--email`: solo uno programado guarda a quién, y tampoco se manda al reintentarlo. */
export const RETRY_SENDS_NO_EMAIL = 'Al reintentarlo no se manda ningún email.';
