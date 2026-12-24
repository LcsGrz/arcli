import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND } from '../../../modules/catalog/export-kinds';
import { emailFailure } from '../../../modules/email/email.errors';
import { smtpSender } from '../../../services/email/smtp-sender';
import { nodeLocalFiles } from '../../../services/files/local-files';
import { at } from '../../../testing/indices';
import { readPendingRows } from '../../../testing/pending-database';
import { stripAnsi } from '../../../ui';

import {
  batch,
  CLIENT_CUIT,
  configDirectory,
  E_NOTE,
  emissionCalls,
  EMIT,
  FC,
  FE,
  type Run,
  runBilling,
  runExport,
  type RunOptions,
  useEmissionSequence,
  writeInput,
} from './emission-sequence.fixture';

/** `--email` por los comandos reales, con un ARCA, un dibujante de PDF y un servidor de email falsos. */
vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));
vi.mock('../../../services/email/smtp-sender', () => ({ smtpSender: { send: vi.fn() } }));

const PASSWORD = 'contraseña-ficticia';
const CAE = '75123456789012';
const ACCOUNT = {
  password: PASSWORD,
  port: 587,
  sender: 'facturas@ficticia.test',
  server: 'smtp.ficticia.test',
  user: 'ana@ficticia.test',
};
const TO = 'cliente@ficticia.test';
const send = vi.mocked(smtpSender.send);

interface Email {
  readonly enviado: boolean | null;
  readonly error?: { readonly codigo: string; readonly mensaje: string; readonly sugerencia: string };
  readonly para: readonly string[];
}

interface Item {
  readonly avisos: readonly string[];
  readonly cae: string;
  readonly email?: Email;
  readonly pdf?: { readonly error?: { readonly mensaje: string }; readonly ruta?: string };
}

useEmissionSequence();

beforeEach(() => {
  send.mockReset().mockResolvedValue({ rejected: [] });
});

/** La cuenta configurada, con su contraseña en un archivo. */
function configured(extra: Record<string, unknown> = {}): Record<string, unknown> {
  const claveArchivo = join(configDirectory(), 'email.clave');

  writeFileSync(claveArchivo, `${PASSWORD}\n`, { mode: 0o600 });

  return {
    email: {
      claveArchivo,
      remitente: ACCOUNT.sender,
      servidor: ACCOUNT.server,
      usuario: ACCOUNT.user,
      ...extra,
    },
  };
}

const items = (run: Run): Item[] => [JSON.parse(run.stdout) as Item | Item[]].flat();
const only = (run: Run): Item => at(items(run), 0);
const plain = (text: string): string => stripAnsi(text).replace(/[│┃║╏╎┊▎\s]+/g, ' ');
const exit = (run: Run) => run.events.at(-1);

const CLIENT = ['--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'];
const TO_COMPANY = { documentNumber: CLIENT_CUIT, documentTypeCode: 80 };
const FAMILIES = [
  ['fa', (args, options) => runBilling(['-m', '1000', ...CLIENT, ...args], { ...options, shortcut: 'fa' })],
  ['fb', (args, options) => runBilling([...FC, ...args], { ...options, shortcut: 'fb' })],
  ['fc', (args, options) => runBilling([...FC, ...args], options)],
  ['rc', (args, options) => runBilling([...FC, ...args], { ...options, shortcut: 'rc' })],
  [
    'ncc',
    (args, options) =>
      runBilling([...FC, '--ac', 'fc', '--apv', '3', '--ar', '12', ...args], { ...options, shortcut: 'ncc' }),
  ],
  [
    'ncea',
    (args, options) =>
      runBilling(['-m', '1000', ...CLIENT, '--ac', 'fcea', '--apv', '3', '--ar', '12', '--anulacion', ...args], {
        ...options,
        issued: TO_COMPANY,
        shortcut: 'ncea',
      }),
  ],
  ['fe', (args, options) => runExport([...FE, ...args], options)],
  ['nde', (args, options) => runExport([...E_NOTE, ...args], { ...options, kind: EXPORT_DEBIT_NOTE_KIND })],
  ['nce', (args, options) => runExport([...E_NOTE, ...args], { ...options, kind: EXPORT_CREDIT_NOTE_KIND })],
] as const satisfies ReadonlyArray<readonly [string, (args: readonly string[], options: RunOptions) => Promise<Run>]>;

