import { TASK_FIRST_HOUR } from '../modules/scheduled-task/task-hours';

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
      'Los de --repetir mensual están una vez, con el que sigue: al salir uno queda programado el del mes que viene.',
      'Con arcli programadas activar salen solos. Sin eso, ese día se emiten con arcli programadas correr.',
      SCOPE,
    ],
    [
      'arcli fc --monto 15000 --cs --cfinal --programar 26/12',
      'arcli fc --monto 15000 --cs --cfinal --programar 26/12 --repetir mensual',
      'arcli programadas',
      'arcli programadas activar',
    ],
  );

export const createViewScheduledHelp = (): string =>
  help(
    'Para qué sirve',
    ['Ver todos los datos de uno, también si no salió ese día. No consulta ARCA.', SCOPE],
    ['arcli programadas ver 1a2b3c4d', 'arcli programadas ver 1a2b3c4d --json'],
  );

export const createEditScheduledHelp = (): string =>
  help(
    'Qué pasa',
    [
      'Con las mismas opciones que al facturar, cambia solo lo que le pases. Muestra la vista previa entera y qué cambia, y pregunta antes. Sin terminal o con --json, hace falta --emitir.',
      'Hasta que digas que sí sigue programado como estaba. Si sale mientras lo cambiás, no se cambia nada y te lo dice.',
      'El CUIT, el entorno y el tipo de comprobante no se cambian: para eso, cancelalo y programalo de nuevo.',
      'Si se repite todos los meses, vale para el que sigue y los de después. Los que ya salieron no cambian.',
      'Al cambiar el día, el período y el vencimiento que escribiste quedan como estaban.',
      '--sin-email y --sin-repetir sacan el email y la repetición.',
    ],
    [
      'arcli programadas editar 1a2b3c4d --monto 18000',
      'arcli programadas editar 1a2b3c4d --programar 28/12',
      'arcli programadas editar 1a2b3c4d --email otra@ejemplo.com',
      'arcli programadas editar 1a2b3c4d --monto 18000 --emitir --json',
    ],
  );

export const createCancelScheduledHelp = (): string =>
  help(
    'Qué pasa',
    [
      'Lo muestra y pregunta antes. Sin terminal o con --json, hace falta --confirmar.',
      'Para cambiarle algo no hace falta cancelarlo: arcli programadas editar.',
      'Si se repite todos los meses, no sale ninguno más.',
      'Uno que ya pasó su día está en los pendientes: se resuelve con arcli pendientes.',
    ],
    ['arcli programadas cancelar 1a2b3c4d', 'arcli programadas cancelar 1a2b3c4d --confirmar --json'],
  );

export const createActivateScheduledHelp = (): string =>
  help(
    'Qué pasa',
    [
      `Deja una sola tarea, que corre arcli programadas correr cada hora, desde las ${TASK_FIRST_HOUR}, y te avisa con una notificación lo que emitió o no. Muestra dónde queda y pregunta antes. Sin terminal o con --json, hace falta --confirmar.`,
      'La computadora tiene que estar prendida y con tu sesión abierta. Si no, salen apenas la prendas, hasta 3 días después y en el mismo mes.',
      'Si moviste o actualizaste Node o ARCLI, correlo de nuevo: pone la tarea al día.',
      'No hace falta ser administrador. En Linux usa systemd.',
    ],
    ['arcli programadas activar', 'arcli programadas activar --confirmar --json'],
  );

export const createDeactivateScheduledHelp = (): string =>
  help(
    'Qué pasa',
    ['Saca la tarea. Los programados siguen guardados: ese día se emiten con arcli programadas correr.'],
    ['arcli programadas desactivar'],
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
