import { createHash } from 'node:crypto';
import { win32 } from 'node:path';

import { powerShellArguments, quotePowerShell } from '../../lib/shell/powershell';

import { type PlatformTask, TASK_MINUTE, type TaskCommand, type TaskOwner, TaskSystemError } from './platform-task';

/*
 * Windows: una tarea del Programador, del usuario y sin administrador ("Security Contexts for Tasks": con la sesión
 * interactiva de uno mismo no piden contraseña ni ser del grupo Administradores).
 *
 * - `LogonType Interactive` y no `S4U`: con S4U la tarea no tiene red.
 * - `StartWhenAvailable`: la que se perdió corre apenas se puede. La repetición sin duración sigue para siempre.
 * - Las opciones de batería, porque por defecto no corre sin enchufe.
 * - Node es un programa de consola: abierto por la tarea, muestra su ventana. Lo abre `wscript.exe`, que no tiene
 *   consola, con la ventana oculta (`Run` con estilo 0). El archivo es JScript: VBScript sale de Windows, y Windows
 *   Script Host con JScript siguen.
 */

/** Las variables con las rutas: `Run` reemplaza lo que esté entre `%`, y así una ruta con `%` queda como es. */
const argumentVariable = (index: number) => `ARCLI_TAREA_${index}`;

/** JScript lee el archivo en la página de códigos de Windows: solo ASCII, con lo demás en `\uXXXX`. */
const scriptText = (value: string) =>
  JSON.stringify(value).replace(
    /[^\x20-\x7e]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

function buildRunner({ command, environment }: TaskCommand): string {
  const variables = {
    ...environment,
    ...Object.fromEntries(command.map((value, index) => [argumentVariable(index), value])),
  };
  const line = command.map((_value, index) => `"%${argumentVariable(index)}%"`).join(' ');

  return [
    '// Lo creo `arcli programadas activar`. Para sacarlo: `arcli programadas desactivar`.',
    'var shell = new ActiveXObject("WScript.Shell");',
    'var variables = shell.Environment("Process");',
    ...Object.entries(variables).map(([name, value]) => `variables(${scriptText(name)}) = ${scriptText(value)};`),
    `WScript.Quit(shell.Run(${scriptText(line)}, 0, true));`,
    '',
  ].join('\r\n');
}

function buildRegistration(name: string, wscript: string, runner: string): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$action = New-ScheduledTaskAction -Execute ${quotePowerShell(wscript)} -Argument ${quotePowerShell(`//B //Nologo //E:JScript "${runner}"`)}`,
    `$trigger = New-ScheduledTaskTrigger -Once -At ([DateTime]::Today.AddMinutes(${TASK_MINUTE})) -RepetitionInterval (New-TimeSpan -Hours 1)`,
    '$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1)',
    '$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited',
    `Register-ScheduledTask -TaskName ${quotePowerShell(name)} -Description 'Emite los comprobantes programados de ARCLI.' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null`,
  ].join('\n');
}

export function windowsTask({ folder, suffix, system }: TaskOwner): PlatformTask {
  // El Programador es uno para toda la computadora: sin esto, dos usuarios se pisan la tarea.
  const user = createHash('sha256').update(system.home.toLowerCase()).digest('hex').slice(0, 8);
  const name = `ARCLI programadas-${user}${suffix}`;
  const runner = win32.join(folder, 'correr.js');
  const schtasks = system.windowsProgram('System32', 'schtasks.exe');
  const query = () => system.run(schtasks, ['/query', '/tn', name, '/xml']);
  const isRegistered = () => query().status === 0;

  return {
    files: (command) => [{ content: buildRunner(command), path: runner }],
    isLoaded() {
      const { status, stdout } = query();

      // Deshabilitada, la tarea o su horario, sigue en la lista y no corre. En UTF-16 vienen ceros en el medio.
      return status === 0 && !/<Enabled>\s*false/i.test(stdout.replaceAll('\0', ''));
    },
    isRegistered,
    load() {
      const script = buildRegistration(name, system.windowsProgram('System32', 'wscript.exe'), runner);
      const powerShell = system.windowsProgram('System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const result = system.run(powerShell, powerShellArguments(script));

      if (result.status !== 0) {
        // Lo que escribe PowerShell con `-EncodedCommand` es XML: no dice nada a quien lo lee.
        throw new TaskSystemError('el Programador de tareas', { ...result, stderr: '' });
      }
    },
    paths: [runner],
    registeredAs: `el Programador de tareas de Windows, como "${name}"`,
    unload() {
      if (!isRegistered()) {
        return;
      }

      const result = system.run(schtasks, ['/delete', '/tn', name, '/f']);

      if (result.status !== 0 || isRegistered()) {
        throw new TaskSystemError('schtasks', result);
      }
    },
  };
}
