/*
 * Los tiempos de espera, reintento y aviso de ARCLI; en ms, salvo los que terminan en `_DAYS`. Van todos acá: el que
 * necesite uno lo importa, no repite el número. Si uno depende de otro, se calcula a partir de él o times.test.ts comprueba
 * la relación. Dos que valen lo mismo por casualidad quedan separados.
 *
 * No van las reglas de fechas de ARCA, que viven con las suyas, ni las pausas internas que usa un solo archivo.
 */

const SECOND = 1000;
export const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ARCA. Qué operación usa cada plazo lo dice `SOAP_OPERATIONS` (services/arca/soap-deadline.ts).

/** Lo máximo que se espera la llamada que emite. Vencido, no se sabe si se autorizó. */
export const ARCA_EMISSION_TIMEOUT_MS = 2 * MINUTE;

/** Lo máximo que se espera el login. */
export const ARCA_LOGIN_TIMEOUT_MS = 1 * MINUTE;

/** Lo máximo que se espera cada consulta. */
export const ARCA_QUERY_TIMEOUT_MS = 30 * SECOND;

/** Cuánto se espera un estado que no frena nada: pasado eso, es como si ARCA no contestara. */
export const ARCA_STATUS_TIMEOUT_MS = 5 * SECOND;

/** Desde cuándo un estado que contestó bien se muestra como "con demoras". Menos que `ARCA_STATUS_TIMEOUT_MS`. */
export const ARCA_SLOW_MS = 3 * SECOND;

// Base local.

/**
 * La espera de cada sentencia cuando otro proceso tiene la base, por intento (decidido el 26/11: 5 s). El driver la hace
 * de a vueltas cortas (`BUSY_SLICE_MS`, ARQ-30); los intentos siguen mientras dure `WRITE_RETRY_BUDGET_MS` (ARQ-31).
 */
export const DEFAULT_BUSY_TIMEOUT_MS = 5 * SECOND;

/**
 * La misma espera cuando el proceso no puede quedar bloqueado (`responsive` y el turno de la base), en ms: bastante
 * menos que lo que se nota en una pantalla (unos 200 ms). Medido el 8/12 en macOS con otro hilo teniendo la base 3 s y
 * 8 s: con los 5 s de siempre el proceso quedaba bloqueado 3,1 s y 5 s; con 50 ms, a lo sumo 89 y 98 ms (con 100 ms,
 * 131 y 159 ms), y lo traído se guardó apenas el otro soltó.
 */
export const RESPONSIVE_BUSY_TIMEOUT_MS = 50;

/**
 * La misma espera en la escritura rápida de clientes (`touch`): lo que tarda otro ARCLI en un guardado común, no lo que
 * dura una base tomada de verdad (eso lo espera el resto de las escrituras, hasta `WRITE_RETRY_BUDGET_MS`).
 */
export const QUICK_BUSY_TIMEOUT_MS = 250;

/**
 * Cuánto se sigue reintentando una unidad de escritura con la base tomada por otro proceso, en ms, contado desde el
 * primer intento (ARQ-31). Antes eran 3 intentos fijos, y no alcanzaban: entre varios procesos que esperan no hay orden
 * de llegada, así que cada intento es azar y perder los 3 pasaba. En el CI de Windows (#333, Node 24, 8 procesos × 100
 * guardados) un guardado salió `locked` con `BEGIN IMMEDIATE` esperando 5,077 s en 27 pedidos (unos 190 ms por vuelta
 * de `BUSY_SLICE_MS`, no 10). Con 30 s entran unos 6 intentos de 5 s: si perder uno tiene probabilidad p, perder todos
 * pasa de p³ a p⁶. Un intento que empieza antes de los 30 s termina igual: el peor caso es 30 s más lo que dure ese.
 */
export const WRITE_RETRY_BUDGET_MS = 6 * DEFAULT_BUSY_TIMEOUT_MS;

/**
 * La pausa entre intentos, al azar en este rango (ms). Sin ella, los procesos que esperan vuelven a pedir la base todos
 * juntos y uno puede perder siempre (Windows, CI del 26/11: un guardado de 8 procesos × 100 salió `locked` tras los 3).
 */
export const WRITE_RETRY_PAUSE_MS = { max: 300, min: 50 } as const;

/**
 * La espera del turno para crear, apartar o restaurar la base, en total. Más que `WRITE_RETRY_BUDGET_MS`: quien ya
 * esperó un turno entero no lo vuelve a esperar.
 */
