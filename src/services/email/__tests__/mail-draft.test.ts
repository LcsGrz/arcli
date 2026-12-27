import { execFile, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EmailDraft } from '../../../modules/email/email-draft';
import { createMailDrafter } from '../mail-draft';

/* El borrador, con el proceso simulado: ningún programa se abre. */

vi.unmock('../mail-draft');
vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }));

const DRAFT: EmailDraft = {
  attachmentPaths: ['/tmp/Facturas ñ/Factura C.pdf'],
  subject: 'Factura C de "Ana" & $(whoami) — ñandú',
  text: 'Hola:\n\n`rm -rf` ; 100% é + #1',
  to: ['ana@ejemplo.com', 'juan+f@ejemplo.com'],
};

/** Cómo sale cada programa que se lanza, en orden: su código, o `error` si no se puede ejecutar. */
let exits: Array<number | 'error'> = [];
let script: { readonly error?: Error; readonly stdout?: string } = {};

beforeEach(() => {
  exits = [];
  script = { stdout: 'abierto\n' };
  vi.mocked(spawn)
    .mockReset()
    .mockImplementation((() => {
      const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
      const exit = exits.shift() ?? 0;

      queueMicrotask(() => (exit === 'error' ? child.emit('error', new Error('ENOENT')) : child.emit('exit', exit)));

      return child;
    }) as never);
  vi.mocked(execFile)
    .mockReset()
    .mockImplementation(((_file: string, _args: unknown, _options: unknown, done: (...result: unknown[]) => void) => {
      done(script.error ?? null, script.stdout ?? '');
    }) as never);
});

afterEach(() => {
  for (const [, , options] of vi.mocked(spawn).mock.calls) {
    expect(options).toMatchObject({ shell: false });
  }
});

const spawned = () => vi.mocked(spawn).mock.calls.map(([command, args]) => [command, args]);
const link = () => new URL(String(vi.mocked(spawn).mock.calls[0]?.[1].at(-1)));

