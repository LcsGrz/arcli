import { chmodSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emailFailure } from '../../modules/email/email.errors';
import { smtpSender } from '../../services/email/smtp-sender';
import { saveEmailAccount } from '../email-account';

import { runCli, storedBytes, testFolder, useConfigKeysFixture } from './config-keys.fixture';

vi.mock('../../services/email/smtp-sender', () => ({ smtpSender: { send: vi.fn() } }));

useConfigKeysFixture();

const PASSWORD = 'contraseña ficticia';
const ACCOUNT = {
  password: PASSWORD,
  port: 587,
  sender: 'facturas@ficticia.test',
  server: 'smtp.ficticia.test',
  user: 'ana@ficticia.test',
};
const passwordPath = () => join(testFolder(), 'email.clave');
const send = vi.mocked(smtpSender.send);

beforeEach(() => {
  send.mockReset().mockResolvedValue();
});

describe('guardar la cuenta', () => {
  it('la contraseña va a su archivo y la config guarda solo la ruta', () => {
    expect(saveEmailAccount(ACCOUNT)).toEqual([]);

    expect(readFileSync(passwordPath(), 'utf8')).toBe(`${PASSWORD}\n`);
    expect(JSON.parse(storedBytes()).email).toEqual({
      claveArchivo: passwordPath(),
      puerto: 587,
      remitente: 'facturas@ficticia.test',
      servidor: 'smtp.ficticia.test',
      usuario: 'ana@ficticia.test',
    });
    expect(storedBytes()).not.toContain(PASSWORD);
  });

  it.skipIf(process.platform === 'win32')(
    'el archivo queda solo para el dueño, aunque el anterior no lo estuviera',
    () => {
      chmodSync(passwordPath(), 0o644);
      saveEmailAccount(ACCOUNT);

      expect(statSync(passwordPath()).mode & 0o777).toBe(0o600);
    },
  );

  it('con el config.json roto, la contraseña anterior queda como estaba', () => {
    writeFileSync(passwordPath(), 'la anterior');
    writeFileSync(join(testFolder(), 'config.json'), '{ roto');

    expect(() => saveEmailAccount(ACCOUNT)).toThrow();
    expect(readFileSync(passwordPath(), 'utf8')).toBe('la anterior');
  });
});

it('ningún comando muestra la contraseña', async () => {
  saveEmailAccount(ACCOUNT);
  send.mockRejectedValue(emailFailure('contrasena', ACCOUNT));

  for (const command of [['config'], ['config', 'revisar'], ['email'], ['email', 'estado'], ['email', 'probar']]) {
    for (const args of [command, [...command, '--json']]) {
      const { stderr, stdout } = await runCli(...args);

      expect(stdout + stderr, args.join(' ')).not.toBe('');
      expect(stdout + stderr, args.join(' ')).not.toContain(PASSWORD);
    }
  }
});

describe('email estado', () => {
  const status = async () => JSON.parse((await runCli('email', 'estado', '--json')).stdout) as Record<string, unknown>;

  it('sin nada, dice qué falta', async () => {
    expect(await status()).toEqual({
      avisos: [],
      claveArchivo: null,
      copia: false,
      estado: 'sin-configurar',
      faltan: ['email.servidor', 'email.usuario', 'email.claveArchivo'],
      puerto: 587,
      remitente: null,
      seguridad: 'starttls',
      servidor: null,
      usuario: null,
    });
    expect((await runCli('email')).stdout).toContain('Para configurarlo: `arcli email configurar`.');
  });

  it('listo, sin conectarse', async () => {
    saveEmailAccount({ ...ACCOUNT, port: 465 });

    expect(await status()).toEqual({
      avisos: [],
      claveArchivo: {
        existe: true,
        permisos: process.platform === 'win32' ? null : '600',
        ruta: '.../config/email.clave',
      },
      copia: false,
      estado: 'listo',
      faltan: [],
      puerto: 465,
      remitente: 'facturas@ficticia.test',
      seguridad: 'tls',
      servidor: 'smtp.ficticia.test',
      usuario: 'ana@ficticia.test',
    });
    expect((await runCli('email')).stdout).toContain('Listo para mandar emails');
    expect(send).not.toHaveBeenCalled();
  });

  it('el remitente es el usuario si no se configuró otro; si el usuario no es un email, hace falta', async () => {
    saveEmailAccount(ACCOUNT);
    await runCli('config', 'eliminar', 'email.remitente');

    expect((await status())['remitente']).toBe('ana@ficticia.test');

    await runCli('config', 'establecer', 'email.usuario', 'apikey');

    expect(await status()).toMatchObject({ estado: 'incompleto', faltan: ['email.remitente'], remitente: null });
  });

  it('sin el archivo de la contraseña o vacío, no está listo', async () => {
    saveEmailAccount(ACCOUNT);
    writeFileSync(passwordPath(), '\n');

    expect(await status()).toMatchObject({
      avisos: ['El archivo de la contraseña del email está vacío. Volvé a escribirla con `arcli email configurar`.'],
      estado: 'incompleto',
      faltan: [],
    });
  });

  it('avisa que Microsoft puede no aceptar la contraseña', async () => {
    saveEmailAccount({ ...ACCOUNT, server: 'smtp.office365.com' });

    expect(await status()).toMatchObject({
      avisos: [expect.stringMatching(/^Microsoft está dejando de aceptar/)],
      estado: 'listo',
    });
  });

  it.skipIf(process.platform === 'win32')('avisa si otros usuarios pueden leer la contraseña', async () => {
    saveEmailAccount(ACCOUNT);
    chmodSync(passwordPath(), 0o644);

    const warning = 'Otros usuarios de esta computadora pueden leer la contraseña del email (permisos 644).';

    expect((await status())['avisos']).toEqual([expect.stringContaining(warning)]);
    expect((await runCli('config', 'revisar', '--json')).stdout).toContain(warning);
    expect((await runCli('config', 'establecer', 'email.claveArchivo', passwordPath())).stderr).toContain(
      'Otros usuarios de esta computadora',
    );
  });
});

