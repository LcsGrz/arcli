import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

import { taskOn } from './scheduled-task.fixture';

const PLIST = '/home/ana/Library/LaunchAgents/com.github.lcsgrz.arcli.programadas.plist';
const SERVICE = 'gui/501/com.github.lcsgrz.arcli.programadas';

it('el LaunchAgent, con una ruta con espacios, acentos, comillas, & y %', async () => {
  const { system, task } = taskOn('darwin', { environment: { ARCLI_CONFIG_DIR: '/Users/José/a & b' } });

  expect(await task.activate()).toBe('activated');
  expect(system.files.get(PLIST)).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Lo creó \`arcli programadas activar\`. Para sacarlo: \`arcli programadas desactivar\`. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.github.lcsgrz.arcli.programadas</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/José "Pepe" &amp; Cía's 100% $HOME/arcli/dist/cli/index.js</string>
    <string>programadas</string>
    <string>correr</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>ARCLI_CONFIG_DIR</key>
    <string>/Users/José/a &amp; b</string>
    <key>ARCLI_EMISOR</key>
    <string></string>
    <key>NO_UPDATE_NOTIFIER</key>
    <string>1</string>
    <key>ARCLI_TAREA</key>
    <string>1</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Minute</key>
    <integer>10</integer>
  </dict>
  <key>ExitTimeOut</key>
  <integer>120</integer>
</dict>
</plist>
`);
  expect(system.commands).toEqual([
    `/bin/launchctl print ${SERVICE}`,
    `/bin/launchctl enable ${SERVICE}`,
    `/bin/launchctl bootstrap gui/501 ${PLIST}`,
  ]);
});

// `plutil` solo lee: no carga nada.
it.runIf(process.platform === 'darwin')('macOS lo entiende, con las rutas como son', async () => {
  const { system, task } = taskOn('darwin');

  await task.activate();

  const parsed = JSON.parse(
    execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], {
      encoding: 'utf8',
      input: system.files.get(PLIST),
    }),
  ) as { readonly ProgramArguments: readonly string[] };

  expect(parsed.ProgramArguments[1]).toBe(`/Users/José "Pepe" & Cía's 100% $HOME/arcli/dist/cli/index.js`);
});

it('con otra ruta la saca, espera y la vuelve a cargar', async () => {
  const { system, task } = taskOn('darwin');

  await task.activate();
  system.commands.length = 0;

  const moved = taskOn('darwin', { arcli: { cliPath: '/nuevo/index.js', nodePath: '/nuevo/node' } }, system);

  expect(await moved.task.activate()).toBe('updated');
  expect(system.files.get(PLIST)).toContain('<string>/nuevo/node</string>');
  expect(system.commands).toEqual([
    `/bin/launchctl print ${SERVICE}`,
    `/bin/launchctl print ${SERVICE}`,
    `/bin/launchctl bootout ${SERVICE}`,
    `/bin/launchctl print ${SERVICE}`,
    `/bin/launchctl enable ${SERVICE}`,
    `/bin/launchctl bootstrap gui/501 ${PLIST}`,
  ]);
});

it('si macOS no la saca, lo dice en lugar de esperar para siempre', async () => {
  const { system, task } = taskOn('darwin');

  await task.activate();
  system.fails = /bootout/;

  await expect(task.deactivate()).rejects.toMatchObject({
    code: 'SCHEDULED_TASK_ERROR',
    message: expect.stringContaining('Input/output error') as string,
  });
  expect(system.files.has(PLIST)).toBe(true);
});