describe.each(FAMILIES)('%s', (_name, run) => {
  it('manda uno, con el PDF recién hecho, aunque la config diga que no se genera', async () => {
    const result = await run(['--email', `${TO},otro@ficticia.test`, '--asunto', 'Va {numero}', '--emitir'], {
      config: { ...configured({ copia: true, cuerpo: 'Total: {total}' }), pdf: 'nunca' },
      json: true,
    });
    const { avisos, cae, email, pdf } = only(result);

    expect(cae).toBe(CAE);
    expect(avisos.join()).not.toMatch(/email/i);
    expect(email).toEqual({ enviado: true, para: [TO, 'otro@ficticia.test'] });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      ACCOUNT,
      expect.objectContaining({
        attachment: { content: Buffer.from([1]), name: basename(pdf?.ruta ?? '') },
        bcc: ACCOUNT.sender,
        subject: expect.stringMatching(/^\[PRUEBA\] Va 0?0003-00000042$/),
        text: expect.stringMatching(/Total: \$ (1\.000|1\.500|500)$/),
        to: [TO, 'otro@ficticia.test'],
      }),
      expect.any(AbortSignal),
    );
    expect(exit(result)).toBe('fin: exit 0');
  });

  it('en la vista previa dice a quién, avisa y no manda nada', async () => {
    const options = { config: configured() };
    const text = await run(['--email', TO, '--previsualizar'], options);
    const json = await run(['--email', TO, '--previsualizar'], { ...options, json: true });

    expect(plain(text.stdout)).toMatch(new RegExp(`Email para:? ${TO}`));
    expect(plain(text.stdout)).toContain('El email se manda solo al emitir');
    expect(only(json).email).toEqual({ enviado: false, para: [TO] });
    expect(send).not.toHaveBeenCalled();
  });

  it('rechazado: no manda nada', async () => {
    const result = await run(['--email', TO, '--emitir'], { arca: ['R'], config: configured(), json: true });

    expect(only(result).email).toEqual({ enviado: false, para: [TO] });
    expect(send).not.toHaveBeenCalled();
    expect(exit(result)).toBe('fin: exit 2');
  });

  it.each([
    [['--email', 'ana,cliente@ficticia.test'], '"ana" no es un email válido'],
    [['--email', TO, '--asunto', ' '], 'El asunto del email no puede estar vacío'],
    [['--email', TO, '--asunto', '{monto}'], 'La variable "{monto}" no existe'],
    [['--email', TO, '--sin-pdf'], '`--sin-pdf`'],
  ])('%j es un error y no emite', async (args, message) => {
    const result = await run([...args, '--emitir'], { config: configured(), json: true });

    expect(result.stderr + result.stdout).toContain(JSON.stringify(message).slice(1, -1));
    expect(emissionCalls(result)).toEqual([]);
    expect(exit(result)).toBe('fin: exit 1');
  });

  it('sin configurar: avisa antes, emite y lo dice en el resultado', async () => {
    const result = await run(['--email', TO, '--emitir'], { json: true });
    const { avisos, cae, email, pdf } = only(result);

    expect(cae).toBe(CAE);
    expect(pdf?.ruta).toBeDefined();
    expect(avisos).toContainEqual(expect.stringContaining('falta configurar `email.servidor`'));
    expect(email).toMatchObject({
      enviado: false,
      error: { codigo: 'EMAIL_NOT_CONFIGURED', sugerencia: expect.stringContaining('arcli email configurar') },
    });
    expect(send).not.toHaveBeenCalled();
    expect(exit(result)).toBe('fin: exit 0');
  });

  it('si el PDF falla, no se manda y dice por qué', async () => {
    const result = await run(['--email', TO, '--emitir'], { config: configured(), json: true, pdfFailure: 'generar' });
    const { cae, email, pdf } = only(result);

    expect(cae).toBe(CAE);
    expect(email?.enviado).toBe(false);
    expect(email?.error?.mensaje).toBe(`El email no salió, porque no se generó el PDF: ${pdf?.error?.mensaje}`);
    expect(send).not.toHaveBeenCalled();
    expect(exit(result)).toBe('fin: exit 0');
  });

  it.each([
    ['contrasena', 'EMAIL_AUTH_ERROR', false, 'Email no enviado'],
    ['dudoso', 'EMAIL_UNCERTAIN', null, 'El email puede haber salido'],
  ] as const)('el servidor falla (%s): el CAE, el PDF y exit 0', async (failure, codigo, enviado, title) => {
    send.mockRejectedValue(emailFailure(failure, ACCOUNT));

    const json = await run(['--email', TO, '--emitir'], { config: configured(), json: true });
    const text = await run(['--email', TO, '--emitir'], { config: configured() });

    expect(only(json)).toMatchObject({
      cae: CAE,
      email: { enviado, error: { codigo } },
      pdf: { ruta: expect.any(String) },
    });
    expect(text.stdout).toContain(CAE);
    expect(plain(text.stdout)).toContain('PDF guardado');
    expect(plain(text.stdout)).toContain(title.toUpperCase());
    expect(plain(text.stdout)).toContain('El comprobante ya está emitido');
    expect([exit(json), exit(text)]).toEqual(['fin: exit 0', 'fin: exit 0']);
    // Uno por corrida: nunca se manda de nuevo solo.
    expect(send).toHaveBeenCalledTimes(2);

    if (failure === 'dudoso') {
      expect(plain(text.stdout)).not.toMatch(/no salió|no enviado/i);
    }
  });
});

