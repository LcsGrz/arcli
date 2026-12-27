import { argentineHour } from '../../lib/dates/argentine-date-time';

/** Desde qué hora emite la tarea: de madrugada ARCA suele no contestar, y lo que falla no se vuelve a mandar solo. */
export const TASK_FIRST_HOUR = 8;

/**
 * Si la tarea todavía no emite, con la hora argentina, como el día del comprobante. Está acá y no en el horario de cada
 * sistema: activarla, iniciar sesión o despertar la computadora también la corren.
 */
export const isTooEarlyForTask = (now: Date): boolean => argentineHour(now) < TASK_FIRST_HOUR;
