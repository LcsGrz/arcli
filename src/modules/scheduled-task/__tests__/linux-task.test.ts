import { expect, it } from 'vitest';

import { createFakeTaskSystem } from '../../../testing/fake-task-system';

import { taskOn } from './scheduled-task.fixture';

const FOLDER = '/home/ana/.config/systemd/user';

it('el timer y el servicio, con una ruta con espacios, acentos, comillas, $ y %', async () => {
  const { system, task } = taskOn('linux', { environment: { ARCLI_CONFIG_DIR: '/home/José/100% "x"\\y' } });

  expect(await task.activate()).toBe('activated');
  expect(system.files.get(`${FOLDER}/arcli-programadas.timer`))
    .toBe(`# Lo creó \`arcli programadas activar\`. Para sacarlo: \`arcli programadas desactivar\`.
[Unit]
Description=Emite los comprobantes programados de ARCLI

[Timer]
OnCalendar=*-*-* *:10:00
Persistent=true

[Install]
WantedBy=timers.target
`);
  expect(system.files.get(`${FOLDER}/arcli-programadas.service`))
    .toBe(`# Lo creó \`arcli programadas activar\`. Para sacarlo: \`arcli programadas desactivar\`.
[Unit]
Description=Emite los comprobantes programados de ARCLI

[Service]
Type=oneshot
Environment="ARCLI_CONFIG_DIR=/home/José/100%% \\"x\\"\\\\y"
Environment="ARCLI_EMISOR="
Environment="NO_UPDATE_NOTIFIER=1"
Environment="ARCLI_TAREA=1"
# Con ":" un "$" de una ruta queda como es.
ExecStart=":/usr/bin/node" "/home/José \\"Pepe\\" & Cía's 100%% $HOME/arcli/dist/cli/index.js" "programadas" "correr"
StandardOutput=null
TimeoutStopSec=120
`);
  expect(system.commands).toEqual([
    'systemctl --user show --property=Version',
    'systemctl --user daemon-reload',
    'systemctl --user enable arcli-programadas.timer',
    'systemctl --user restart arcli-programadas.timer',
  ]);
});

it('una XDG_CONFIG_HOME de la terminal no cambia dónde la busca systemd', async () => {
  const system = createFakeTaskSystem('linux');
  const { task } = taskOn('linux', {}, Object.assign(system, { configHome: '/otra' }));

  await task.activate();
  expect(task.status().path).toBe(`${FOLDER}/arcli-programadas.timer`);
});

it('sin systemd no instala nada: lo explica y da la línea de cron', async () => {
  const system = createFakeTaskSystem('linux');

  system.fails = /systemctl/;

  const { task } = taskOn('linux', { environment: { ARCLI_CONFIG_DIR: '/a b' } }, system);

  expect(task.canActivate()).toBe(false);
  await expect(task.activate()).rejects.toMatchObject({
    code: 'SCHEDULED_TASK_ERROR',
    message: expect.stringContaining('systemd') as string,
    suggestion: expect.stringContaining(
      `10 * * * * ARCLI_CONFIG_DIR='/a b' ARCLI_EMISOR='' NO_UPDATE_NOTIFIER=1 ARCLI_TAREA=1 /usr/bin/node '/home/José "Pepe" & Cía'\\''s 100\\% $HOME/arcli/dist/cli/index.js' programadas correr`,
    ) as string,
  });
  expect(system.files.size).toBe(0);
});

it('sacarla borra también la marca de la última vez', async () => {
  const { system, task } = taskOn('linux');

  await task.activate();
  system.commands.length = 0;

  expect(await task.deactivate()).toBe(true);
  expect(system.commands).toEqual([
    'systemctl --user stop arcli-programadas.timer',
    'systemctl --user disable arcli-programadas.timer',
    'systemctl --user is-active --quiet arcli-programadas.timer',
    'systemctl --user show --property=Version',
    'systemctl --user clean --what=state arcli-programadas.timer',
    // Si la última vuelta terminó mal, no queda entre los que fallaron.
    'systemctl --user reset-failed arcli-programadas.service',
    'systemctl --user daemon-reload',
  ]);
  expect([...system.files.keys()]).toEqual(['/datos/programadas/tarea.json']);
});

it('que no haya nada que limpiar no frena sacarla', async () => {
  const { system, task } = taskOn('linux');

  await task.activate();
  system.fails = /clean|reset-failed/;

  expect(await task.deactivate()).toBe(true);
});

it('sin poder hablar con systemd no dice que la sacó', async () => {
  const { system, task } = taskOn('linux');

  await task.activate();
  system.fails = /systemctl/;

  await expect(task.deactivate()).rejects.toMatchObject({ code: 'SCHEDULED_TASK_ERROR' });
});