it('en texto, a quién salió', async () => {
  const result = await runBilling([...FC, '--email', TO, '--emitir'], { config: configured() });

  expect(plain(result.stdout)).toContain(`Enviado a ${TO}`);
});

it('la pregunta de emitir muestra a quién, sin avisar que no se emite', async () => {
  const result = await runBilling([...FC, '--email', TO], { answers: [EMIT], config: configured(), tty: true });

  expect(plain(result.stdout)).toContain(`Email para ${TO}`);
  expect(plain(result.stdout)).not.toContain('se manda solo al emitir');
  expect(send).toHaveBeenCalledTimes(1);
});

it('si el servidor solo aceptó la copia propia, no da a entender que el cliente lo recibió', async () => {
  send.mockResolvedValue({ rejected: [TO] });

  const result = await runBilling([...FC, '--email', TO, '--emitir'], {
    config: configured({ copia: true }),
    json: true,
  });

  expect(only(result).email).toMatchObject({
    enviado: false,
    error: { mensaje: `El servidor no aceptó ${TO}: el email no le llegó a nadie más que a tu copia.` },
  });
});

it('si el servidor no aceptó a uno, dice a cuál y que a los demás salió', async () => {
  send.mockResolvedValue({ rejected: [TO] });

  const result = await runBilling([...FC, '--email', `${TO},otro@ficticia.test`, '--emitir'], {
    config: configured(),
    json: true,
  });

  expect(only(result).email).toMatchObject({
    enviado: true,
    error: { mensaje: `El servidor no aceptó ${TO}: ahí no salió. A las demás direcciones, sí.` },
  });
});

