import { compactList, section } from './help-format';

/* La ayuda de `arcli programadas` y sus subcomandos. */

const help = (title: string, facts: string[], examples: string[]) =>
  ['', section(title, compactList(facts)), '', section('Ejemplos', compactList(examples)), ''].join('\n');

const SCOPE = 'Mira todos tus CUIT, en testing y en producción. Con --emisor, --testing o --produccion, solo esos.';

export const createScheduledHelp = (): string =>
  help(
    'Para qué sirve',
    [
      'Ver los comprobantes que aprobaste con --programar y todavía no salieron. No consulta ARCA.',
      'No salen solos: el día que les toca se emiten con arcli programadas correr.',
      SCOPE,
    ],
    ['arcli fc --monto 15000 --cs --cfinal --programar 26/12', 'arcli programadas', 'arcli programadas correr'],
  );

export const createViewScheduledHelp = (): string =>
  help(
    'Para qué sirve',
    ['Ver todos los datos de uno, también si no salió ese día. No consulta ARCA.', SCOPE],
    ['arcli programadas ver 1a2b3c4d', 'arcli programadas ver 1a2b3c4d --json'],
  );

export const createCancelScheduledHelp = (): string =>
  help(
    'Qué pasa',
    [
      'Lo muestra y pregunta antes. Sin terminal o con --json, hace falta --confirmar.',
      'Para cambiarle algo, cancelalo y programalo de nuevo.',
      'Uno que ya pasó su día está en los pendientes: se resuelve con arcli pendientes.',
    ],
    ['arcli programadas cancelar 1a2b3c4d', 'arcli programadas cancelar 1a2b3c4d --confirmar --json'],
  );

export const createRunScheduledHelp = (): string =>
  help(
    'Qué pasa',
    [
      'Emite los que tocan hoy sin preguntar: los aprobaste al programarlos. Cada uno sale con su CUIT y en su entorno, aunque ahora uses otro.',
      'Salen con la fecha de hoy. Si pasaron más de 3 días, o cambió el mes, no se emiten y quedan en los pendientes.',
      'Si ARCA no contesta, o algo cambió y ya no saldría como lo viste, tampoco se emite: queda en arcli pendientes con el motivo.',
      'Se puede correr más de una vez, o en dos ventanas: cada uno sale una sola vez.',
      SCOPE,
    ],
    ['arcli programadas correr', 'arcli programadas correr --testing --json'],
  );
