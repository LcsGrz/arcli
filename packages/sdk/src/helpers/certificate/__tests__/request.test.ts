import { spawnSync } from 'node:child_process';
import { createPrivateKey } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import forge from 'node-forge';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { ArcaError } from '../../../arca/transport/errors.js';
import { guardarClave, pedirCertificado } from '../request.js';

const data = { cuit: '20-33333333-4', nombre: 'arcli-prueba', organizacion: 'Peña & Hijos' };
let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'arcli-sdk-certificado-'));
});
afterEach(() => {
  rmSync(folder, { force: true, recursive: true });
});

it('el pedido lleva el sujeto que espera ARCA, firmado con su clave', async () => {
  const { clave, pedido } = await pedirCertificado(data);
  // Con otra librería, para no leer con el mismo código que lo arma.
  const request = forge.pki.certificationRequestFromPem(pedido);

  expect(request.verify()).toBe(true);
  expect(request.subject.attributes.map(({ type, value }) => [type, forge.util.decodeUtf8(String(value))])).toEqual([
    ['2.5.4.6', 'AR'],
    ['2.5.4.10', 'Peña & Hijos'],
    ['2.5.4.3', 'arcli-prueba'],
    ['2.5.4.5', 'CUIT 20333333334'],
  ]);
  expect(clave.asymmetricKeyDetails?.modulusLength).toBe(2048);
});

it('OpenSSL lo da por bueno', async ({ skip }) => {
  skip(spawnSync('openssl', ['version']).status !== 0, 'Sin openssl en esta máquina.');

  const { pedido } = await pedirCertificado(data);
  const { status, stderr, stdout } = spawnSync('openssl', ['req', '-verify', '-noout'], { input: pedido });

  // Según la versión, por una salida o por la otra.
  expect(`${stdout.toString()}${stderr.toString()}`).toMatch(/verify ok/i);
  expect(status).toBe(0);
});

it('mostrar el resultado no muestra la clave', async () => {
  const result = await pedirCertificado(data);

  for (const text of [inspect(result, { depth: 5 }), JSON.stringify(result)]) {
    expect(text).not.toMatch(/PRIVATE|"d"/);
  }
});

it('la clave se guarda para quien la creó, y no pisa otra', async () => {
  const { clave } = await pedirCertificado(data);
  const path = join(folder, 'arca.clave');

  await guardarClave(clave, path);
  expect(createPrivateKey(readFileSync(path)).equals(clave)).toBe(true);

  // Windows no tiene estos permisos.
  if (process.platform !== 'win32') {
    expect(statSync(path).mode & 0o777).toBe(0o600);
  }

  await expect(guardarClave((await pedirCertificado(data)).clave, path)).rejects.toMatchObject({
    codigo: 'ENTRADA_INVALIDA',
    enviado: false,
  });
  expect(createPrivateKey(readFileSync(path)).equals(clave)).toBe(true);
});

it.each([
  ['un CUIT con el dígito mal', { cuit: '20333333335' }, 'El CUIT no es válido.'],
  ['un nombre con espacios', { nombre: 'mi certificado' }, 'solo letras, números y guiones'],
  ['una organización vacía', { organizacion: ' ' }, 'La organización tiene que tener'],
])('no arma uno con %s', async (_case, changes, message) => {
  const error: unknown = await pedirCertificado({ ...data, ...changes }).catch((reason: unknown) => reason);

  expect(error).toBeInstanceOf(ArcaError);
  expect((error as Error).message).toContain(message);
});