describe('un lote', () => {
  const withEmails = (count: number) =>
    batch(count, (position) => ({ asunto: `N.º ${position + 1}`, email: [`cliente${position + 1}@ficticia.test`] }));

  it('uno por comprobante, a cada cliente, y la contraseña se lee una vez', async () => {
    const config = configured();
    const readText = vi.spyOn(nodeLocalFiles, 'readText');
    const result = await runBilling(['--cargar', withEmails(3), '--emitir'], { config, json: true });
    const attached = send.mock.calls.map(([, message]) => message.attachment?.name);

    expect(send.mock.calls.map(([, { subject, to }]) => [subject, ...to])).toEqual([
      ['[PRUEBA] N.º 1', 'cliente1@ficticia.test'],
      ['[PRUEBA] N.º 2', 'cliente2@ficticia.test'],
      ['[PRUEBA] N.º 3', 'cliente3@ficticia.test'],
    ]);
    expect(attached).toEqual(items(result).map(({ pdf }) => basename(pdf?.ruta ?? '')));
    // La mira `buildEmailStatus` antes de emitir y otra vez al cargar la cuenta, y ahí se lee: no crece con el lote.
    expect(readText.mock.calls.length).toBeLessThanOrEqual(3);
    readText.mockRestore();
  });

  it('uno que falla no frena a los demás ni cambia el exit code', async () => {
    send.mockRejectedValueOnce(emailFailure('rechazado', ACCOUNT));

    const json = await runBilling(['--cargar', withEmails(3), '--emitir'], { config: configured(), json: true });

    expect(items(json).map(({ cae, email }) => [cae, email?.enviado])).toEqual([
      [CAE, false],
      [CAE, true],
      [CAE, true],
    ]);
    expect(exit(json)).toBe('fin: exit 0');

    send.mockRejectedValueOnce(emailFailure('rechazado', ACCOUNT));
    const text = await runBilling(['--cargar', withEmails(3), '--emitir'], { config: configured() });

    expect(plain(text.stdout)).toContain('1 tuvo problemas: #1');
    expect(plain(text.stdout).match(/Enviado a/g)).toHaveLength(2);
    expect(exit(text)).toBe('fin: exit 0');
  });

  it.each([
    'certificado',
    'contrasena',
    'servidor-inexistente',
    'sin-cifrado',
    'sin-conexion',
    'sin-ingreso',
    'sin-respuesta',
  ] as const)('con %s no insiste: los que siguen llevan el mismo error, sin intentarlo', async (failure) => {
    const expected = emailFailure(failure, ACCOUNT);

    send.mockResolvedValueOnce({ rejected: [] }).mockRejectedValue(expected);

    const result = await runBilling(['--cargar', withEmails(4), '--emitir'], { config: configured(), json: true });
    const [sent, failed, ...skipped] = items(result).map(({ email }) => email);

    expect(send).toHaveBeenCalledTimes(2);
    expect(items(result).map(({ cae }) => cae)).toEqual([CAE, CAE, CAE, CAE]);
    expect(sent?.enviado).toBe(true);
    expect(failed).toMatchObject({ enviado: false, error: { codigo: expected.code, mensaje: expected.message } });
    expect(skipped).toHaveLength(2);

    for (const [index, email] of skipped.entries()) {
      expect(email).toMatchObject({
        enviado: false,
        error: {
          codigo: expected.code,
          mensaje: `${expected.message} Este email no se intentó mandar: iba a pasar lo mismo.`,
          // Cada uno con el comando para mandar el suyo.
          sugerencia: failed?.error?.sugerencia
            .replace('fc 43 ', `fc ${44 + index} `)
            .replace('cliente2@', `cliente${3 + index}@`)
            .replace('N.º 2', `N.º ${3 + index}`),
        },
      });
    }

    expect(exit(result)).toBe('fin: exit 0');
  });

  it.each(['cortado', 'dudoso', 'rechazado', 'temporal'] as const)('con %s los demás se mandan', async (failure) => {
    send.mockRejectedValueOnce(emailFailure(failure, ACCOUNT));

    const result = await runBilling(['--cargar', withEmails(3), '--emitir'], { config: configured(), json: true });

    expect(send).toHaveBeenCalledTimes(3);
    expect(items(result).map(({ email }) => email?.enviado)).toEqual([failure === 'dudoso' ? null : false, true, true]);
  });

  it('una dirección mal escrita es el error de ese comprobante, y no se emite ninguno', async () => {
    const path = batch(2, (position) => ({ email: position === 0 ? TO : 'mal' }));
    const result = await runBilling(['--cargar', path, '--emitir'], { config: configured(), json: true });

    expect(result.stderr + result.stdout).toMatch(/"mal\\" no es un email válido[^}]*"indice": 2/);
    expect(emissionCalls(result)).toEqual([]);
  });

  it('el flag gana sobre el archivo', async () => {
    await runBilling(['--cargar', withEmails(2), '--email', TO, '--emitir'], { config: configured() });

    expect(send.mock.calls.map(([, { to }]) => to)).toEqual([[TO], [TO]]);
  });
});

