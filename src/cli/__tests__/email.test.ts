import Conf from 'conf';
import { chmodSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
  send.mockReset().mockResolvedValue({ rejected: [] });
});

describe('guardar la cuenta', () => {
  it('la contraseña va a su archivo y la config guarda solo la ruta', () => {
    expect(saveEmailAccount(ACCOUNT)).toEqual({ leftovers: [], ownFile: undefined });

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

it('si no se puede guardar la config, vuelve la contraseña que había', () => {
  saveEmailAccount(ACCOUNT);

  const config = storedBytes();

  vi.spyOn(Conf.prototype, 'store', 'set').mockImplementation(() => {
    throw new Error('disco lleno');
  });

  expect(() => saveEmailAccount({ ...ACCOUNT, password: 'la nueva', user: 'otra@ficticia.test' })).toThrow(
    'disco lleno',
  );
  expect(readFileSync(passwordPath(), 'utf8')).toBe(`${PASSWORD}\n`);
  expect(storedBytes()).toBe(config);
  expect(readdirSync(testFolder()).filter((name) => name.startsWith('email.clave'))).toEqual(['email.clave']);
});

it('un archivo propio de antes sigue ahí, y se avisa una sola vez', async () => {
  const ownFile = join(testFolder(), 'mi-clave.txt');

  writeFileSync(ownFile, 'la mía', { mode: 0o600 });
  await runCli('config', 'establecer', 'email.claveArchivo', ownFile);

  expect(saveEmailAccount(ACCOUNT).ownFile).toBe(ownFile);
  expect(readFileSync(ownFile, 'utf8')).toBe('la mía');
  expect(saveEmailAccount(ACCOUNT).ownFile).toBeUndefined();
});

describe('la contraseña escrita donde no va', () => {
  const KEY = ['config', 'establecer', 'email.claveArchivo'];
  const PATH_NOT_PASSWORD = 'va solo la ruta de un archivo que tiene la contraseña, no la contraseña.';

  it.each([
    [[...KEY, 'abcd', 'efgh', 'ijkl', 'mnop'], PATH_NOT_PASSWORD],
    [[...KEY, 'abcd efgh ijkl mnop'], 'Acá va la ruta de un archivo'],
    [[...KEY, '-Mi.efgh'], PATH_NOT_PASSWORD],
    [[...KEY, '--efgh'], PATH_NOT_PASSWORD],
    [[...KEY, '--', '-Mi.efgh'], 'Acá va la ruta de un archivo'],
    [['config', 'establecer', '-Mi.efgh', 'email.claveArchivo'], PATH_NOT_PASSWORD],
    [['config', 'establecer', 'email.clave', 'abcd', 'efgh', 'ijkl', 'mnop'], PATH_NOT_PASSWORD],
    [['config', 'establecer', 'email.contraseña', '-Mi.efgh'], PATH_NOT_PASSWORD],
    [['email', 'configurar', 'abcd', 'efgh', 'ijkl', 'mnop'], 'la contraseña la pide después, sin mostrarla.'],
    [['email', 'configurar', '-Mi.efgh'], 'la contraseña la pide después, sin mostrarla.'],
  ])('%j no la repite, ni en texto ni en JSON', async (args, message) => {
    // `--json` va adelante: después de `--` sería un valor.
    for (const flags of [[], ['--json']]) {
      const [first = '', second = '', ...rest] = args;
      const { code, stderr, stdout } = await runCli(first, second, ...flags, ...rest);
      const text = (stdout + stderr).replace(/[┃│\s]+/g, ' ');

      expect(code).toBe(1);
      expect(text).toContain(message);
      expect(text).not.toMatch(/efgh|mnop/);
    }
  });

  it('en las otras claves, el error sigue mostrando lo escrito', async () => {
    expect((await runCli('config', 'establecer', 'puntoVenta', '3', 'efgh', '--json')).stderr).toContain('efgh');
    expect((await runCli('config', 'establecer', 'email.usuario', '-Mi.efgh', '--json')).stderr).toContain('-Mi.efgh');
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
      [ACCOUNT, ['facturas@ficticia.test']],
      [ACCOUNT, ['otra@ficticia.test']],
    ]);
  });

  it('en Gmail manda la contraseña sin los espacios con que la muestra Google', async () => {
    saveEmailAccount({ ...ACCOUNT, password: 'abcd efgh ijkl mnop', server: 'smtp.gmail.com' });
    await runCli('email', 'probar');

    expect(send.mock.calls[0]?.[0].password).toBe('abcdefghijklmnop');
  });

  it('no toma el BOM ni el salto del final como parte de la contraseña', async () => {
    saveEmailAccount(ACCOUNT);
    writeFileSync(passwordPath(), `\uFEFF${PASSWORD}\r\n`);
    await runCli('email', 'probar');

    expect(send.mock.calls[0]?.[0].password).toBe(PASSWORD);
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
