import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { tryOpenUrl } from '../../services/browser/open-url';
import { copyToClipboard } from '../../services/clipboard/clipboard';
import { mockPdfRender } from '../../testing/pdf-renderer';
import { stripAnsi } from '../../ui';
import { reportCliError } from '../error-output';
import { createProgram } from '../program';

import { mirrorArca } from './arca-mirror.fixture';
import { CLIENT_CUIT, CLOCK_CONFIG, sdk, useClockFixture } from './clock.fixture';

/**
 * `arcli whatsapp <tipo> <numero>` por el CLI entero, con un ARCA falso. Nada abre el navegador ni toca el
 * portapapeles: los dos están simulados. Los teléfonos son inventados.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('./clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../interactive/list-select', () => ({ listSelect: vi.fn() }));
vi.mock('../../services/browser/open-url', () => ({
  openUrl: vi.fn(),
  revealFile: vi.fn(),
  tryOpenUrl: vi.fn(async () => true),
}));
vi.mock('../../services/clipboard/clipboard', () => ({ copyToClipboard: vi.fn(() => true) }));

type Json = Record<string, unknown>;

const profile = useClockFixture();
const open = vi.mocked(tryOpenUrl);
const copy = vi.mocked(copyToClipboard);
const tty = [process.stdin.isTTY, process.stdout.isTTY] as const;

const flat = (text: string) => text.replace(/[│┃║╏╎┊▎╭╮╰╯─\s]+/g, ' ').trim();
const pdfFolder = () => join(profile.configDirectory, 'pdf');
const terminal = (isTTY: boolean) => {
  process.stdin.isTTY = isTTY;
  process.stdout.isTTY = isTTY;
};

function configure(extra: Json = {}): void {
  profile.writeConfig(
    profile.configWith(profile.healthy, {
      ...CLOCK_CONFIG,
      emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' },
      entornoPorDefecto: 'produccion',
      pdfCarpeta: pdfFolder(),
      ...extra,
    }),
  );
}

async function run(...args: readonly string[]) {
  const [stdoutStart, stderrStart] = [profile.stdout.length, profile.stderr.length];
  let code = 0;

  try {
    await createProgram().parseAsync(['node', 'arcli', ...args]);
  } catch (error) {
    code = reportCliError(error, args.includes('--json'));
  }

  return {
    code,
    stderr: stripAnsi(profile.stderr.slice(stderrStart)),
    stdout: stripAnsi(profile.stdout.slice(stdoutStart)),
  };
}

async function ok(...args: readonly string[]) {
  const result = await run(...args);

  expect(result.code, result.stderr).toBe(0);

  return result;
}

const emit = (shortcut: string, ...args: readonly string[]) => ok(shortcut, ...args, '--emitir', '--json');
const CONSUMER = ['-m', '1500', '--cs', '--cfinal'];
const CLIENT = ['-m', '1500', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'];
const saveClient = (...args: readonly string[]) =>
  ok('clientes', 'agregar', '--cuit', String(CLIENT_CUIT), '--nombre', 'ACME SA', ...args);

/** El enlace que se abrió, separado en a quién y con qué texto. */
function openedChat() {
  expect(open).toHaveBeenCalledTimes(1);

  const url = new URL(String(open.mock.calls[0]?.[0]));

  expect(url.origin).toBe('https://wa.me');

  return { phone: url.pathname.slice(1), text: url.searchParams.get('text') };
}

beforeEach(() => {
  configure();
  mirrorArca();
  mockPdfRender(async () => new Uint8Array([1]));
  open.mockClear().mockResolvedValue(true);
  copy.mockClear().mockReturnValue(true);
  terminal(true);
});

afterEach(() => {
  [process.stdin.isTTY, process.stdout.isTTY] = tty;
});