describe('config revisar', () => {
  const emailChecks = async () => {
    const { stdout } = await runCli('config', 'revisar', '--json');
    const report = JSON.parse(stdout) as { chequeos: Array<{ etiqueta: string }> };

    return report.chequeos.filter(({ etiqueta }) => etiqueta === 'Email');
  };

  it('sin configurar es un consejo; a medias, un aviso; completo, desde dónde manda', async () => {
    expect(await emailChecks()).toEqual([
      expect.objectContaining({ categoria: 'ok', detalle: expect.stringContaining('es opcional') }),
    ]);

    await runCli('config', 'establecer', 'email.servidor', 'smtp.ficticia.test');

    expect(await emailChecks()).toEqual([
      expect.objectContaining({
        categoria: 'warning',
        detalle: 'Para mandar emails falta configurar `email.usuario`, `email.claveArchivo`.',
      }),
    ]);

    saveEmailAccount(ACCOUNT);

    expect(await emailChecks()).toEqual([
      expect.objectContaining({ categoria: 'ok', detalle: 'Listo para mandar desde facturas@ficticia.test.' }),
    ]);
  });
});

describe('email probar', () => {
  it('manda a la casilla propia, o a la de --email', async () => {
    saveEmailAccount(ACCOUNT);

    expect(JSON.parse((await runCli('email', 'probar', '--json')).stdout)).toEqual({
      enviado: true,
      para: 'facturas@ficticia.test',
      puerto: 587,
      remitente: 'facturas@ficticia.test',
      servidor: 'smtp.ficticia.test',
    });

    const { stdout } = await runCli('email', 'probar', '--email', ' otra@ficticia.test ');

    expect(stdout.replace(/\s+/g, ' ')).toContain('el email de prueba salió para otra@ficticia.test');
    expect(send.mock.calls.map(([account, message]) => [account, message.to])).toEqual([
      [ACCOUNT, 'facturas@ficticia.test'],
      [ACCOUNT, 'otra@ficticia.test'],
    ]);
  });

  it('en Gmail manda la contraseña sin los espacios con que la muestra Google', async () => {
    saveEmailAccount({ ...ACCOUNT, password: 'abcd efgh ijkl mnop', server: 'smtp.gmail.com' });
    await runCli('email', 'probar');

    expect(send.mock.calls[0]?.[0].password).toBe('abcdefghijklmnop');
  });

  it.each(['ana', 'ana@ficticia.test, otra@ficticia.test', ''])('no acepta --email %j', async (email) => {
    saveEmailAccount(ACCOUNT);

    const { code, stderr } = await runCli('email', 'probar', '--email', email, '--json');

    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(send).not.toHaveBeenCalled();
  });

  it('sin configurar, dice qué falta y no manda', async () => {
    const { code, stderr } = await runCli('email', 'probar', '--json');

    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({
      codigo: 'EMAIL_NOT_CONFIGURED',
      detalles: { faltan: ['email.servidor', 'email.usuario', 'email.claveArchivo'] },
    });
    expect(send).not.toHaveBeenCalled();
  });
});

it.each([[['--json']], [[]]])('email configurar no pregunta sin terminal ni con --json: %j', async (flags) => {
  vi.stubEnv('CI', '1');

  const { code, stderr } = await runCli('email', 'configurar', ...flags);

  expect(code).toBe(1);
  expect(stderr).toContain('config establecer');
  expect(stderr).toContain('email.claveArchivo');
});
