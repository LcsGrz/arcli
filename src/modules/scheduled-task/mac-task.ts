import { posix } from 'node:path';

import { escapeMarkup } from '../../lib/text/escape-markup';

import {
  type PlatformTask,
  TASK_MINUTE,
  TASK_STOP_SECONDS,
  type TaskCommand,
  type TaskOwner,
  TaskSystemError,
} from './platform-task';

/*
 * macOS: un LaunchAgent, que corre con la sesión de la persona y puede mostrar notificaciones. Según launchd.plist(5):
 *
 * - `StartCalendarInterval` y no `StartInterval`: el que tocaba con la computadora suspendida corre al despertarla, una
 *   sola vez aunque hayan sido varios; con `StartInterval` se pierde.
 * - `RunAtLoad`: corre al cargarlo, que es al activarla y cada vez que se inicia sesión.
 * - Con el anterior todavía corriendo no abre otro.
 */

const LAUNCHCTL = '/bin/launchctl';
/** Después de sacarlo puede seguir cargado un momento, y cargarlo de nuevo falla. */
const UNLOAD_PAUSE_MS = 200;
const UNLOAD_ATTEMPTS = 25;

const text = (value: string) => `<string>${escapeMarkup(value)}</string>`;

function buildLaunchAgent(label: string, { command, environment }: TaskCommand): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Lo creó \`arcli programadas activar\`. Para sacarlo: \`arcli programadas desactivar\`. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  ${text(label)}
  <key>ProgramArguments</key>
  <array>
${command.map((argument) => `    ${text(argument)}`).join('\n')}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(environment)
  .map(([name, value]) => `    <key>${name}</key>\n    ${text(value)}`)
  .join('\n')}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Minute</key>
    <integer>${TASK_MINUTE}</integer>
  </dict>
  <key>ExitTimeOut</key>
  <integer>${TASK_STOP_SECONDS}</integer>
</dict>
</plist>
`;
}

export function macTask({ suffix, system }: TaskOwner): PlatformTask {
  const label = `com.github.lcsgrz.arcli.programadas${suffix}`;
  const path = posix.join(system.home, 'Library', 'LaunchAgents', `${label}.plist`);
  // La sesión gráfica del usuario: ahí se ven las notificaciones.
  const domain = `gui/${system.userId}`;
  const service = `${domain}/${label}`;
  const isLoaded = () => system.run(LAUNCHCTL, ['print', service]).status === 0;

  async function unload(): Promise<void> {
    if (!isLoaded()) {
      return;
    }

    const result = system.run(LAUNCHCTL, ['bootout', service]);

    for (let attempt = 0; attempt < UNLOAD_ATTEMPTS; attempt += 1) {
      if (!isLoaded()) {
        return;
      }

      await system.pause(UNLOAD_PAUSE_MS);
    }

    throw new TaskSystemError('launchctl', result);
  }

  return {
    files: (command) => [{ content: buildLaunchAgent(label, command), path }],
    isLoaded,
    async load() {
      await unload();
      // Uno que se apagó con `launchctl disable` no se deja cargar.
      system.run(LAUNCHCTL, ['enable', service]);

      const result = system.run(LAUNCHCTL, ['bootstrap', domain, path]);

      if (result.status !== 0) {
        throw new TaskSystemError('launchctl', result);
      }
    },
    paths: [path],
    unload,
  };
}
