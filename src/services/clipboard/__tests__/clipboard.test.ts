import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyText, copyToClipboard, isSshSession, osc52Sequence } from '../clipboard';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));

type SpawnResult = ReturnType<typeof spawnSync>;

const spawnMock = vi.mocked(spawnSync);
const OK = { error: undefined, status: 0 } as unknown as SpawnResult;
const MISSING = { error: new Error('ENOENT'), status: null } as unknown as SpawnResult;

afterEach(() => {
  spawnMock.mockReset();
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

  it('en Windows usa clip.exe con el texto en UTF-16LE y su BOM, para que las tildes no se rompan', () => {
    spawnMock.mockReturnValue(OK);

    copyToClipboard('Pérez', 'win32');

    const [command, args, options] = spawnMock.mock.calls[0] ?? [];

    expect(command).toBe('clip.exe');
    expect(args).toEqual([]);
    expect(options?.input).toEqual(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Pérez', 'utf16le')]));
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

describe('copyText', () => {
  it('con la herramienta del sistema es "copiado", y no manda nada a la terminal', () => {
    const terminal = vi.fn();

    spawnMock.mockReturnValue(OK);

    expect(copyText('arcli fc', { env: { SSH_TTY: '/dev/ttys001' }, platform: 'darwin', terminal })).toBe('copiado');
    expect(terminal).not.toHaveBeenCalled();
  });

  it('por SSH, si la herramienta no anda, le pide a la terminal con OSC 52: "enviado", no "copiado"', () => {
    const terminal = vi.fn();

    spawnMock.mockReturnValue(MISSING);

    expect(copyText('arcli fc', { env: { SSH_CONNECTION: '1 2 3 4' }, platform: 'linux', terminal })).toBe('enviado');
    expect(terminal).toHaveBeenCalledWith(osc52Sequence('arcli fc'));
  });

  it('sin SSH, o sin terminal a donde mandarlo, es "fallo"', () => {
    const terminal = vi.fn();

    spawnMock.mockReturnValue(MISSING);

    expect(copyText('arcli fc', { env: {}, platform: 'linux', terminal })).toBe('fallo');
    expect(copyText('arcli fc', { env: { SSH_TTY: '/dev/pts/0' }, platform: 'linux', terminal: undefined })).toBe(
      'fallo',
    );
    expect(terminal).not.toHaveBeenCalled();
  });
});

describe('OSC 52', () => {
  it('va en base64 de UTF-8, para el portapapeles (c)', () => {
    expect(osc52Sequence('Pérez')).toBe(`\u001B]52;c;${Buffer.from('Pérez').toString('base64')}\u0007`);
  });

  it('SSH se detecta por SSH_TTY o SSH_CONNECTION', () => {
    expect(isSshSession({ SSH_TTY: '/dev/pts/0' })).toBe(true);
    expect(isSshSession({ SSH_CONNECTION: '1 2 3 4' })).toBe(true);
    expect(isSshSession({})).toBe(false);
  });
});