describe('Ctrl+C mientras se manda', () => {
  const cutWhileSending = (error: (signal: AbortSignal) => unknown) => {
    send.mockImplementationOnce(async (_account, _message, signal) => {
      process.emit('SIGINT', 'SIGINT');
      throw error(signal!);
    });
  };

  it('entregado al servidor: puede haber salido; los que faltan, no', async () => {
    cutWhileSending(() => emailFailure('dudoso', ACCOUNT));

    const path = batch(2, () => ({ email: TO }));
    const result = await runBilling(['--cargar', path, '--emitir'], { config: configured(), json: true });

    expect(items(result).map(({ cae, email, pdf }) => [cae, email?.enviado, email?.error?.codigo, pdf])).toEqual([
      [CAE, null, 'EMAIL_UNCERTAIN', { ruta: expect.any(String) }],
      [CAE, false, 'EMAIL_SEND_ERROR', { ruta: expect.any(String) }],
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(exit(result)).toBe('fin: exit 0');
  });

  it('antes de entregarlo: no salió', async () => {
    cutWhileSending((signal) => signal.reason);

    const result = await runBilling([...FC, '--email', TO, '--emitir'], { config: configured(), json: true });

    expect(only(result)).toMatchObject({
      cae: CAE,
      email: { enviado: false, error: { mensaje: 'Se cortó antes de mandar el email: no salió.' } },
      pdf: { ruta: expect.any(String) },
    });
  });
});

it('la contraseña no sale en ningún lado, ni con un error que la repite', async () => {
  for (const json of [true, false]) {
    send.mockRejectedValueOnce(new Error(`535 mal: ${PASSWORD}`));

    const result = await runBilling([...FC, '--email', TO, '--emitir'], { config: configured(), json });

    expect(result.stdout).toContain(CAE);
    expect(result.stdout + result.stderr).not.toContain(PASSWORD);
    expect(exit(result)).toBe('fin: exit 0');
  }
});

it.each([
  ['A, B y C', (path: string, options: RunOptions) => runBilling(['--cargar', path, '--emitir'], options), {}],
  [
    'E',
    (path: string, options: RunOptions) => runExport(['--cargar', path, '--emitir'], options),
    {
      codigoMoneda: 'PES',
      items: [{ cantidad: 1, descripcion: 'x', precioUnitario: 100 }],
      paisDestino: 212,
      receptorDomicilio: '123 Main St',
      receptorNombre: 'ACME LLC',
    },
  ],
])('%s sin confirmar: no se manda, y en la cola no queda el email', async (name, run, data) => {
  const voucher =
    name === 'E'
      ? data
      : { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 1000, tipoDocumento: 'consumidor-final' };
  const result = await run(writeInput({ ...voucher, asunto: 'Hola', email: TO }), {
    arca: ['incierta'],
    config: configured(),
    json: true,
  });
  const [row] = readPendingRows({ cuit: '20111111112', dataDirectory: configDirectory() });

  expect(send).not.toHaveBeenCalled();
  expect(result.stderr + result.stdout).toContain('EMISSION_UNCERTAIN');
  expect(result.stderr + result.stdout).toContain('Al reintentarlo no se manda ningún email.');
  expect(row?.entrada).toMatchObject({ pdf: true });
  expect(row?.entrada).not.toHaveProperty('email');
  expect(row?.entrada).not.toHaveProperty('asunto');
});
