import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';

import { openUrl } from '../open-url';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));

const URL = 'https://example.com/a?b=1&c=2';
const child = Object.assign(new EventEmitter(), { unref: vi.fn() });

beforeEach(() => {
  vi.mocked(spawn)
    .mockReset()
    .mockReturnValue(child as never);
});

it.each([
  ['darwin', '/usr/bin/open'],
  ['linux', 'xdg-open'],
  ['win32', 'D:\\Windows\\explorer.exe'],
] as const)('en %s, abre la página con su programa, sin shell', (platform, command) => {
  openUrl(URL, platform, { SystemRoot: 'D:\\Windows' });

  expect(spawn).toHaveBeenCalledExactlyOnceWith(command, [URL], { detached: true, shell: false, stdio: 'ignore' });
  expect(child.unref).toHaveBeenCalled();
});

it('sin un navegador para abrirla, sigue', () => {
  openUrl(URL, 'linux', {});

  expect(() => child.emit('error', new Error('ENOENT'))).not.toThrow();
});
