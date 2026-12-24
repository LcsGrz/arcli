import { readFileSync } from 'node:fs';
import type * as Nodemailer from 'nodemailer';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import {
  createSelfSignedCertificate,
  OPENSSL_WARM_UP_TIMEOUT_MS,
  removeSelfSignedCertificates,
} from '../../../lib/security/__tests__/self-signed-certificate';
import type { EmailError } from '../../../modules/email/email.errors';
import type { EmailAccount } from '../../../modules/email/email.types';
import { smtpSender } from '../smtp-sender';

import { startSmtpServer, type TestSmtpServer } from './smtp-server.fixture';

/** Lo único que cambia del envío real: en qué certificado confía y, para no esperar de verdad, los plazos. */
const overrides = vi.hoisted(() => ({
  ca: undefined as string | undefined,
  options: [] as Array<Record<string, unknown>>,
  secure: undefined as boolean | undefined,
  timeouts: {},
}));

vi.mock('nodemailer', async (importOriginal) => {
  const actual = await importOriginal<typeof Nodemailer>();

  return {
    createTransport: (options: { tls: object }) => {
      overrides.options.push({ ...options });

      return actual.createTransport({
        ...options,
        ...overrides.timeouts,
        // El 465 no se puede usar en un test: el puerto lo da el sistema.
        ...(overrides.secure === undefined ? {} : { secure: overrides.secure }),
        tls: { ...options.tls, ca: overrides.ca },
      } as Parameters<typeof actual.createTransport>[0]);
    },
  };
});

const PASSWORD = 'contraseña ficticia';
/** Como viaja con AUTH PLAIN. */
const ENCODED = Buffer.from(`\0ana@ficticia.test\0${PASSWORD}`).toString('base64');
const MESSAGE = { subject: 'Asunto con ñ', text: 'Hola, José.\n', to: 'cliente@ficticia.test' };

let certificate: { cert: string; key: string };
let server: TestSmtpServer | undefined;

beforeAll(() => {
  const { certPath, keyPath } = createSelfSignedCertificate(30);

  certificate = { cert: readFileSync(certPath, 'utf8'), key: readFileSync(keyPath, 'utf8') };
}, OPENSSL_WARM_UP_TIMEOUT_MS);

afterAll(removeSelfSignedCertificates);

beforeEach(() => {
  overrides.ca = certificate.cert;
  overrides.options = [];
  overrides.secure = undefined;
  overrides.timeouts = {};
});

afterEach(async () => {
  await server?.close();
  server = undefined;
  vi.unstubAllEnvs();
});

async function start(options: Omit<Parameters<typeof startSmtpServer>[0], 'certificate'> = {}): Promise<EmailAccount> {
  server = await startSmtpServer({ certificate, ...options });

  return {
    password: PASSWORD,
    port: server.port,
    sender: 'ana@ficticia.test',
    server: '127.0.0.1',
    user: 'ana@ficticia.test',
  };
}

/** El error de un envío que tiene que fallar, con todo lo que lleva colgado revisado: la contraseña no está. */
async function failure(account: EmailAccount): Promise<EmailError> {
  const error = await smtpSender.send(account, MESSAGE).then(
    () => undefined,
    (reason: unknown) => reason as EmailError,
  );

  if (!error) {
    throw new Error('El email salió');
  }

  const everything = [error.message, error.stack, String(error.cause), JSON.stringify(error)].join('\n');

  expect(everything).not.toContain(PASSWORD);
  expect(everything).not.toContain(ENCODED);

  return error;
}

const received = () => (server?.lines ?? []).join('\n');

it('pasa a cifrado antes de mandar la contraseña y manda el email', async () => {
  await smtpSender.send(await start(), MESSAGE);

  expect(server?.lines.filter((line) => line.startsWith('sin cifrar: '))).toEqual([
    expect.stringMatching(/^sin cifrar: EHLO /),
    'sin cifrar: STARTTLS',
  ]);
  expect(received()).toContain(`AUTH PLAIN ${ENCODED}`);
  expect(received()).toContain('MAIL FROM:<ana@ficticia.test>');
  expect(received()).toContain('RCPT TO:<cliente@ficticia.test>');
  expect(received()).toMatch(/^From: ana@ficticia\.test$/m);
});

