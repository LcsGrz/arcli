import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import forge from 'node-forge';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfigService } from '../../../modules/config/config.service';
import { BACK } from '../../../modules/interactive/wizard';
import { createCertificate } from '../../../testing/arca-server';
import { mockPdfRender } from '../../../testing/pdf-renderer';
import { readPendingRows } from '../../../testing/pending-database';
import { stripAnsi } from '../../../ui';
import {
  arca,
  invoice,
  location,
  neverSent,
  rowOf,
  run,
  sent,
  usePendingCommands,
  writeConfig,
} from '../../commands/__tests__/pendientes.fixture';
import { selectIssuer } from '../../config-service';
import { runInteractiveMode } from '../interactive-mode';
import { resetUnsavedIssuer } from '../issuer';

import { EMIT, EMIT_WITH_PDF, FC_STEPS, NO_EMAIL } from './one-path.fixture';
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

/** Como `arcli`: `emisor` es su `--emisor`. `onAsk` corre antes de cada respuesta. */
async function assistant(
  steps: Steps,
  emisor?: string,
  options: Parameters<typeof runInteractiveMode>[0] = {},
  onAsk: (message: string) => void = () => undefined,
) {
  const script = startScript(steps, onAsk);
  let written = '';
  // Acá y no antes: `run` devuelve la salida de verdad al terminar.
  const output = [process.stdout, process.stderr].map((out) =>
    vi.spyOn(out, 'write').mockImplementation((chunk) => {
      written += String(chunk);

      return true;
    }),
  );

  // Lo que hace el programa antes de cada comando; los de armado dejaron el suyo.
  selectIssuer(emisor);
  await runInteractiveMode(options);
  output.forEach((spy) => spy.mockRestore());
  expect(script.asked).toHaveLength(steps.length);

  return { ...script, shown: stripAnsi(written) };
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
  resetUnsavedIssuer();
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
  writeConfig({
    asistente: { ofrecerGuardarCliente: false },
    pdf: 'nunca',
    pdfCarpeta: join(location().dataDirectory, 'pdf'),
  });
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

  it('los ítems y lo que ofrece "Repetir" son los del elegido', async () => {
    await run('items', 'agregar', 'Cosa de Ana', '--precio', '100');
    await run('items', 'agregar', 'Cosa del Estudio', '--precio', '200', ...AS_STUDIO);

    const items: Steps = [
      [MENU, 'Ítems'],
      [/con tus ítems/, 'Buscar'],
      [/Qué ítem/, BACK],
      [/con tus ítems/, BACK],
    ];
    const repeat: Steps = [
      [MENU, 'Repetir'],
      [/querés repetir/, 'Factura C'],
      [/Cuál repetimos/, BACK],
      [/querés repetir/, BACK],
    ];
    const own: Steps = [...INVOICE, ...items, ...repeat];
    // En producción "Repetir" ofrece lo guardado en esta computadora; en testing, lo de ARCA.
    const script = await assistant([...own, ...SWITCH, ...own, EXIT], undefined, { produccion: true });
    const listsOf = (question: RegExp) =>
      script.chooseFromFilterList.mock.calls
        .filter(([message]) => question.test(message))
        .map(([, rows]) => JSON.stringify(rows));
    const [anaItems, studioItems] = listsOf(/Qué ítem/);
    const [anaVouchers, studioVouchers] = script.chooseStep.mock.calls
      .filter(([message]) => /Cuál repetimos/.test(message))
      .map(([, choices]) => JSON.stringify(choices));

    expect(anaItems).toContain('Cosa de Ana');
    expect(anaItems).not.toContain('Cosa del Estudio');
    expect(studioItems).toContain('Cosa del Estudio');
    expect(studioItems).not.toContain('Cosa de Ana');
    expect(anaVouchers).toContain('00003-');
    expect(anaVouchers).not.toContain('00005-');
    expect(studioVouchers).toContain('00005-');
    expect(studioVouchers).not.toContain('00003-');
  });

  it('lo respondido del emisor y sin guardar no pasa al PDF del otro', async () => {
    const drawn: string[] = [];
    mockPdfRender(async (data) => {
      drawn.push(JSON.stringify(data));

      return new Uint8Array([1]);
    });
    // Sin poder guardar, lo respondido queda en memoria hasta el final de la corrida.
    vi.spyOn(ConfigService.prototype, 'changeValues').mockImplementation(() => {
      throw new Error('sin permiso');
    });
    for (const cuit of [undefined, ESTUDIO]) {
      const config = saved(cuit);

      writeFileSync(configPath(cuit), JSON.stringify({ ...config, pdf: undefined }));
    }

    const issue = (name: string): Steps => [
      [MENU, 'Emitir factura'],
      ...FC_STEPS,
      EMIT_WITH_PDF,
      [/Razón social/, name],
      [/Domicilio comercial/, 'Calle 1'],
      [/inicio de actividades/, '1/01/2020'],
      [/Descripción/, ''],
      [/Nombre o razón social/, ''],
      [/Domicilio del receptor/, ''],
      [/Condición de venta/, 'Omitir'],
      NO_EMAIL,
    ];

    await assistant([...issue('Ana Pérez'), ...SWITCH, ...issue('Estudio SRL'), EXIT]);

    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toContain('Estudio SRL');
    expect(drawn[1]).not.toContain('Ana Pérez');
  });

  it('cambiar mientras se verifica un pendiente: se corta, queda como estaba y el menú es el del otro', async () => {
    const pending = await sent(invoice());

    arca().respond((operation) => (operation === 'FECompConsultar' ? 'cuelga' : undefined));

    const script = await assistant([...SWITCH, EXIT]);
    const menus = script.chooseStep.mock.calls
      .filter(([message]) => MENU.test(message))
      .map(([, choices]) => JSON.stringify(choices));

    expect(menus[0]).toMatch(/1 comprobante pendiente/);
    expect(menus.at(-1)).not.toMatch(/pendiente/);
    expect(rowOf(pending.id).estado).toBe('sin-confirmar');
    expect(sentBy()).toEqual([]);
    expect(script.shown).not.toContain('Ya estaba emitido');
  });

  it('abierto con `--emisor`, el cambio no toca cuál está en uso', async () => {
    // Abierto con el que está en uso y cambiado al otro: si el cambio se guardara, se vería.
    await assistant([...SWITCH, ...INVOICE, EXIT], ANA);

    expect(sentBy()).toEqual([[ESTUDIO, '5']]);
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

    await assistant([
      ...SWITCH,
      [/Falta completar la configuración/, 'Después'],
      [MENU, 'Cambiar de CUIT'],
      [PICK, '20-11111111-2'],
      ...INVOICE,
      EXIT,
    ]);

    expect(sentBy()).toEqual([[ANA, '3']]);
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

describe('si la lista de CUIT desaparece con el asistente abierto', () => {
  beforeEach(addStudio);

  it('no emite con el de la copia de antes: lo dice y no le manda nada a ARCA', async () => {
    const folder = location().dataDirectory;
    let menus = 0;

    const { shown } = await assistant([...INVOICE, [MENU, 'Emitir factura'], EXIT], 'estudio', {}, (message) => {
      // Volver a una versión anterior, como dicen los docs: la copia de antes en lugar del config.json.
      if (MENU.test(message) && ++menus === 2) {
        copyFileSync(join(folder, 'config.antes-de-varios-cuit.json'), configPath());
      }
    });

    expect(sentBy()).toEqual([[ESTUDIO, '5']]);
    expect(shown).toContain('La lista de tus CUIT ya no está');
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
