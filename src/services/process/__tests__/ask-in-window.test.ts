import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { askInWindow } from '../ask-in-window';
import { assertSystemAllowed } from '../system-guard';

/* La ventana para confirmar, con el proceso simulado: ninguna se abre. */

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));
vi.mock('../system-guard', () => ({ assertSystemAllowed: vi.fn() }));

/** Lo que puede traer el nombre de un cliente. */
const TEXT = '¿Emitimos?\nPara "Ñ" \'x\' $(calc) `id` $env:PATH <b>&amp;</b> \\n %s 😀\n--title=Otro';
const ACCEPT = 'Sí, emitir';
const DESKTOPS = {
  darwin: {},
  linux: { DISPLAY: ':0' },
  win32: { SystemRoot: 'D:\\Windows' },
} as const satisfies Partial<Record<NodeJS.Platform, NodeJS.ProcessEnv>>;
type System = keyof typeof DESKTOPS;
const SYSTEMS = Object.keys(DESKTOPS) as System[];

/** Cómo termina el programa que se abre. */
let outcome: { readonly error?: object; readonly stdout?: string } = {};
const closeInput = vi.fn();

beforeEach(() => {
  outcome = {};
  closeInput.mockClear();
  vi.mocked(assertSystemAllowed).mockReset();
  vi.mocked(execFile)
    .mockReset()
    .mockImplementation(((...[, , , done]: [unknown, unknown, unknown, (...result: unknown[]) => void]) => {
      queueMicrotask(() => done(outcome.error ?? null, outcome.stdout ?? ''));

      return { stdin: { end: closeInput } };
    }) as never);
});

const askOn = (system: System, signal = new AbortController().signal, env: NodeJS.ProcessEnv = DESKTOPS[system]) =>
  askInWindow({ accept: ACCEPT, signal, text: TEXT, timeoutMs: 1000 }, system, env);

const opened = () => {
  const [command, args, options] = vi.mocked(execFile).mock.calls[0] as unknown as [
    string,
    string[],
    { env: Record<string, string>; signal: AbortSignal; timeout: number },
  ];

  return { args, command, options };
};
const failed = (code: unknown) => ({ error: Object.assign(new Error('falló'), { code }) });

