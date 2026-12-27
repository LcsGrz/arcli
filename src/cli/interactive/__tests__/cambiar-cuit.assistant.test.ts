import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import forge from 'node-forge';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { createCertificate } from '../../../testing/arca-server';
import { readPendingRows } from '../../../testing/pending-database';
import {
  arca,
  location,
  neverSent,
  run,
  usePendingCommands,
  writeConfig,
} from '../../commands/__tests__/pendientes.fixture';
import { selectIssuer } from '../../config-service';
import { runInteractiveMode } from '../interactive-mode';

import { EMIT, FC_STEPS } from './one-path.fixture';
import { startScript, type Steps } from './one-path.prompts';

/**
 * Cambiar de CUIT sin salir del asistente: el SDK de verdad contra el ARCA falso, así se ve con qué CUIT, punto de venta
 * y certificado llega cada cosa. De lo cargado para un CUIT no puede quedar nada al pasar al otro.
 */
vi.mock('../prompts', async (original) =>
  (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>()),
);
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());
vi.mock('../../../modules/parameters/health', () => ({ checkArcaHealth: vi.fn(async () => 'funcionando') }));
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));

usePendingCommands({ emits: true });

const ANA = '20111111112';
const ESTUDIO = '30709965812';
const MENU = /Qué querés hacer/;
const PICK = /Con qué CUIT/;
const EXIT: Steps[number] = [MENU, 'Salir'];
const CLIENTS = /con tus clientes/;
const AS_STUDIO = ['--emisor', 'estudio'] as const;
const INVOICE: Steps = [[MENU, 'Emitir factura'], ...FC_STEPS, EMIT];
const SWITCH: Steps = [
  [MENU, 'Cambiar de CUIT'],
  [PICK, 'estudio'],
];

let studioCertificate = '';

const configPath = (cuit?: string) => join(location().dataDirectory, ...(cuit ? ['datos', cuit] : []), 'config.json');
const saved = (cuit?: string) => JSON.parse(readFileSync(configPath(cuit), 'utf8')) as Record<string, unknown>;

/** Suma el segundo CUIT, con su certificado y su punto de venta. */
async function addStudio(): Promise<void> {
  await run('emisores', 'agregar', ESTUDIO, '--alias', 'estudio');

  const { cert, key } = createCertificate();
  const folder = location().dataDirectory;
  const paths = { cert: join(folder, 'estudio.crt'), key: join(folder, 'estudio.key') };

  studioCertificate = cert;
  writeFileSync(paths.cert, cert);
  writeFileSync(paths.key, key);
  writeFileSync(
    configPath(ESTUDIO),
    JSON.stringify({
      ...saved(ANA),
      cert: { produccion: paths.cert, testing: paths.cert },
      cuit: ESTUDIO,
      key: { produccion: paths.key, testing: paths.key },
      puntoVentaPorDefecto: 5,
    }),
  );
}

/** Como `arcli`: `emisor` es su `--emisor`. */
async function assistant(steps: Steps, emisor?: string, options: Parameters<typeof runInteractiveMode>[0] = {}) {
  const script = startScript(steps, () => undefined);

  // Lo que hace el programa antes de cada comando; los de armado dejaron el suyo.
  selectIssuer(emisor);
  await runInteractiveMode(options);
  expect(script.asked).toHaveLength(steps.length);

  return script;
}

const bodies = (operation: string) =>
  arca()
    .requests.filter((request) => request.operation === operation)
    .map(({ body }) => body);
const tag = (xml: string, name: string) => new RegExp(`<(?:\\w+:)?${name}>([^<]*)<`).exec(xml)?.[1];
const sentBy = () => bodies('FECAESolicitar').map((xml) => [tag(xml, 'Cuit'), tag(xml, 'PtoVta')]);

/** El punto de venta de cada venta guardada con ese CUIT. */
const numbersSavedBy = (cuit: string, environment: 'produccion' | 'testing') =>
  readPendingRows({ cuit, dataDirectory: location().dataDirectory, environment }).map((row) => String(row.punto_venta));

/** El certificado con el que se firmó cada login. */
const loginCertificates = () =>
  bodies('loginCms').map((xml) => {
    const cms = forge.asn1.fromDer(forge.util.decode64(tag(xml, 'in0') ?? ''));
    const { certificates } = forge.pkcs7.messageFromAsn1(cms) as forge.pkcs7.PkcsSignedData;

    return forge.pki.certificateToPem(certificates[0]!).replace(/\r/g, '');
  });

beforeEach(async () => {
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
  writeConfig({ asistente: { ofrecerGuardarCliente: false }, pdf: 'nunca' });
});