describe('en una terminal', () => {
  it('abre el chat del cliente con el número y el total, sin darlo por enviado, y dice dónde quedó el PDF', async () => {
    await saveClient('--telefono', '11 4444-5555');
    await emit('fa', ...CLIENT);

    const emitted = sdk.wsfe.createVoucher.mock.calls.length;
    const { stdout } = await ok('whatsapp', 'fa', '42');
    const { phone, text } = openedChat();

    expect(phone).toBe('5491144445555');
    expect(text).toMatch(/^Hola\. Te mando la factura A 00003-00000042 por \$ [\d.,]+\.$/);
    expect(copy).not.toHaveBeenCalled();
    expect(flat(stdout)).toContain('falta que lo envíes');
    expect(flat(stdout)).not.toMatch(/\benviado\b/i);
    expect(stdout).toContain('factura-a_0003-00000042.pdf');
    expect(sdk.wsfe.createVoucher.mock.calls).toHaveLength(emitted);
  });

  it('en testing el mensaje lleva el aviso de prueba', async () => {
    await emit('fc', ...CONSUMER, '--testing');
    await ok('whatsapp', 'fc', '42', '--testing');

    expect(openedChat().text).toMatch(/^\[PRUEBA\] /);
  });

  it.each([
    ['sin cliente guardado', undefined],
    ['sin teléfono en la ficha', []],
    ['con un teléfono dudoso', ['--telefono', '4444-5555']],
  ])('%s: copia el mensaje y abre WhatsApp para elegir el chat', async (_name, client) => {
    if (client) {
      await saveClient(...client);
    }

    await emit('fa', ...CLIENT);
    await ok('whatsapp', 'fa', '42');

    const { phone, text } = openedChat();

    expect(phone).toBe('');
    expect(copy).toHaveBeenCalledExactlyOnceWith(text);
  });

  it.each([
    ['+54 9 11 4444-5555', '5491144445555'],
    ['+598 99 123 456', '59899123456'],
    ['11 4444-5555', '5491144445555'],
    ['011 15 4444-5555', '5491144445555'],
    ['0351 15 444-5555', '5493514445555'],
    ['4444-5555', ''],
    ['15 4444-5555', ''],
    ['11 4444-5555 / 11 6666-7777', ''],
    ['', ''],
  ])('--telefono "%s" abre "%s", solo por esta vez', async (written, expected) => {
    await saveClient('--telefono', '+598 99 000 000');
    await emit('fa', ...CLIENT);
    await ok('whatsapp', 'fa', '42', '--telefono', written);

    expect(openedChat().phone).toBe(expected);
    expect((await ok('clientes', 'ver', String(CLIENT_CUIT))).stdout).toContain('+598 99 000 000');
  });

  it.fails.each([
    ['+54 11 4444-5555', '5491144445555'],
    ['+54 11 15 4444-5555', '5491144445555'],
    ['+54 0351 15 444-5555', '5493514445555'],
    ['+54 9 11 15 4444-5555', '5491144445555'],
    ['+54 9 4444-5555', ''],
    ['+54 4444-5555', ''],
  ])('con +54, la misma regla nacional: "%s" abre "%s"', async (written, expected) => {
    await emit('fc', ...CONSUMER);
    await ok('whatsapp', 'fc', '42', '--telefono', written);

    expect(openedChat().phone).toBe(expected);
  });

  it.fails('en testing no usa el teléfono de la ficha, salvo con --telefono', async () => {
    await saveClient('--telefono', '11 4444-5555');
    await emit('fa', ...CLIENT, '--testing');

    const { stdout } = await ok('whatsapp', 'fa', '42', '--testing');

    expect(openedChat().phone).toBe('');
    expect(flat(stdout)).toContain('una prueba no le llega a tu cliente');

    open.mockClear();
    await ok('whatsapp', 'fa', '42', '--testing', '--telefono', '11 6666-7777');

    expect(openedChat().phone).toBe('5491166667777');
  });

  it.fails('un --telefono vacío no dice que la ficha no tiene teléfono', async () => {
    await saveClient('--telefono', '11 4444-5555');
    await emit('fa', ...CLIENT);

    const { stdout } = await ok('whatsapp', 'fa', '42', '--telefono', '');

    expect(flat(stdout)).not.toContain('no tiene teléfono');
    expect(flat(stdout)).toContain('`--telefono` está vacío');
  });

  it('si no se puede abrir, muestra el enlace y copia el mensaje', async () => {
    open.mockResolvedValue(false);
    await emit('fc', ...CONSUMER);

    const { stdout } = await ok('whatsapp', 'fc', '42');

    expect(stdout).toContain('https://wa.me/?text=');
    expect(copy).toHaveBeenCalledTimes(1);
    expect(stdout).toContain('factura-c_0003-00000042.pdf');
  });
});

describe.each([
  ['con --json', ['--json'], true],
  ['sin terminal', [], false],
])('%s', (_name, args, isTTY) => {
  it('no abre ni copia nada: devuelve el enlace, el mensaje, el teléfono y el PDF', async () => {
    await saveClient('--telefono', '+598 99 123 456');
    await emit('fa', ...CLIENT);
    terminal(isTTY);

    const { stdout } = await ok('whatsapp', 'fa', '42', ...args);

    expect(open).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    expect(stdout).toContain('https://wa.me/59899123456?text=');
    expect(stdout).toContain('factura-a_0003-00000042.pdf');

    if (args.includes('--json')) {
      expect(JSON.parse(stdout)).toMatchObject({
        atajo: 'fa',
        numero: 42,
        pdf: { ruta: expect.stringContaining('factura-a_0003-00000042.pdf') },
        whatsapp: {
          enlace: expect.stringContaining('https://wa.me/59899123456?text='),
          mensaje: expect.stringContaining('00003-00000042'),
          telefono: '59899123456',
        },
      });
    }
  });
});

describe('`whatsapp.mensaje`', () => {
  it('cambia el texto y queda guardado', async () => {
    await ok('config', 'establecer', 'whatsapp.mensaje', 'Hola {receptor}, va {numero}.');
    await emit('fc', ...CONSUMER);
    await ok('whatsapp', 'fc', '42');

    expect(openedChat().text).toBe('Hola Consumidor Final, va 00003-00000042.');
  });

  it('una variable que no existe es un error al guardarlo', async () => {
    const { code, stderr } = await run('config', 'establecer', 'whatsapp.mensaje', 'Va {monto}', '--json');

    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: expect.stringContaining('La variable "{monto}" no existe'),
    });
  });
});
