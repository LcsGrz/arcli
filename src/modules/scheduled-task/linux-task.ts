import { posix } from 'node:path';

import { quoteShellArgument } from '../../lib/shell/shell-argument';

import {
  type PlatformTask,
  TASK_MINUTE,
  TASK_STOP_SECONDS,
  type TaskCommand,
  type TaskOwner,
  TaskSystemError,
} from './platform-task';
import { TASK_FIRST_HOUR } from './task-hours';

/*
 * Linux: un timer de systemd del usuario, sin administrador. Según systemd.timer(5), `OnCalendar` corre al despertar la
 * computadora el que tocaba suspendida, y con `Persistent` el que tocaba apagada, al iniciar sesión.
 */

const SYSTEMCTL = 'systemctl';

/** Un valor entero entre comillas dobles (systemd.syntax(7)), sin que `%` se tome como un reemplazo de systemd. */
const quoteUnit = (value: string) => `"${value.replace(/["\\]/g, '\\$&').replaceAll('%', '%%')}"`;

const HEADER =
  '# Lo creó `arcli programadas activar`. Para sacarlo: `arcli programadas desactivar`.\n[Unit]\nDescription=Emite los comprobantes programados de ARCLI\n';

function buildService({ command: [program = '', ...args], environment }: TaskCommand): string {
  return `${HEADER}
[Service]
Type=oneshot
${Object.entries(environment)
  .map(([name, value]) => `Environment=${quoteUnit(`${name}=${value}`)}`)
  .join('\n')}
# Con ":" un "$" de una ruta queda como es.
ExecStart=${[`:${program}`, ...args].map(quoteUnit).join(' ')}
StandardOutput=null
TimeoutStopSec=${TASK_STOP_SECONDS}
`;
}

const TIMER = `${HEADER}
[Timer]
OnCalendar=*-*-* *:${TASK_MINUTE}:00
Persistent=true

[Install]
WantedBy=timers.target
`;

/** La línea para quien usa cron, donde `%` es un salto de línea. */
function cronLine({ command, environment }: TaskCommand): string {
  const quote = (value: string) => quoteShellArgument(value, 'linux').replaceAll('%', '\\%');

  return [
    `${TASK_MINUTE} * * * *`,
    ...Object.entries(environment).map(([name, value]) => `${name}=${quote(value)}`),
    ...command.map(quote),
  ].join(' ');
}

export function linuxTask({ suffix, system }: TaskOwner): PlatformTask {
  // Sin mirar `XDG_CONFIG_HOME`: la de la terminal puede no ser la de systemd, que acá busca siempre.
  const folder = posix.join(system.home, '.config', 'systemd', 'user');
  const name = `arcli-programadas${suffix}`;
  const timer = `${name}.timer`;
  const paths = [posix.join(folder, timer), posix.join(folder, `${name}.service`)] as const;
  const systemctl = (...args: readonly string[]) => system.run(SYSTEMCTL, ['--user', ...args]);

  function mustRun(...args: readonly string[]): void {
    const result = systemctl(...args);

    if (result.status !== 0) {
      throw new TaskSystemError('systemctl', result);
    }
  }

  const hasSystemd = () => system.platform === 'linux' && systemctl('show', '--property=Version').status === 0;
  const isLoaded = () => systemctl('is-active', '--quiet', timer).status === 0;

  return {
    afterRemoving: () => void systemctl('daemon-reload'),
    files: (command) => [
      { content: TIMER, path: paths[0] },
      { content: buildService(command), path: paths[1] },
    ],
    isLoaded,
    load() {
      mustRun('daemon-reload');
      mustRun('enable', timer);
      // Y no `--now`: a uno que ya corría no le toma los cambios.
      mustRun('restart', timer);
    },
    paths: [...paths],
    unavailable: (command) =>
      hasSystemd()
        ? undefined
        : {
            reason: 'En esta computadora no está systemd, que es lo que usa ARCLI para que salgan solos.',
            suggestion: command
              ? `Si tenés cron, corré \`crontab -e\` y agregá esta línea: ${cronLine(command)}`
              : `Si tenés cron, dejá que corra \`arcli programadas correr\` cada hora, desde las ${TASK_FIRST_HOUR}.`,
          },
    unload() {
      const stopped = systemctl('stop', timer);

      systemctl('disable', timer);

      // Sin poder hablar con systemd tampoco se sabe si sigue corriendo.
      if (isLoaded() || !hasSystemd()) {
        throw new TaskSystemError('systemctl', stopped);
      }

      // La marca de la última vez que guarda `Persistent`.
      systemctl('clean', '--what=state', timer);
      // Si la última vuelta terminó mal, quedaría entre los que fallaron. Si no, no hay nada que limpiar.
      systemctl('reset-failed', `${name}.service`);
    },
  };
}
