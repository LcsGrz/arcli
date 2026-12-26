import { ExitPromptError } from '@inquirer/core';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { setDebugOutput } from '../../../lib/debug/debug-log';
import { emailFailure } from '../../../modules/email/email.errors';
import type { EmailAccount } from '../../../modules/email/email.types';
import { BACK } from '../../../modules/interactive/wizard';
import { openUrl } from '../../../services/browser/open-url';
import { smtpSender } from '../../../services/email/smtp-sender';
import { stripAnsi } from '../../../ui';
import { withConfigService } from '../../config-service';
import { runEmailSetup } from '../email.flow';

import { createScript, KEEP, rejecting, type ScriptedAnswer } from './script';

let script = createScript([]);
/** Ctrl+C en la contraseña. */
let interrupt = false;

vi.mock('../../../services/email/smtp-sender', () => ({ smtpSender: { send: vi.fn() } }));
vi.mock('../../../services/browser/open-url', () => ({ openUrl: vi.fn() }));
vi.mock('../arca-wait', () => ({
  waitForArca: (_text: string, run: (signal: AbortSignal) => Promise<unknown>) => run(new AbortController().signal),
}));
vi.mock('../prompts', async (importOriginal) => ({
  askSecretStep: async (...args: Parameters<typeof script.askTextStep>) => {
    if (interrupt) {
      throw new ExitPromptError();
    }

    return script.askTextStep(...args);
  },
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  confirm: async (message: string, yes: string, no: string) =>
    script.chooseStep(message, [
      { name: yes, value: true },
      { name: no, value: false },
    ]),
  isPromptCancellation: (await importOriginal<{ isPromptCancellation: unknown }>()).isPromptCancellation,
}));

const APP_PASSWORD = 'abcd efgh ijkl mnop';
const GMAIL: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [
  [/Desde qué email/, 'Gmail'],
  [/Tu email/, 'ana@gmail.com'],
  [/Ya creaste/, 'Sí, la tengo'],
];
const OTHER: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [
  [/Desde qué email/, 'Otro'],
  [/Tu email/, 'ana@ficticia.test'],
  [/Servidor/, 'smtp.ficticia.test'],
  [/Puerto/, KEEP],
  [/Usuario/, KEEP],
  [/^Contraseña:/, 'una contraseña'],
];
const NO_TEST = [/email de prueba/, 'Ahora no'] as const;

const send = vi.mocked(smtpSender.send);
let directory = '';
let output = '';

const text = () => stripAnsi(output).replace(/[│┃║]/g, ' ').replace(/\s+/g, ' ');
const savedEmail = (): unknown => {
  const path = join(directory, 'config.json');

  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).email : undefined;
};
const savedPassword = () => readFileSync(join(directory, 'email.clave'), 'utf8');

async function run(steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>): Promise<void> {
  script = createScript(steps);
  await runEmailSetup();
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-email-'));
  output = '';
  interrupt = false;
  send.mockReset().mockResolvedValue({ rejected: [] });
  vi.mocked(openUrl).mockReset();
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk);

    return true;
  });
});

afterEach(() => {
  setDebugOutput(undefined);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(directory, { force: true, recursive: true });
});

it('con Gmail pide solo el email y la contraseña de aplicación, y ofrece la prueba', async () => {
  await run([...GMAIL, [/Contraseña de aplicación/, APP_PASSWORD], [/prueba a ana@gmail\.com/, 'Sí, mandarlo']]);

  expect(savedEmail()).toMatchObject({
    puerto: 587,
    remitente: 'ana@gmail.com',
    servidor: 'smtp.gmail.com',
    usuario: 'ana@gmail.com',
  });
  expect(savedPassword()).toBe('abcdefghijklmnop\n');
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ password: 'abcdefghijklmnop' }),
    expect.objectContaining({ to: ['ana@gmail.com'] }),
    expect.any(AbortSignal),
  );
  expect(text()).toContain('GUARDADO');
  expect(text()).toContain('el email de prueba salió para ana@gmail.com');
  expect(output).not.toContain('abcd');
});

it('con la contraseña de la cuenta de Google, lo dice, muestra los pasos y vuelve a pedirla', async () => {
  await run([
    ...GMAIL,
    [/Contraseña de aplicación/, 'MiClave2026!'],
    [/Contraseña de aplicación/, APP_PASSWORD],
    NO_TEST,
  ]);

  expect(text()).toContain(
    'Eso parece ser la contraseña de tu cuenta. Acá va la de aplicación, que son 16 letras: te muestro cómo crearla.',
  );
  // Los pasos, antes de pedirla y después de equivocarse.
  expect(text().match(/verificación en 2 pasos/g)).toHaveLength(2);
  expect(text()).not.toContain('MiClave2026!');
  expect(savedPassword()).toBe('abcdefghijklmnop\n');
});

it('sin la contraseña creada, abre la página de Google', async () => {
  await run([
    ...GMAIL.slice(0, 2),
    [/Ya creaste/, 'No, abrir la página de Google'],
    [/Contraseña de aplicación/, APP_PASSWORD],
    NO_TEST,
  ]);

  expect(openUrl).toHaveBeenCalledExactlyOnceWith('https://myaccount.google.com/apppasswords');
});

