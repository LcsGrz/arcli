import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyText, copyToClipboard } from '../clipboard';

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
  it('con la herramienta del sistema es "copiado"; si no anda, "fallo"', () => {
    spawnMock.mockReturnValueOnce(OK);
    expect(copyText('arcli fc', 'darwin')).toBe('copiado');

    spawnMock.mockReturnValue(MISSING);
    expect(copyText('arcli fc', 'linux')).toBe('fallo');
  });
});