describe('en una Mac con Mail', () => {
  it('arma el borrador con los datos como argumentos, sin shell y sin pedir que se envíe', async () => {
    await expect(createMailDrafter('darwin').open(DRAFT)).resolves.toEqual({ attached: true });

    expect(execFile).toHaveBeenCalledTimes(1);

    const [file, args, options] = vi.mocked(execFile).mock.calls[0] as unknown as [string, string[], object];
    const code = String(args[3]);

    expect(file).toBe('/usr/bin/osascript');
    expect(args.slice(0, 3)).toEqual(['-l', 'JavaScript', '-e']);
    expect(args.slice(4)).toEqual(['1', ...DRAFT.attachmentPaths, DRAFT.subject, DRAFT.text, ...DRAFT.to]);
    expect(options).toMatchObject({ timeout: 30_000 });
    expect(options).not.toHaveProperty('shell');
    expect(code).toContain('com.apple.share.Mail.compose');
    expect(code).not.toContain('whoami');
    expect(code).not.toMatch(/send|enviar/i);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('con varios archivos, los adjunta todos; sin ninguno, el borrador va solo', async () => {
    const paths = ['/tmp/lista.csv', '/tmp/pdf/-raro.pdf'];

    await expect(createMailDrafter('darwin').open({ ...DRAFT, attachmentPaths: paths })).resolves.toEqual({
      attached: true,
    });
    await expect(createMailDrafter('darwin').open({ ...DRAFT, attachmentPaths: [] })).resolves.toEqual({
      attached: false,
    });

    const [several, none] = vi.mocked(execFile).mock.calls.map((call) => (call[1] as unknown as string[]).slice(4));

    expect(several).toEqual(['2', ...paths, DRAFT.subject, DRAFT.text, ...DRAFT.to]);
    expect(none).toEqual(['0', DRAFT.subject, DRAFT.text, ...DRAFT.to]);
    expect(spawn).not.toHaveBeenCalled();
  });

  it.each<[string, typeof script]>([
    ['otro programa de correo', { stdout: 'otro\n' }],
    ['Mail no puede', { stdout: 'no puede\n' }],
    ['el guion falla o no termina', { error: new Error('timeout') }],
  ])('%s: abre un `mailto:` y muestra el PDF', async (_name, answer) => {
    script = answer;

    await expect(createMailDrafter('darwin').open(DRAFT)).resolves.toEqual({ attached: false, textLeftOut: false });
    expect(spawned()).toEqual([
      ['/usr/bin/open', [link().href]],
      ['/usr/bin/open', ['-R', ...DRAFT.attachmentPaths]],
    ]);
  });
});

describe('sin Mail', () => {
  it('codifica destinatarios, asunto y texto: cada dato llega como se escribió', async () => {
    await createMailDrafter('linux').open(DRAFT);

    const url = link();

    expect(execFile).not.toHaveBeenCalled();
    expect(url.protocol).toBe('mailto:');
    expect(url.pathname).toBe('ana@ejemplo.com,juan%2Bf@ejemplo.com');
    expect(url.href).not.toMatch(/[\s"`]/);

    const [subject, body] = url.search.slice(1).split('&');

    expect(decodeURIComponent(subject ?? '')).toBe(`subject=${DRAFT.subject}`);
    expect(decodeURIComponent(body ?? '')).toBe(`body=${DRAFT.text.replaceAll('\n', '\r\n')}`);
  });

  it('en Linux abre la carpeta del PDF', async () => {
    await createMailDrafter('linux').open(DRAFT);

    expect(spawned()).toEqual([
      ['xdg-open', [link().href]],
      ['xdg-open', ['/tmp/Facturas ñ']],
    ]);
  });

  it('en Windows, el `mailto:` va por su manejador y el PDF marcado en el Explorador', async () => {
    await createMailDrafter('win32', { SystemRoot: 'D:\\Windows' }).open(DRAFT);

    expect(spawned()).toEqual([
      ['D:\\Windows\\System32\\rundll32.exe', ['url.dll,FileProtocolHandler', link().href]],
      ['D:\\Windows\\explorer.exe', [`/select,"${DRAFT.attachmentPaths[0]}"`]],
    ]);
    expect(vi.mocked(spawn).mock.calls[1]?.[2]).toMatchObject({ windowsVerbatimArguments: true });
  });

  it('en Windows, con un texto muy largo queda solo el asunto', async () => {
    const long = { ...DRAFT, text: 'ñ'.repeat(600) };

    await expect(createMailDrafter('win32').open(long)).resolves.toEqual({ attached: false, textLeftOut: true });

    const url = String(vi.mocked(spawn).mock.calls[0]?.[1].at(-1));

    expect(url).not.toContain('body=');
    expect(url.length).toBeLessThan(2000);
    await expect(createMailDrafter('linux').open(long)).resolves.toEqual({ attached: false, textLeftOut: false });
  });

  it.each<[string, number | 'error']>([
    ['no está el programa', 'error'],
    ['termina con error', 3],
  ])('%s: falla y no muestra la carpeta', async (_name, exit) => {
    exits = [exit];

    await expect(createMailDrafter('linux').open(DRAFT)).rejects.toThrow('programa de correo');
    expect(spawn).toHaveBeenCalledTimes(1);
  });
});

it.each<NodeJS.Platform>(['darwin', 'linux', 'win32'])('cortado antes, en %s no abre nada', async (platform) => {
  await expect(createMailDrafter(platform).open(DRAFT, AbortSignal.abort())).rejects.toThrow();
  expect(execFile).not.toHaveBeenCalled();
  expect(spawn).not.toHaveBeenCalled();
});

it('cortado mientras arma el de Mail, no sigue con otro', async () => {
  const controller = new AbortController();

  vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
    controller.abort();
    (args[3] as (error: Error) => void)(new Error('abortado'));
  }) as never);

  await expect(createMailDrafter('darwin').open(DRAFT, controller.signal)).rejects.toThrow();
  expect(spawn).not.toHaveBeenCalled();
});
