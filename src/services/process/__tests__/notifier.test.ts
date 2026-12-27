import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';

import { notify } from '../notifier';
import { assertSystemAllowed } from '../system-guard';

/** Qué programa se corre y con qué, sin correr ninguno: los textos nunca van pegados en un script. */
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: vi.fn(),
}));
vi.mock('../system-guard', () => ({ assertSystemAllowed: vi.fn() }));

const TITLE = 'ARCLI';
/** Lo que en cada sistema cerraría un texto o correría algo si fuera parte del script. */
const TEXT = "--x\" & '$(touch /tmp/x)' `y` %PATH%\nFactura C por $ 1.000";

const ends = (event: 'close' | 'error', value: unknown) =>
  vi.mocked(spawn).mockImplementation(() => {
    const child = new EventEmitter();

    queueMicrotask(() => child.emit(event, value));

    return child as ReturnType<typeof spawn>;
  });
const lastCall = () => {
  const [command, args, options] = vi.mocked(spawn).mock.lastCall!;

  return { args, command, options };
};

beforeEach(() => {
  vi.mocked(spawn).mockReset();
  vi.mocked(assertSystemAllowed).mockReset();
  ends('close', 0);
});

it('en Mac los textos son argumentos del script', async () => {
  expect(await notify(TITLE, TEXT, 'darwin')).toBe(true);
  expect(lastCall()).toMatchObject({
    args: [
      '-e',
      'on run argv',
      '-e',
      'display notification (item 2 of argv) with title (item 1 of argv)',
      '-e',
      'end run',
      TITLE,
      TEXT,
    ],
    command: '/usr/bin/osascript',
  });
});

it('en Windows van en variables, sin ventana', async () => {
  await notify(TITLE, TEXT, 'win32');

  const { args, command, options } = lastCall();
  const script = Buffer.from(args.at(-1)!, 'base64').toString('utf16le');

  expect(command).toMatch(/powershell\.exe$/);
  expect(args.at(-2)).toBe('-EncodedCommand');
  expect(script).toContain('$env:ARCLI_AVISO_TITULO, $env:ARCLI_AVISO_TEXTO');
  expect(script).not.toContain('Factura');
  expect(options).toMatchObject({
    env: { ARCLI_AVISO_TEXTO: TEXT, ARCLI_AVISO_TITULO: TITLE },
    windowsHide: true,
  });
});

it('en Linux un texto que empieza con guiones no es una opción', async () => {
  await notify(TITLE, TEXT, 'linux');
  expect(lastCall()).toMatchObject({ args: ['--app-name=ARCLI', '--', TITLE, TEXT], command: 'notify-send' });
});

it('sin el programa, con un error o desde un test, dice que no se pudo y no falla', async () => {
  ends('error', new Error('ENOENT'));
  expect(await notify(TITLE, TEXT, 'linux')).toBe(false);

  ends('close', 1);
  expect(await notify(TITLE, TEXT, 'darwin')).toBe(false);

  vi.mocked(spawn).mockClear();
  vi.mocked(assertSystemAllowed).mockImplementation(() => {
    throw new Error('no desde un test');
  });
  expect(await notify(TITLE, TEXT, 'darwin')).toBe(false);
  expect(spawn).not.toHaveBeenCalled();
});