describe('los textos no se pegan en ningún script', () => {
  it('macOS: argumentos de `osascript`, después de `--`', async () => {
    await askOn('darwin');

    const { args, command } = opened();
    const end = args.indexOf('--');

    expect(command).toBe('/usr/bin/osascript');
    expect(args.slice(end)).toEqual(['--', TEXT, ACCEPT]);
    expect(args.slice(0, end).join('\n')).toContain('buttons {"No", accept} default button 1 cancel button 1');
    expect(args.slice(0, end).join('\n')).not.toContain('calc');
  });

  it('Windows: una variable, Cancelar por defecto y sin botones que se aprieten con una letra', async () => {
    await askOn('win32');

    const { args, command, options } = opened();
    const script = Buffer.from(args.at(-1) ?? '', 'base64').toString('utf16le');

    expect(command).toBe('D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(options.env).toEqual({ ...DESKTOPS.win32, ARCLI_VENTANA_TEXTO: expect.stringMatching(/^¿Emitimos\?\n/) });
    expect(options.env.ARCLI_VENTANA_TEXTO?.startsWith(`${TEXT}\n`)).toBe(true);
    expect(script).toContain("$env:ARCLI_VENTANA_TEXTO, 'ARCLI', 'OKCancel', 'Question', 'Button2'");
    expect(script).toContain("if ($reply -eq 'OK') { 'si' } elseif ($reply -eq 'Cancel') { 'no' }");
    expect(script).not.toContain('calc');
  });

  it.each([
    ['Sí, emitir', '¿Emitimos en testing la factura C por $ 1.000?'],
    ['Sí, cancelarla', '¿Cancelamos en testing la factura C por $ 1.000 que sale el 20/11/2026?'],
  ])(
    'Windows: el último renglón dice qué hace cada botón (%s), aunque el texto venga cortado',
    async (accept, asked) => {
      const text = `${asked}\n${'Dato: valor\n'.repeat(40)}Hay más datos que no entran acá (9).`;

      await askInWindow(
        { accept, signal: new AbortController().signal, text, timeoutMs: 1000 },
        'win32',
        DESKTOPS.win32,
      );

      expect(opened().options.env.ARCLI_VENTANA_TEXTO).toBe(
        `${text}\n\nAceptar: ${accept}. Cancelar: no se hace nada.`,
      );
    },
  );

  it('Linux: un argumento de `zenity`, sin leerlo como formato', async () => {
    await askOn('linux');

    const { args, command } = opened();

    expect(command).toBe('zenity');
    expect(args).toEqual(expect.arrayContaining(['--no-markup', '--default-cancel', '--cancel-label=No']));
    expect(args.slice(-3)).toEqual([`--ok-label=${ACCEPT}`, '--cancel-label=No', `--text=${TEXT}`]);
  });

  it.each(SYSTEMS)('%s: sin shell, con tiempo límite y sin dejar la entrada abierta', async (system) => {
    await askOn(system);

    expect(opened().options).toMatchObject({ timeout: 1000 });
    expect(opened().options).not.toHaveProperty('shell');
    expect(closeInput).toHaveBeenCalledOnce();
  });
});

describe('solo el botón del sí es un sí', () => {
  it.each<[System, typeof outcome, string]>([
    ['darwin', { stdout: 'si\n' }, 'si'],
    ['darwin', { stdout: 'no\n' }, 'no'],
    ['darwin', { stdout: '' }, 'sin-ventana'],
    ['darwin', { stdout: 'si, claro' }, 'sin-ventana'],
    ['darwin', { ...failed(1), stdout: 'si\n' }, 'sin-ventana'],
    ['win32', { stdout: 'si\r\n' }, 'si'],
    ['win32', { stdout: 'no\r\n' }, 'no'],
    ['win32', { stdout: 'OK' }, 'sin-ventana'],
    ['win32', { ...failed(1), stdout: 'si' }, 'sin-ventana'],
    ['linux', {}, 'si'],
    ['linux', failed(1), 'no'],
    ['linux', failed(5), 'sin-ventana'],
    ['linux', failed(255), 'sin-ventana'],
    ['linux', failed('ENOENT'), 'sin-ventana'],
    // Lo cortó una señal de afuera.
    ['linux', failed(null), 'sin-ventana'],
  ])('%s con %j: %s', async (system, result, answer) => {
    outcome = result;

    await expect(askOn(system)).resolves.toBe(answer);
  });

  it.each(SYSTEMS)('%s: si vence el tiempo no contesta, aunque haya salido un sí', async (system) => {
    outcome = { error: Object.assign(new Error('x'), { code: null, killed: true }), stdout: 'si' };

    await expect(askOn(system)).resolves.toBe('sin-respuesta');
  });

  it.each(SYSTEMS)('%s: si se cancela mientras está abierta, tampoco', async (system) => {
    const controller = new AbortController();
    const answer = askOn(system, controller.signal);

    controller.abort();
    outcome = { stdout: 'si' };

    await expect(answer).resolves.toBe('sin-respuesta');
    // El proceso, y con él la ventana, lo cierra Node con esta señal.
    expect(opened().options.signal).toBe(controller.signal);
  });
});

describe('no se abre', () => {
  it.each(SYSTEMS)('%s: cancelado antes', async (system) => {
    await expect(askOn(system, AbortSignal.abort())).resolves.toBe('sin-respuesta');
    expect(execFile).not.toHaveBeenCalled();
  });

  it.each<[System, NodeJS.ProcessEnv]>([
    ...SYSTEMS.flatMap((system): Array<[System, NodeJS.ProcessEnv]> => [
      [system, { ...DESKTOPS[system], SSH_CONNECTION: '1.2.3.4 1 5.6.7.8 22' }],
      [system, { ...DESKTOPS[system], CI: 'true' }],
    ]),
    ['linux', {}],
  ])('%s sin una pantalla delante: %j', async (system, env) => {
    await expect(askOn(system, undefined, env)).resolves.toBe('sin-ventana');
    expect(execFile).not.toHaveBeenCalled();
  });

  it('en Linux alcanza con Wayland', async () => {
    await expect(askOn('linux', undefined, { WAYLAND_DISPLAY: 'wayland-0' })).resolves.toBe('si');
  });

  it('si el programa no se puede lanzar', async () => {
    vi.mocked(execFile).mockImplementation(() => {
      throw new Error('EACCES');
    });

    await expect(askOn('darwin')).resolves.toBe('sin-ventana');
  });

  it.each(SYSTEMS)('%s: desde un test', async (system) => {
    const { assertSystemAllowed: real, NO_SYSTEM_VARIABLE } =
      await vi.importActual<typeof import('../system-guard')>('../system-guard');

    vi.mocked(assertSystemAllowed).mockImplementation(real);

    await expect(askOn(system)).resolves.toBe('sin-ventana');
    expect(execFile).not.toHaveBeenCalled();

    // Y para el `arcli` compilado que lanzan los tests, la variable.
    expect(process.env[NO_SYSTEM_VARIABLE]).toBe('1');
    expect(readFileSync(resolve('vitest.arca.config.ts'), 'utf8')).toContain(`${NO_SYSTEM_VARIABLE}: '1'`);
    expect(readFileSync(resolve('src/__tests__/e2e-setup.ts'), 'utf8')).toContain(
      "process.env[NO_SYSTEM_VARIABLE] = '1'",
    );
  });
});
