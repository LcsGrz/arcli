import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { assertSystemAllowed } from '../../process/system-guard';
import { copyFileToClipboard, copyToClipboard } from '../clipboard';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
vi.mock('../../process/system-guard', () => ({ assertSystemAllowed: vi.fn() }));

type SpawnResult = ReturnType<typeof spawnSync>;

const spawnMock = vi.mocked(spawnSync);
const OK = { error: undefined, status: 0 } as unknown as SpawnResult;
const MISSING = { error: new Error('ENOENT'), status: null } as unknown as SpawnResult;

afterEach(() => {
  spawnMock.mockReset();
  vi.mocked(assertSystemAllowed).mockReset();
});

describe('copyToClipboard', () => {
  it('en macOS usa pbcopy, sin shell y con plazo, y el texto va por la entrada, no como argumento', () => {
    const text = 'arcli fc --monto 1000 --cliente "Pérez; rm -rf"';

    spawnMock.mockReturnValue(OK);

    expect(copyToClipboard(text, 'darwin')).toBe(true);
    expect(spawnMock).toHaveBeenCalledWith(
      'pbcopy',
      [],
      expect.objectContaining({ input: text, shell: false, timeout: 2000 }),
    );
  });

  it('en Windows usa clip.exe de System32 por su ruta, con el texto en UTF-16LE y su BOM (tildes)', () => {
    spawnMock.mockReturnValue(OK);

    copyToClipboard('Pérez', 'win32', { SystemRoot: 'D:\\WINDOWS' });

    const [command, args, options] = spawnMock.mock.calls[0] ?? [];

    expect(command).toBe('D:\\WINDOWS\\System32\\clip.exe');
    expect(args).toEqual([]);
    expect(options?.input).toEqual(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Pérez', 'utf16le')]));
  });

  it('en Windows sin SystemRoot, la carpeta de Windows de siempre: nunca un clip.exe de la carpeta actual', () => {
    spawnMock.mockReturnValue(OK);

    copyToClipboard('arcli fc', 'win32', {});

    expect(spawnMock.mock.calls[0]?.[0]).toBe('C:\\Windows\\System32\\clip.exe');
  });

  it('en Linux prueba wl-copy, xclip y xsel en orden hasta que uno funcione', () => {
    spawnMock.mockReturnValueOnce(MISSING).mockReturnValueOnce(OK);

    expect(copyToClipboard('arcli fc', 'linux')).toBe(true);
    expect(spawnMock.mock.calls.map(([command, args]) => [command, args])).toEqual([
      ['wl-copy', []],
      ['xclip', ['-selection', 'clipboard']],
    ]);
  });

  it('si ninguna funciona (no esta, termina con error o se le vence el plazo), no copio', () => {
    spawnMock
      .mockReturnValueOnce(MISSING)
      .mockReturnValueOnce({ error: undefined, status: 1 } as unknown as SpawnResult)
      .mockReturnValueOnce({ error: new Error('ETIMEDOUT'), status: null } as unknown as SpawnResult);

    expect(copyToClipboard('arcli fc', 'linux')).toBe(false);
  });
});

describe('copyFileToClipboard', () => {
  /** Lo que cerraría un texto o correría algo si la ruta fuera parte de un script. */
  const NAME = 'Señor "Ñandú" d\'Arc; $(x) [1] 100%.pdf';
  const PATH = `/home/ana/Mis PDF/${NAME}`;
  const FAILED = { error: undefined, status: 1 } as unknown as SpawnResult;
  const calls = () =>
    spawnMock.mock.calls.map(([command, args, options]) => ({ args: args ?? [], command, options: options ?? {} }));

  it('en macOS la ruta es un argumento de osascript, no parte del script', () => {
    spawnMock.mockReturnValue(OK);

    expect(copyFileToClipboard(PATH, 'darwin')).toBe(true);

    const [{ args, command, options }] = calls() as [ReturnType<typeof calls>[number]];

    expect(command).toBe('/usr/bin/osascript');
    expect(args.slice(-2)).toEqual(['--', PATH]);
    expect(args.slice(0, -1).join('\n')).not.toContain('Señor');
    expect(args.join('\n')).toContain('fileURLWithPath:(item 1 of argv)');
    expect(options).toMatchObject({ shell: false, timeout: 10_000 });
  });

  it('en Windows la ruta va en una variable y PowerShell se llama por su ruta', () => {
    const path = `C:\\Users\\Ana\\Mis PDF\\${NAME}`;

    spawnMock.mockReturnValue(OK);

    expect(copyFileToClipboard(path, 'win32', { SystemRoot: 'D:\\WINDOWS' })).toBe(true);

    const [{ args, command, options }] = calls() as [ReturnType<typeof calls>[number]];
    const script = Buffer.from(args.at(-1) ?? '', 'base64').toString('utf16le');

    expect(command).toBe('D:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(script).toContain('Set-Clipboard -LiteralPath $env:ARCLI_COPIAR_ARCHIVO');
    expect(script).not.toContain('Señor');
    expect(options).toMatchObject({
      env: { ARCLI_COPIAR_ARCHIVO: path, SystemRoot: 'D:\\WINDOWS' },
      shell: false,
      timeout: 10_000,
      windowsHide: true,
    });
  });

  it('en Linux lo ofrece como archivo (text/uri-list), con wl-copy o xclip', () => {
    spawnMock.mockReturnValueOnce(MISSING).mockReturnValueOnce(OK);

    expect(copyFileToClipboard(PATH, 'linux')).toBe(true);
    expect(calls().map(({ args, command }) => [command, ...args])).toEqual([
      ['wl-copy', '--type', 'text/uri-list'],
      ['xclip', '-selection', 'clipboard', '-t', 'text/uri-list'],
    ]);

    const input = String(calls()[1]?.options.input);

    expect(input).toMatch(/^file:\/\/\/home\/ana\/Mis%20PDF\/Se%C3%B1or%20[^\s"]+\.pdf\r\n$/);
    expect(fileURLToPath(input.trim(), { windows: false })).toBe(PATH);
  });

  it('en Linux sin wl-copy ni xclip no se copia: no queda la ruta como texto', () => {
    spawnMock.mockReturnValue(MISSING);

    expect(copyFileToClipboard(PATH, 'linux')).toBe(false);
    expect(calls().map(({ command }) => command)).toEqual(['wl-copy', 'xclip']);
  });

  it.each(['darwin', 'win32'] as const)('en %s, si falla o no contesta, no se copió', (platform) => {
    spawnMock.mockReturnValueOnce(FAILED).mockReturnValueOnce(MISSING);

    expect(copyFileToClipboard(PATH, platform)).toBe(false);
    expect(copyFileToClipboard(PATH, platform)).toBe(false);
  });
});

it.each(['darwin', 'win32', 'linux'] as const)('desde un test, en %s no se toca el portapapeles', async (platform) => {
  const real = await vi.importActual<typeof import('../../process/system-guard')>('../../process/system-guard');

  vi.mocked(assertSystemAllowed).mockImplementation(real.assertSystemAllowed);
  spawnMock.mockReturnValue(OK);

  expect(copyToClipboard('arcli fc', platform)).toBe(false);
  expect(copyFileToClipboard('/tmp/factura.pdf', platform)).toBe(false);
  expect(spawnMock).not.toHaveBeenCalled();
});