it('en el 465 va cifrado desde el primer byte; en los demás, exige STARTTLS', async () => {
  const account = await start({ directTls: true });

  overrides.secure = true;
  await smtpSender.send(account, MESSAGE);

  expect(received()).not.toContain('sin cifrar: ');
  expect(received()).toContain('RCPT TO:<cliente@ficticia.test>');

  overrides.timeouts = { connectionTimeout: 1, host: '127.0.0.1', port: server?.port };
  await smtpSender.send({ ...account, port: 465 }, MESSAGE).catch(() => undefined);

  expect(overrides.options.map(({ requireTLS, secure }) => ({ requireTLS, secure }))).toEqual([
    { requireTLS: true, secure: false },
    { requireTLS: true, secure: true },
  ]);
});

it('una contraseña rechazada, aunque el servidor la repita en su respuesta', async () => {
  const error = await failure(await start({ replies: { AUTH: `535 mal: ${PASSWORD} ${ENCODED}` } }));

  expect(error.code).toBe('EMAIL_AUTH_ERROR');
  expect(error.message).toBe('127.0.0.1 contestó, pero no aceptó el usuario ana@ficticia.test o su contraseña.');
});

it.each(['0', undefined])(
  'un certificado en el que nadie confía, con NODE_TLS_REJECT_UNAUTHORIZED=%s',
  async (value) => {
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', value);
    overrides.ca = undefined;

    const error = await failure(await start());

    expect(error.code).toBe('EMAIL_CONNECTION_ERROR');
    expect(error.message).toMatch(
      /^El certificado de 127\.0\.0\.1 .* no es válido, así que no se le mandó la contraseña\.$/,
    );
    expect(received()).not.toContain('AUTH');
  },
);

it('un certificado de otro servidor', async () => {
  const account = await start();
  const error = await failure({ ...account, server: 'localhost' });

  expect(error.message).toMatch(/^El certificado de localhost /);
  expect(received()).not.toContain('AUTH');
});

it('un servidor que no cifra no recibe la contraseña', async () => {
  const error = await failure(await start({ replies: { STARTTLS: '502 no' }, starttls: false }));

  expect(error.code).toBe('EMAIL_CONNECTION_ERROR');
  expect(error.message).toMatch(/^No se pudo cifrar la conexión/);
  expect(received()).not.toContain('AUTH');
});

it('un servidor que atiende y no contesta', async () => {
  overrides.timeouts = { greetingTimeout: 50 };

  const error = await failure(await start({ replies: { SALUDO: null } }));

  expect(error.code).toBe('EMAIL_CONNECTION_ERROR');
  expect(error.message).toMatch(/ no contestó a tiempo\.$/);
});

it('nadie en ese puerto', async () => {
  const account = await start();

  await server?.close();

  expect((await failure(account)).message).toBe(`No se pudo conectar con 127.0.0.1 (puerto ${account.port}).`);
});

it.each([
  ['cierra', { FIN: 'corta' }, {}],
  ['deja de contestar', { FIN: null }, { socketTimeout: 100 }],
])('si se corta (%s) con el email ya entregado, avisa que puede haber salido', async (_name, replies, timeouts) => {
  overrides.timeouts = timeouts;

  const error = await failure(await start({ replies }));

  expect(error.code).toBe('EMAIL_CONNECTION_ERROR');
  expect(error.message).toMatch(/ cortó la conexión antes de terminar\.$/);
  expect(error.suggestion).toContain('Puede que el email haya salido igual');
});

it('un destinatario que el servidor no acepta', async () => {
  const error = await failure(await start({ replies: { RCPT: '550 no existe' } }));

  expect(error.code).toBe('EMAIL_SEND_ERROR');
  expect(error.message).toBe('127.0.0.1 aceptó la contraseña, pero no el email.');
});

it('se corta con la señal, y el error es el de la señal', async () => {
  const account = await start({ replies: { AUTH: null } });
  const controller = new AbortController();
  const sending = smtpSender.send(account, MESSAGE, controller.signal);

  await vi.waitFor(() => expect(received()).toContain('AUTH'));
  controller.abort(new Error('Ctrl+C'));

  await expect(sending).rejects.toThrow('Ctrl+C');
});