it('con otro proveedor pregunta el servidor, el puerto y el usuario', async () => {
  await run([
    ...OTHER.slice(0, 2),
    [/Servidor/, rejecting('SMTP.ficticia.test', ['https://smtp.ficticia.test', /nombre del servidor solo/])],
    [/Puerto/, rejecting('465', ['99999', /casi siempre es 587 o 465/])],
    [/Usuario/, 'apikey'],
    [/^Contraseña:/, 'una contraseña'],
    NO_TEST,
  ]);

  expect(savedEmail()).toMatchObject({
    puerto: 465,
    remitente: 'ana@ficticia.test',
    servidor: 'smtp.ficticia.test',
    usuario: 'apikey',
  });
  expect(savedPassword()).toBe('una contraseña\n');
  expect(send).not.toHaveBeenCalled();
});

it('una dirección o un servidor de Gmail en "Otro" va por el camino de Gmail', async () => {
  await run([
    [/Desde qué email/, 'Otro'],
    [/Tu email/, 'ana@ficticia.test'],
    [/Servidor/, 'smtp.gmail.com'],
    [/Ya creaste/, 'Sí'],
    [/Contraseña de aplicación/, APP_PASSWORD],
    NO_TEST,
  ]);

  expect(savedEmail()).toMatchObject({ puerto: 587, servidor: 'smtp.gmail.com', usuario: 'ana@ficticia.test' });
});

it('no promete Microsoft: rechaza Outlook y Hotmail, y avisa con el servidor de Microsoft 365', async () => {
  await run([
    [/Desde qué email/, 'Otro'],
    [/Tu email/, rejecting('ana@ficticia.test', ['ana@hotmail.com', /Outlook y Hotmail ya no dejan/])],
    [/Servidor/, 'smtp.office365.com'],
    ...OTHER.slice(3),
    NO_TEST,
  ]);

  expect(text()).toContain('Microsoft está dejando de aceptar una contraseña');
});

it('si el servidor rechaza la contraseña, deja escribirla de nuevo', async () => {
  send.mockImplementationOnce(async (account: EmailAccount) => {
    throw emailFailure('contrasena', account);
  });

  await run([
    ...OTHER,
    [/email de prueba/, 'Sí, mandarlo'],
    [/Escribimos la contraseña de nuevo/, 'Sí, de nuevo'],
    [/^Contraseña:/, 'la buena'],
  ]);

  expect(send.mock.calls.map(([{ password }]) => password)).toEqual(['una contraseña', 'la buena']);
  expect(savedPassword()).toBe('la buena\n');
  expect(text()).toContain('no aceptó el usuario ana@ficticia.test o su contraseña');
});

it('un rechazo pasajero no ofrece escribir la contraseña de nuevo', async () => {
  send.mockImplementationOnce(async (account: EmailAccount) => {
    throw emailFailure('temporal', account);
  });

  await run([...OTHER, [/email de prueba/, 'Sí, mandarlo']]);

  expect(text()).toContain('Esperá unos minutos y probá de nuevo.');
});

it('avisa que el archivo propio que usaba sigue ahí', async () => {
  const ownFile = join(directory, 'mi-clave.txt');

  writeFileSync(ownFile, 'la mía');
  withConfigService((service) => service.setValue('email.claveArchivo', ownFile));

  await run([...OTHER, NO_TEST]);

  expect(text()).toContain('mi-clave.txt. ARCLI ya no lo usa');
  expect(existsSync(ownFile)).toBe(true);
});

it('si el servidor no contesta, muestra el error y termina con la cuenta guardada', async () => {
  const lines: string[] = [];

  setDebugOutput((line) => lines.push(line));
  send.mockImplementationOnce(async (account: EmailAccount) => {
    throw emailFailure('sin-respuesta', account);
  });

  await run([...OTHER, [/email de prueba/, 'Sí, mandarlo']]);

  expect(text()).toContain('smtp.ficticia.test (puerto 587) no contestó a tiempo.');
  expect(lines.join('\n')).toContain('error clase=EmailError codigo=');
  expect(savedEmail()).toMatchObject({ servidor: 'smtp.ficticia.test' });
});

it('Ctrl+C en la contraseña no guarda nada', async () => {
  interrupt = true;

  await expect(run(OTHER.slice(0, 5))).rejects.toThrow(ExitPromptError);

  expect(savedEmail()).toBeUndefined();
  expect(existsSync(join(directory, 'email.clave'))).toBe(false);
});

it('Esc en la primera pregunta cancela sin guardar; más adelante, vuelve', async () => {
  await run([
    [/Desde qué email/, 'Gmail'],
    [/Tu email/, BACK],
    [/Desde qué email/, BACK],
  ]);

  expect(text()).toContain('Configuración del email cancelada. No se guardó nada.');
  expect(savedEmail()).toBeUndefined();
});