export const LOCK_WAIT_MS = WRITE_RETRY_BUDGET_MS + 10 * SECOND;

/**
 * Un temporal con más de esto sin tocarse es de un proceso que murió creando la base: se borra. Crear una base tarda
 * milisegundos; el margen es para no borrar nunca uno vivo.
 */
export const STALE_TEMPORARY_MS = 10 * MINUTE;

/** Una base cortada con menos de esto puede ser otra que se está copiando a su lugar (sin hard links). */
export const RECENT_DAMAGE_MS = 10 * SECOND;

/** Cuánto se vuelve a mirar una base cortada muy reciente antes de apartarla. */
export const RECENT_DAMAGE_WAIT_MS = 3 * SECOND;

/** Cuánto se espera para cambiar config.json o monotributo.json si otro ARCLI lo está cambiando: tarda milisegundos. */
export const CONFIG_WAIT_MS = 5 * SECOND;

/** La pausa antes de volver a mover un archivo que en Windows tiene abierto otro programa (`renameWithRetry`). */
export const RENAME_PAUSE_MS = 100;

/*
 * Cola de pendientes.
 *
 * De los dos primeros depende no facturar dos veces: `MAX_SENDING_DELAY_MS` más lo máximo que se espera a ARCA al emitir
 * (el login y la llamada) tiene que ser menor que `SENDING_EXPIRES_MS`. Si no, otro ARCLI daría por cortado un envío que
 * todavía está en curso. Lo comprueba pending-times.test.ts.
 */

/**
 * Lo máximo entre guardar un comprobante y mandarlo a ARCA. Pasado eso no se manda: el proceso estuvo suspendido, y otro
 * ARCLI pudo ver su número libre y haberlo descartado.
 */
export const MAX_SENDING_DELAY_MS = 1 * MINUTE;

/** Desde cuándo un `enviando` sin respuesta se da por cortado y se lee `sin-confirmar`: quien lo mandó pudo haber muerto. */
export const SENDING_EXPIRES_MS = 5 * MINUTE;

/**
 * Lo máximo que se consulta el número de uno que se mandó sin respuesta clara, con el login y lo que se anota en la cola.
 * Mientras tanto ya está `sin-confirmar`; si no se pudo anotar sigue `enviando`, así que también entra en
 * `SENDING_EXPIRES_MS`.
 */
export const VERIFY_LIMIT_MS = 30 * SECOND;

/** Cuánto se espera para volver a mirar un número que ARCA dice que está libre. Entra en `VERIFY_LIMIT_MS`. */
export const VERIFY_RECHECK_MS = 3 * SECOND;

/** Cuánto se espera en total, al emitir, la cola tomada por otro ARCLI: poco, porque el número ya está pedido. */
export const PENDING_BUSY_TIMEOUT_MS = 5 * SECOND;

/** Cuándo se vacían los datos de un pendiente cerrado, desde que se cerró. */
export const EMPTY_AFTER_MS = 30 * DAY;

// Descargas.

/** La página de categorías del monotributo. Corto: es chica y, si ARCA no contesta, hay tabla guardada o incluida. */
export const MONOTRIBUTO_FETCH_TIMEOUT_MS = 5 * SECOND;

/** Las novedades de una versión, cuando se piden. */
export const CHANGELOG_FETCH_TIMEOUT_MS = 3 * SECOND;

/** Cuál es la última versión publicada. */
export const VERSION_FETCH_TIMEOUT_MS = 1500;

// Email.

/** Lo máximo para conectar con el servidor de email: la red, el saludo y el cifrado. */
export const EMAIL_CONNECT_TIMEOUT_MS = 15 * SECOND;

/**
 * Lo máximo que el servidor de email puede quedar callado con la conexión hecha. Con un adjunto, revisarlo le lleva más
 * que contestar un comando: RFC 5321 (4.5.3.2.6) pide esperar hasta 10 minutos después de entregarlo.
 */
export const EMAIL_SOCKET_TIMEOUT_MS = 2 * MINUTE;

// Avisos.

/** Cada cuánto se vuelve a preguntar si hay una versión nueva. */
export const VERSION_CHECK_INTERVAL_MS = DAY;

/**
 * A lo sumo a estos días de vencer, el certificado se avisa en cada comando, en `config revisar` y en "Certificados de
 * ARCA". Se usa con `isCertificateExpiryWarning`.
 */
export const CERTIFICATE_EXPIRY_WARNING_DAYS = 30;
