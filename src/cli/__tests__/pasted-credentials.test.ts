import { describe, expect, it } from 'vitest';

import { validateConfigKey } from '../interactive/validate-config-key';

import { CONFIG_KEYS, runCli, testFolder, useConfigKeysFixture } from './config-keys.fixture';

useConfigKeysFixture();

/** Con la forma de una clave en base64, pero inventada: no abre nada. */
const BODY = `MIIEvQIBADANBgkqhkiG9w0BAQEFAASC${'Ficticia0Nada+Real/7x'.repeat(16)}==`;
const LINES = BODY.match(/.{1,64}/g) ?? [];
const pem = (separator: string, kind = 'PRIVATE KEY') =>
  [`-----BEGIN ${kind}-----`, ...LINES, `-----END ${kind}-----`].join(separator);

const IT_IS_A_PATH = 'va la ruta del archivo de la clave o del certificado, no su contenido';
const CREDENTIAL_KEYS = CONFIG_KEYS.filter((key) => /(?:^|\.)(?:key|cert)\./.test(key));

const SET = ['config', 'establecer'] as const;

/** Lo que se ve, sin los bordes ni los cortes de línea del panel. */
async function output(args: readonly string[], json: boolean): Promise<{ code: number; text: string }> {
  // `--json` va antes de los valores: después de `--` sería uno más.
  const { code, stderr, stdout } = await runCli(...args.slice(0, 2), ...(json ? ['--json'] : []), ...args.slice(2));

  return { code, text: (stdout + stderr).replace(/[┃│\s]+/g, ' ') };
}

/** Los pedazos de 8 letras de la clave que quedaron a la vista. */
function leaked(text: string): string[] {
  const visible = text.replaceAll(' ', '');

  return Array.from({ length: BODY.length - 7 }, (_, start) => BODY.slice(start, start + 8)).filter((piece) =>
    visible.includes(piece),
  );
}

async function expectSafe(args: readonly string[]): Promise<void> {
  for (const json of [false, true]) {
    const { code, text } = await output(args, json);

    expect(code).toBe(1);
    expect(leaked(text)).toEqual([]);
    expect(text).not.toContain('BEGIN');
    expect(text).toContain(IT_IS_A_PATH);
  }
}

describe('la clave o el certificado pegados donde va la ruta', () => {
  it('son las ocho claves de credenciales', () => {
    expect(CREDENTIAL_KEYS).toHaveLength(8);
  });

  it.each(CREDENTIAL_KEYS)('en %s no se repiten', async (key) => {
    await expectSafe([...SET, key, pem('\n')]);
    await expectSafe([...SET, key, BODY]);
  });

  it.each<[string, readonly string[]]>([
    ['el PEM en una línea', [pem(' ')]],
    ['el PEM sin separadores', [pem('')]],
    ['el PEM con \\n escritos', [pem(String.raw`\n`)]],
    ['el PEM con saltos de Windows', [pem('\r\n')]],
    ['el PEM sin comillas', pem(' ').split(' ')],
    ['el PEM de una clave RSA', [pem('\n', 'RSA PRIVATE KEY')]],
    ['el PEM después de --', ['--', pem('\n')]],
    ['el base64 en líneas', [LINES.join('\n')]],
    ['el base64 con \\n escritos', [LINES.join(String.raw`\n`)]],
    ['el base64 sin comillas', LINES],
    ['solo la primera línea', [LINES[0] ?? '']],
    ['el base64 después de --', ['--', BODY]],
    ['el base64 con guiones adelante', [`--${BODY}`]],
    ['el base64 con un guion adelante', [`-${BODY}`]],
    ['como un flag con =', [`--valor=${BODY}`]],
  ])('%s', async (_name, values) => {
    await expectSafe([...SET, 'key.testing', ...values]);
  });

  it.each<[string, readonly string[]]>([
    ['el PEM antes de la clave', [...SET, pem('\n'), 'key.testing']],
    ['el base64 antes de la clave', [...SET, BODY, 'key.testing']],
    ['después de --, antes de la clave', [...SET, '--', pem('\n'), 'key.testing']],
    ['clave=PEM', [...SET, `key.testing=${pem('\n')}`]],
    ['clave=base64', [...SET, `key.testing=${BODY}`]],
    ['--clave=base64', [...SET, `--key.testing=${BODY}`]],
    ['sin `establecer`', ['config', 'key.testing', BODY]],
    ['importar el PEM', ['certificado', 'importar', pem('\n')]],
    ['importar el PEM después de --', ['certificado', 'importar', '--', pem('\n')]],
    ['importar el base64', ['certificado', 'importar', BODY]],
  ])('%s', async (_name, args) => {
    await expectSafe(args);
  });
});

it.each(CREDENTIAL_KEYS)('en la pregunta de %s del asistente tampoco', (key) => {
  for (const value of [pem('\n'), BODY]) {
    expect(validateConfigKey(key, value)).toContain(IT_IS_A_PATH);
  }
});

describe('una ruta sigue saliendo en el error', () => {
  it.each([
    '/Users/anaficticia/Documents/CertificadosDeArca2026Testing/ClavePrivadaDeTesting2026/clave',
    'Documentos/CertificadosDeArca2026Testing/ClavePrivadaDeTesting2026/clave.key',
    'Mis documentos/Certificados de ARCA 2026/Clave privada de testing 2026/clave',
    `${'a'.repeat(80)}/clave`,
  ])('%s', async (path) => {
    for (const json of [false, true]) {
      const { code, text } = await output([...SET, 'key.testing', path], json);

      expect(code).toBe(1);
      expect(text).toContain('La ruta de la clave privada no existe: .../');
      expect(text.replaceAll(' ', '')).toContain(path.split('/').slice(-2).join('/').replaceAll(' ', ''));
    }
  });

  it('con un argumento de más o una opción que no existe, lo escrito', async () => {
    expect((await output([...SET, 'key.testing', './a.key', 'otra.key'], true)).text).toContain('otra.key');
    expect((await output([...SET, 'key.testing', '--efgh'], true)).text).toContain('--efgh');
    expect((await output(['certificado', 'importar', `${testFolder()}/no-existe.crt`], true)).text).toContain(
      'No se puede leer el certificado: .../config/no-existe.crt.',
    );
  });
});
