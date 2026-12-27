import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

import { createFakeTaskSystem } from '../../../testing/fake-task-system';
import { at } from '../../../testing/indices';
import { formatActivateQuestionAsText } from '../scheduled-task.presenter';

import { decodeScript, PATHS, taskOn } from './scheduled-task.fixture';

/** `C:\\Users\\Ana`: cada usuario de la computadora tiene la suya. */
const NAME = 'ARCLI programadas-f92e7f18';
const RUNNER = 'C:\\datos\\programadas\\correr.js';

it('la tarea: del usuario, sin administrador, sin ventana y también a batería', async () => {
  const { system, task } = taskOn('win32');

  expect(await task.activate()).toBe('activated');
  expect(system.commands).toHaveLength(1);
  expect(at(system.commands, 0)).toMatch(
    /^C:\\Windows\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe -NoProfile -NonInteractive -EncodedCommand /,
  );
  expect(decodeScript(at(system.commands, 0))).toBe(`$ErrorActionPreference = 'Stop'
$action = New-ScheduledTaskAction -Execute 'C:\\Windows\\System32\\wscript.exe' -Argument '//B //Nologo //E:JScript "${RUNNER}"'
$trigger = New-ScheduledTaskTrigger -Once -At ([DateTime]::Today.AddMinutes(10)) -RepetitionInterval (New-TimeSpan -Hours 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1)
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName '${NAME}' -Description 'Emite los comprobantes programados de ARCLI.' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null`);
});

it('una carpeta con comillas y acentos en el script de PowerShell', async () => {
  const { system, task } = taskOn('win32', { folder: "C:\\José's\\programadas" });

  await task.activate();
  expect(decodeScript(at(system.commands, 0))).toContain(`"C:\\José''s\\programadas\\correr.js"'`);
});

it('el lanzador es ASCII y no pone ninguna ruta en la línea, donde un % se reemplaza', async () => {
  const { system, task } = taskOn('win32', { environment: { ARCLI_CONFIG_DIR: 'C:\\José' } });

  await task.activate();

  const runner = system.files.get(RUNNER) ?? '';

  expect(runner).toMatch(/^[\r\n\x20-\x7e]*$/);
  expect(runner).toBe(
    [
      '// Lo creo `arcli programadas activar`. Para sacarlo: `arcli programadas desactivar`.',
      'var shell = new ActiveXObject("WScript.Shell");',
      'var variables = shell.Environment("Process");',
      'variables("ARCLI_CONFIG_DIR") = "C:\\\\Jos\\u00e9";',
      'variables("ARCLI_EMISOR") = "";',
      'variables("NO_UPDATE_NOTIFIER") = "1";',
      'variables("ARCLI_TAREA") = "1";',
      'variables("ARCLI_TAREA_0") = "C:\\\\Program Files\\\\nodejs\\\\node.exe";',
      `variables("ARCLI_TAREA_1") = "C:\\\\Users\\\\Jos\\u00e9 Pepe & C\\u00eda's 100% $HOME\\\\arcli\\\\dist\\\\cli\\\\index.js";`,
      'variables("ARCLI_TAREA_2") = "programadas";',
      'variables("ARCLI_TAREA_3") = "correr";',
      'WScript.Quit(shell.Run("\\"%ARCLI_TAREA_0%\\" \\"%ARCLI_TAREA_1%\\" \\"%ARCLI_TAREA_2%\\" \\"%ARCLI_TAREA_3%\\"", 0, true));',
      '',
    ].join('\r\n'),
  );
});

it('lo que corre es ARCLI, con la ventana oculta, y sale con su código', async () => {
  const { system, task } = taskOn('win32');

  await task.activate();

  const variables = new Map<string, string>();
  const runs: unknown[] = [];
  // `variables("X") = "y"` vale en JScript y no en JavaScript.
  const script = (system.files.get(RUNNER) ?? '').replace(/^variables\((".*?")\) = (.*);\r$/gm, 'set($1, $2);');

  runInNewContext(script, {
    ActiveXObject: function ActiveXObject() {
      return {
        Environment: () => undefined,
        Run: (...args: unknown[]) => {
          runs.push(args);

          return 7;
        },
      };
    },
    set: (name: string, value: string) => variables.set(name, value),
    WScript: { Quit: (code: number) => runs.push(code) },
  });

  const [[line, style, waits], code] = runs as [[string, number, boolean], number];

  // Como lo hace Windows: una sola pasada.
  expect(line.replace(/%(\w+)%/g, (_match, name: string) => variables.get(name) ?? '')).toBe(
    `"${PATHS.win32.nodePath}" "${PATHS.win32.cliPath}" "programadas" "correr"`,
  );
  expect([style, waits, code]).toEqual([0, true, 7]);
});

it('sacarla', async () => {
  const { system, task } = taskOn('win32');

  await task.activate();
  system.commands.length = 0;

  expect(await task.deactivate()).toBe(true);
  expect(system.commands).toContain(`C:\\Windows\\System32\\schtasks.exe /delete /tn ${NAME} /f`);
  expect(system.files.has(RUNNER)).toBe(false);
});

it('antes de pedir permiso dice que queda en el Programador de tareas, con su nombre', () => {
  const { task } = taskOn('win32');

  expect(formatActivateQuestionAsText(task.status(), 0).replace(/[\s│┃╎╏]+/g, ' ')).toMatch(
    /Queda en el Programador de tareas de Windows, como "ARCLI programadas-f92e7f18", y en C:/,
  );
});

it('la que deshabilitaron no está activa; activarla la habilita y desactivarla la saca igual', async () => {
  const { system, task } = taskOn('win32');

  await task.activate();
  system.disabled = true;
  expect(task.status()).toMatchObject({ active: false, allowed: true });

  expect(await task.activate()).toBe('activated');
  expect(task.status().active).toBe(true);

  system.disabled = true;
  expect(await task.deactivate()).toBe(true);
  expect(system.loaded).toBe(false);
});

it('dos usuarios de la misma computadora no se pisan', async () => {
  const names = await Promise.all(
    ['C:\\Users\\José', 'C:\\Users\\Beto'].map(async (home) => {
      const { system, task } = taskOn('win32', {}, createFakeTaskSystem('win32', { home }));

      await task.activate();

      return /-TaskName '(.*?)'/.exec(decodeScript(at(system.commands, -1)))?.[1];
    }),
  );

  expect(new Set(names).size).toBe(2);
  names.forEach((name) => expect(name).toMatch(/^ARCLI programadas-[0-9a-f]{8}$/));
});