describe('con dos CUIT', () => {
  beforeEach(addStudio);

  it.each(['testing', 'produccion'] as const)('factura con uno, cambia y factura con el otro (%s)', async (entorno) => {
    await assistant([...INVOICE, ...SWITCH, ...INVOICE, EXIT], undefined, { produccion: entorno === 'produccion' });

    expect(sentBy()).toEqual([
      [ANA, '3'],
      [ESTUDIO, '5'],
    ]);
    expect(loginCertificates()).toEqual([arca().cert, studioCertificate].map((pem) => pem.replace(/\r/g, '')));
    expect(saved().emisorEnUso).toBe(ESTUDIO);
    // Lo emitido queda en la base de cada uno.
    expect([ANA, ESTUDIO].map((cuit) => numbersSavedBy(cuit, entorno))).toEqual([['3'], ['5']]);
  });

  it('los clientes y los pendientes son los del elegido', async () => {
    await run('clientes', 'agregar', '--cuit', '27333333339', '--nombre', 'De Ana SRL', '--ir-ri');
    await run('clientes', 'agregar', '--cuit', '30500010912', '--nombre', 'Del Estudio SA', '--ir-ri', ...AS_STUDIO);
    await neverSent();

    const list: Steps = [
      [MENU, 'Clientes'],
      [CLIENTS, 'Buscar'],
      [/cliente/i, BACK],
      [CLIENTS, BACK],
    ];
    const script = await assistant([...list, ...SWITCH, ...list, EXIT]);
    const lists = script.chooseFromFilterList.mock.calls.map(([, rows]) => JSON.stringify(rows));
    const menus = script.chooseStep.mock.calls
      .filter(([message]) => MENU.test(message))
      .map(([, choices]) => JSON.stringify(choices));

    expect(lists).toHaveLength(2);
    expect(lists[0]).toContain('De Ana SRL');
    expect(lists[0]).not.toContain('Del Estudio SA');
    expect(lists[1]).toContain('Del Estudio SA');
    expect(lists[1]).not.toContain('De Ana SRL');
    expect(menus[0]).toMatch(/1 comprobante pendiente/);
    expect(menus.at(-1)).not.toMatch(/pendiente/);
  });

  it('abierto con `--emisor`, el cambio no toca cuál está en uso', async () => {
    const { selectIssuer } = await import('../../config-service');

    selectIssuer('estudio');
    await assistant([[MENU, 'Cambiar de CUIT'], [PICK, ANA.slice(0, 2)], ...INVOICE, EXIT]);

    expect(sentBy()).toEqual([[ANA, '3']]);
    expect(saved().emisorEnUso).toBe(ANA);
  });

  it('volver de la lista, o elegir el que ya está, no cambia nada', async () => {
    const before = readFileSync(configPath(), 'utf8');

    await assistant([
      [MENU, 'Cambiar de CUIT'],
      [PICK, BACK],
      [MENU, 'Cambiar de CUIT'],
      [PICK, '20-11111111-2'],
      ...INVOICE,
      EXIT,
    ]);

    expect(sentBy()).toEqual([[ANA, '3']]);
    expect(readFileSync(configPath(), 'utf8')).toBe(before);
  });

  it('con la config del otro dañada, se avisa y se puede volver', async () => {
    writeFileSync(configPath(ESTUDIO), '{');

    await assistant([...SWITCH, [MENU, 'Cambiar de CUIT'], [PICK, '20-11111111-2'], ...INVOICE, EXIT]);

    expect(sentBy()).toEqual([[ANA, '3']]);
    expect(saved().emisorEnUso).toBe(ANA);
  });

  it('al otro sin certificado se le ofrece la guía, y se puede volver', async () => {
    writeFileSync(configPath(ESTUDIO), JSON.stringify({ cuit: ESTUDIO }));

    await assistant([...SWITCH, [/Falta completar la configuración/, 'Después'], EXIT]);

    expect(sentBy()).toEqual([]);
  });

  it('desde "Tus CUIT" de Configuración también se cambia', async () => {
    await assistant([
      [MENU, 'Configuración'],
      [/^Configuración/, 'Tus CUIT'],
      [/Tus CUIT/, 'Cambiar de CUIT'],
      [PICK, 'estudio'],
      ...INVOICE,
      EXIT,
    ]);

    expect(sentBy()).toEqual([[ESTUDIO, '5']]);
  });
});

describe('"Tus CUIT"', () => {
  beforeEach(addStudio);

  it('muestra la lista y pone y saca un alias, sin cambiar de CUIT', async () => {
    const alias = (typed: string): Steps => [
      [/Tus CUIT/, 'Poner un alias'],
      [/A cuál/, '20-11111111-2'],
      [/Alias/, typed],
    ];

    await assistant([
      [MENU, 'Configuración'],
      [/^Configuración/, 'Tus CUIT'],
      [/Tus CUIT/, 'Ver la lista'],
      ...alias('ana'),
      [/Tus CUIT/, BACK],
      [/^Configuración/, BACK],
      EXIT,
    ]);

    expect(saved()).toMatchObject({ emisorEnUso: ANA, emisores: [{ alias: 'ana', cuit: ANA }, { cuit: ESTUDIO }] });

    await assistant([
      [MENU, 'Configuración'],
      [/^Configuración/, 'Tus CUIT'],
      ...alias('-'),
      [/Tus CUIT/, BACK],
      [/^Configuración/, BACK],
      EXIT,
    ]);

    expect((saved().emisores as object[])[0]).toEqual({ cuit: ANA });
  });
});

describe('con un solo CUIT', () => {
  it('el menú no ofrece cambiar, y en "Tus CUIT" se agrega el segundo y se pasa a él', async () => {
    const script = await assistant([
      [MENU, 'Configuración'],
      [/^Configuración/, 'Tus CUIT'],
      [/Tus CUIT/, 'Agregar otro CUIT'],
      [/CUIT que querés agregar/, ESTUDIO],
      [/Alias/, 'estudio'],
      [/Pasamos a trabajar/, 'Sí, cambiar'],
      [/Falta completar la configuración/, 'Después'],
      EXIT,
    ]);
    const [first] = script.chooseStep.mock.calls.filter(([message]) => MENU.test(message));

    expect(JSON.stringify(first?.[1])).not.toContain('Cambiar de CUIT');
    expect(saved().emisorEnUso).toBe(ESTUDIO);
  });
});
