import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { drawnQr, readPdf, squash } from '../../../packages/pdf/src/__tests__/read-pdf';
import { qrMatrix } from '../../../packages/pdf/src/qr';
import { at } from '../../testing/indices';
import { stripAnsi } from '../../ui';
import { reportCliError } from '../error-output';
import { createProgram } from '../program';

import { mirrorArca } from './arca-mirror.fixture';
import { PROFILE_CUIT } from './arca-profile.fixture';
import { CLIENT_CUIT, CLOCK_CONFIG, sdk, useClockFixture } from './clock.fixture';

/**
 * Los PDF salen sin instalar nada: ni plugin ni navegador. Entra por el CLI entero con una carpeta de datos vacía y un
 * ARCA falso, dibuja de verdad y mira el PDF terminado: su texto y su QR.
 *
 * Tests primero: fallan hasta que ARCLI dibuje con `@arcli/pdf`.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('./clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const profile = useClockFixture();

type Json = Record<string, unknown>;

const ISSUER = { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' };
const oldPlugin = () => join(profile.configDirectory, 'plugins', 'pdf');
const pdfFolder = () => join(profile.configDirectory, 'pdf');

const configure = (extra: Json = {}) =>
  profile.writeConfig(
    profile.configWith(profile.healthy, {
      ...CLOCK_CONFIG,
      emisor: ISSUER,
      entornoPorDefecto: 'produccion',
      pdfCarpeta: pdfFolder(),
      ...extra,
    }),
  );

interface Run {
  readonly code: number;
  readonly stderr: string;
  readonly stdout: string;
}

/** Corre el comando y termina como `index.ts`. */
async function run(...args: readonly string[]): Promise<Run> {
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

async function runJson(...args: readonly string[]): Promise<Json> {
  const result = await run(...args, '--json');

  expect(result.code, `${result.stderr}${profile.stderr}`).toBe(0);

  return JSON.parse(result.stdout) as Json;
}

const flat = (text: string) => text.replace(/[│┃║╏╎┊▎╭╮╰╯─\s]+/g, ' ').trim();

/** El PDF que dice el `--json`, leído: tiene que existir. */
function pdfOf(json: Json) {
  expect(json.pdf, 'el PDF salió').toEqual({ ruta: expect.any(String) as string });

  const read = readPdf(readFileSync((json.pdf as { ruta: string }).ruta));

  return { read, text: squash(read.texts.map(({ text }) => text).join('')) };
}

const emit = (shortcut: string, args: readonly string[]) =>
  runJson(shortcut, ...args, '--emitir', '--exportar-pdf').then((json) => {
    expect(json, 'emitido').toMatchObject({ numero: 42 });

    return json;
  });

const CLIENT = ['--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'];
const CONSUMER = ['--cs', '--cfinal'];
const CBU = '0110599520000012345678';
const PDF_TEXTS = [
  ...['--descripcion', 'Servicios de noviembre', '--receptor-nombre', 'Cliente de Prueba SA'],
  ...['--receptor-domicilio', 'Calle Falsa 123', '--condicion-venta', 'contado'],
];
const FE = [
  ...['--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
  ...['--cm', '1450,25', '--item', 'S-1|Consultoría|2,5|600|unidades', '--id-impositivo', '12-3456789'],
];
const noteOn = (shortcut: string) => ['--ac', shortcut, '--apv', '3', '--ar', '42'];

interface Family {
  readonly args: readonly string[];
  /** El texto que tiene que estar en su PDF, además del número, el CAE y el emisor. */
  readonly contains: readonly string[];
  readonly invoice?: readonly [shortcut: string, args: readonly string[]];
  readonly shortcut: string;
}

const FCE = ['-m', '5000000', ...CLIENT, '--cbu', CBU, '--alias', 'MI.ALIAS.CBU'];
const BILLING_TEXTS = ['Cliente de Prueba SA', 'Calle Falsa 123', 'Contado'];

const FAMILIES: readonly Family[] = [
  {
    args: ['-m', '12100', ...CLIENT, ...PDF_TEXTS],
    contains: ['FACTURA A', 'COD.1', 'IVA 21%:$ 2.100,00', '$ 12.100,00', 'Servicios de noviembre', ...BILLING_TEXTS],
    shortcut: 'fa',
  },
  {
    args: ['-m', '12100', ...CONSUMER, ...PDF_TEXTS],
    contains: ['FACTURA B', 'COD.6', 'IVA Contenido: $ 2.100,00', '$ 12.100,00', ...BILLING_TEXTS],
    shortcut: 'fb',
  },
  {
    args: ['-m', '15000', ...CONSUMER, ...PDF_TEXTS],
    contains: ['FACTURA C', 'COD.11', '$ 15.000,00', 'QUINCE MIL CON 00/100', ...BILLING_TEXTS],
    shortcut: 'fc',
  },
  {
    args: [...FCE, ...PDF_TEXTS],
    contains: [
      'FACTURA DE CRÉDITO ELECTRÓNICA MiPyME A',
      'COD.201',
      CBU,
      'MI.ALIAS.CBU',
      'SCA - Sistema de circulación',
    ],
    shortcut: 'fcea',
  },
  {
    args: ['-m', '5000000', ...CLIENT, '--cbu', CBU, '--transferencia', 'adc', ...PDF_TEXTS],
    contains: ['COD.211', CBU, 'ADC - Agente de depósito colectivo'],
    shortcut: 'fcec',
  },
  {
    args: ['-m', '1000000', ...CLIENT, ...noteOn('fcea'), '--anulacion', ...PDF_TEXTS],
    contains: ['NOTA DE CRÉDITO ELECTRÓNICA MiPyME A', 'COD.203', 'ELECTRÓNICA MiPyME A 00003-00000042', 'Sí'],
    invoice: ['fcea', FCE],
    shortcut: 'ncea',
  },
  {
    args: ['-m', '1210', ...CLIENT, ...noteOn('fa'), ...PDF_TEXTS],
    contains: ['NOTA DE CRÉDITO A', 'COD.3', 'Comprobantes asociados: FACTURA A 00003-00000042'],
    invoice: ['fa', ['-m', '12100', ...CLIENT]],
    shortcut: 'nca',
  },
  {
    args: ['-m', '1000', ...CONSUMER, ...noteOn('fc'), ...PDF_TEXTS],
    contains: ['NOTA DE DÉBITO C', 'COD.12', 'Comprobantes asociados: FACTURA C 00003-00000042'],
    invoice: ['fc', ['-m', '5000', ...CONSUMER]],
    shortcut: 'ndc',
  },
  { args: ['-m', '12100', ...CLIENT, ...PDF_TEXTS], contains: ['RECIBO A', 'COD.4', '$ 12.100,00'], shortcut: 'ra' },
  { args: ['-m', '12100', ...CONSUMER, ...PDF_TEXTS], contains: ['RECIBO B', 'COD.9', '$ 12.100,00'], shortcut: 'rb' },
  { args: ['-m', '1000', ...CONSUMER, ...PDF_TEXTS], contains: ['RECIBO C', 'COD.15', '$ 1.000,00'], shortcut: 'rc' },
  {
    args: FE,
    contains: ['FACTURA DE EXPORTACIÓN', 'COD.19', 'ACME LLC', '12-3456789', 'Consultoría', 'US$ 1.500,00', 'USD - '],
    shortcut: 'fe',
  },
  {
    args: ['--ac', 'fe', '--apv', '3', '--ar', '42', '--item', 'Ajuste|1|100'],
    contains: ['NOTA DE CRÉDITO', 'COD.21', 'ACME LLC', 'Ajuste', 'US$ 100,00', '00003-00000042'],
    invoice: ['fe', FE],
    shortcut: 'nce',
  },
  {
    args: ['--ac', 'fe', '--apv', '3', '--ar', '42', '--item', 'Ajuste|1|100'],
    contains: ['NOTA DE DÉBITO', 'COD.20', 'ACME LLC', 'US$ 100,00', '00003-00000042'],
    invoice: ['fe', FE],
    shortcut: 'nde',
  },
];

beforeEach(() => {
  configure();
  mirrorArca();
  sdk.wsfex.getLastCmp.mockResolvedValue({
    FEXGetLast_CMPResult: { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXResult_LastCMP: { Cbte_nro: 41 } },
  });
});

/** La dirección del QR con lo que recibió ARCA: los campos y el orden de la RG 4892/2020, como salían con el plugin. */
function expectedQrUrl(json: Json): string {
  const isExport = 'exportacion' in json;
  const [last] = (isExport ? sdk.wsfex.authorize : sdk.wsfe.createVoucher).mock.lastCall ?? [];
  const sent = (isExport ? (last as { Cmp: Json }).Cmp : last) as Json;
  const date = String(isExport ? sent.Fecha_cbte : sent.CbteFch);
  const data = {
    ver: 1,
    fecha: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`,
    cuit: Number(PROFILE_CUIT),
    ptoVta: isExport ? sent.Punto_vta : sent.PtoVta,
    tipoCmp: isExport ? sent.Cbte_Tipo : sent.CbteTipo,
    nroCmp: 42,
    importe: isExport ? sent.Imp_total : sent.ImpTotal,
    moneda: isExport ? sent.Moneda_Id : sent.MonId,
    ctz: isExport ? sent.Moneda_ctz : sent.MonCotiz,
    tipoDocRec: isExport ? 80 : sent.DocTipo,
    nroDocRec: isExport ? sent.Cuit_pais_cliente : sent.DocNro,
    tipoCodAut: 'E',
    codAut: Number(json.cae),
  };

  return `https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(JSON.stringify(data)).toString('base64')}`;
}

describe.each(FAMILIES)('$shortcut sin plugin ni navegador', ({ args, contains, invoice, shortcut }) => {
  it.fails('sale al emitir y con `pdf generar`, con los datos y el QR de lo emitido', async () => {
    if (invoice) {
      await emit(...invoice);
    }

    const emitted = await emit(shortcut, args);
    const atEmission = pdfOf(emitted);
    const generated = pdfOf(await runJson('pdf', 'generar', shortcut, '42'));

    for (const text of [...contains, ISSUER.razonSocial, '00003-00000042', String(emitted.cae)]) {
      expect(atEmission.text).toContain(squash(text));
    }

    expect(generated.text, 'el mismo PDF').toBe(atEmission.text);
    expect(drawnQr(atEmission.read, atEmission.read.pages)).toEqual(qrMatrix(expectedQrUrl(emitted)));
    expect(existsSync(oldPlugin()), 'no instala nada').toBe(false);
  });
});

describe('moneda extranjera: el código ISO o US$, nunca el de ARCA', () => {
  it.fails.each([
    ['fa', 'EUR', '060', 'EUR 210,00'],
    ['fb', 'EUR', '060', 'IVA Contenido: EUR 210,00'],
    ['fb', 'USD', 'DOL', 'IVA Contenido: US$ 210,00'],
    ['fc', 'CHF', '009', 'CHF 1.210,00'],
  ])('%s en %s', async (shortcut, iso, arcaCode, expected) => {
    const receiver = shortcut === 'fa' ? CLIENT : CONSUMER;
    const { read, text } = pdfOf(await emit(shortcut, ['-m', '1210', ...receiver, '--moneda', iso, '--cm', '1450']));

    expect(text).toContain(squash(expected));
    expect(read.texts.filter((line) => new RegExp(`\\b${arcaCode}\\b`).test(line.text))).toEqual([]);
  });
});

describe('los textos salen tal cual', () => {
  const NAME = `O'Neill & Hijos "El <Bueno>" SRL`;

  it.fails.each([
    ['fa', ['-m', '12100', ...CLIENT, '--descripcion', NAME]],
    ['fe', [...FE, '--forma-pago', 'Contado & <30 días>']],
  ])('%s con &, comillas y <', async (shortcut, args) => {
    configure({ emisor: { ...ISSUER, razonSocial: 'Pérez & Cía' } });

    const { text } = pdfOf(await emit(shortcut, [...args, '--receptor-nombre', NAME]));

    expect(text).toContain(squash(NAME));
    expect(text).toContain(squash('Pérez & Cía'));
    expect(text).not.toMatch(/&(?:amp|lt|gt|quot|#39);/);
  });
});

describe('los caracteres que la fuente no puede dibujar', () => {
  const noticesOf = (json: Json) => (json.avisos as string[]).filter((notice) => notice.includes('recuadro'));

  it.fails.each([
    ['fa', ['-m', '12100', ...CLIENT, '--descripcion', 'Diseño 😀']],
    ['fe', ['--pais-destino', '212', '--cm', '1450,25', '--receptor-domicilio', 'Main 1', '--item', 'Diseño 😀|1|100']],
  ])('%s: un solo aviso dice cuáles y en qué dato, y el PDF sale igual', async (shortcut, args) => {
    const emitted = await emit(shortcut, [...args, '--receptor-nombre', '王 Trading']);

    pdfOf(emitted);

    for (const json of [emitted, await runJson('pdf', 'generar', shortcut, '42')]) {
      const [notice, ...others] = noticesOf(json);

      expect(others).toEqual([]);
      expect(notice).toMatch(/"王" en el nombre del receptor/);
      expect(notice).toMatch(/"😀" en la descripción/);
    }
  });

  it.fails.each([
    ['fa', ['-m', '12100', ...CLIENT, '--descripcion', 'Diseño 😀']],
    ['fe', ['--pais-destino', '212', '--cm', '1450,25', '--receptor-domicilio', 'Main 1', '--item', 'Diseño 😀|1|100']],
  ])('%s en texto: también, una sola vez', async (shortcut, args) => {
    const result = await run(shortcut, ...args, '--receptor-nombre', '王 Trading', '--emitir', '--exportar-pdf');

    expect(result.code, result.stderr).toBe(0);
    expect(flat(result.stdout)).toContain('PDF guardado en');
    expect(flat(result.stdout).match(/recuadro/g)).toHaveLength(1);
  });

  it.fails('con cirílico, griego, polaco o tildes no avisa', async () => {
    const name = 'Łódź Żółć Молоко Ελλάδα Ñandú Güemes';
    const json = await emit('fa', ['-m', '12100', ...CLIENT, '--receptor-nombre', name]);

    expect(pdfOf(json).text).toContain(squash(name));
    expect(json.avisos).toEqual([]);
  });
});

describe('si el PDF falla después de emitir', () => {
  /** No se puede crear la carpeta: en su lugar hay un archivo. */
  const blockFolder = () => writeFileSync(pdfFolder(), 'no es una carpeta');

  it.fails.each([
    ['fc', ['-m', '1000', ...CONSUMER]],
    ['fe', FE],
  ])('%s con --json: emitido, con su CAE, y cómo generar el PDF después', async (shortcut, args) => {
    blockFolder();

    const json = await emit(shortcut, args);

    expect(json.cae).toMatch(/^\d{14}$/);
    expect(json.pdf).toMatchObject({ error: { codigo: 'PDF_GENERATION_ERROR' } });
    expect((json.pdf as { error: Json }).error.sugerencia).toContain(
      `arcli pdf generar ${shortcut} 42 --pv 3 --produccion`,
    );
  });

  it.fails.each([
    ['fc', ['-m', '1000', ...CONSUMER]],
    ['fe', FE],
  ])('%s en texto: lo mismo', async (shortcut, args) => {
    blockFolder();

    const { code, stdout } = await run(shortcut, ...args, '--emitir', '--exportar-pdf');

    expect(code).toBe(0);
    expect(flat(stdout)).toMatch(/764639265\d{5}/);
    expect(flat(stdout)).toContain('El comprobante ya está emitido: solo faltó el PDF.');
    expect(flat(stdout)).toContain(`arcli pdf generar ${shortcut} 42 --pv 3 --produccion`);
  });

  it.fails('el comando que dice anda cuando se arregla lo que falló', async () => {
    blockFolder();
    await emit('fc', ['-m', '1000', ...CONSUMER]);
    configure({ pdfCarpeta: join(profile.configDirectory, 'otra') });

    pdfOf(await runJson('pdf', 'generar', 'fc', '42', '--pv', '3', '--produccion'));
  });
});

describe('el plugin viejo y su navegador', () => {
  /** La carpeta que dejaba `arcli pdf instalar`, con 2 MB. */
  function installOldPlugin(): void {
    const modules = join(oldPlugin(), 'node_modules', '@arcasdk', 'pdf');

    mkdirSync(modules, { recursive: true });
    mkdirSync(join(oldPlugin(), 'browsers'));
    writeFileSync(join(modules, 'package.json'), JSON.stringify({ main: 'index.js', version: '0.2.1' }));
    writeFileSync(join(modules, 'index.js'), 'throw new Error("el plugin viejo no se carga");');
    writeFileSync(join(oldPlugin(), 'browsers', 'chrome-headless-shell'), Buffer.alloc(2 * 1024 * 1024));
    chmodSync(join(oldPlugin(), 'browsers', 'chrome-headless-shell'), 0o755);
  }

  const STATUS_KEYS = ['instalado', 'navegador', 'origenNavegador', 'ruta', 'version', 'versionInstalada'];

  it.fails('aunque esté instalado no se usa', async () => {
    installOldPlugin();

    expect(pdfOf(await emit('fc', ['-m', '15000', ...CONSUMER])).text).toContain(squash('FACTURA C'));
  });

  it.fails('`pdf estado`: listo sin instalar nada, con los campos de siempre', async () => {
    const status = await runJson('pdf', 'estado');

    expect(status).toMatchObject({ avisos: [], instalado: true, navegador: null, origenNavegador: null });
    expect(Object.keys(status)).toEqual(expect.arrayContaining(STATUS_KEYS));
    expect(status.ruta).toBe(oldPlugin());
    expect(status.versionInstalada).toBe(status.version);
    expect(flat((await run('pdf', 'estado')).stdout)).not.toMatch(/pdf (?:des)?instalar/);
  });

  it.fails(
    '`pdf estado` y `config revisar`: dicen cuánto ocupa la carpeta vieja y cómo borrarla, sin dejar de estar bien',
    async () => {
      installOldPlugin();

      const { ok } = await runJson('config', 'revisar').then((report) => report as { ok: boolean });
      const report = await runJson('config', 'revisar');
      const [notice] = (await runJson('pdf', 'estado')).avisos as string[];

      for (const text of [notice, JSON.stringify(report), flat((await run('pdf', 'estado')).stdout)]) {
        expect(text).toMatch(/2 MB/);
        expect(text).toContain('`arcli pdf desinstalar`'.replaceAll('`', text?.includes('`') ? '`' : ''));
      }

      // Igual que sin la carpeta: es un consejo, no un problema.
      await run('pdf', 'desinstalar');
      expect((await runJson('config', 'revisar')).ok).toBe(ok);
    },
  );

  it.fails('`pdf instalar`: no descarga nada, dice que no hace falta y sale con 0', async () => {
    const status = await runJson('pdf', 'instalar');

    expect(status).toMatchObject({ instalado: true });
    expect(Object.keys(status)).toEqual(expect.arrayContaining(STATUS_KEYS));
    expect((status.avisos as string[]).join()).toContain('ya no hace falta');
    expect(existsSync(oldPlugin())).toBe(false);

    const text = await run('pdf', 'instalar');

    expect(text.code).toBe(0);
    expect(flat(text.stdout)).toContain('ya no hace falta');
  });

  it.fails('`pdf desinstalar`: borra la carpeta con su navegador, y los PDF siguen saliendo', async () => {
    installOldPlugin();

    expect(await runJson('pdf', 'desinstalar')).toEqual({ desinstalado: true, ruta: oldPlugin() });
    expect(existsSync(oldPlugin())).toBe(false);
    pdfOf(await emit('fc', ['-m', '15000', ...CONSUMER]));
    expect((await run('pdf', 'desinstalar')).code, 'sin nada que borrar').toBe(0);
  });

  it.fails('`pdfNavegador`: se guarda y avisa que ya no se usa; no cambia el PDF', async () => {
    const browser = join(profile.configDirectory, 'chrome');

    writeFileSync(browser, '');

    const { code, stderr, stdout } = await run('config', 'establecer', 'pdfNavegador', browser, '--json');

    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ pdfNavegador: expect.any(String) as string });
    expect(flat(stderr)).toMatch(/"pdfNavegador" está deprecada.*3\.0\.0/);
    pdfOf(await emit('fc', ['-m', '15000', ...CONSUMER]));
    expect((await run('config', 'eliminar', 'pdfNavegador')).code).toBe(0);
  });
});

it.fails('en un lote, cada comprobante sale con su PDF', async () => {
  const path = join(profile.configDirectory, 'lote.json');
  const item = { concepto: 'servicios', ivaReceptor: 'consumidor-final', tipoDocumento: 'consumidor-final' };
  let last = 41;

  sdk.wsfe.getLastVoucher.mockImplementation(async () => ({ cbteNro: last++ }));
  writeFileSync(path, JSON.stringify([1000, 2000].map((montoTotal) => ({ ...item, montoTotal }))));

  const results = (await runJson('fc', '--cargar', path, '--emitir', '--exportar-pdf')) as unknown as Json[];

  expect(results).toHaveLength(2);
  expect(pdfOf(at(results, 0)).text).toContain(squash('$ 1.000,00'));
  expect(pdfOf(at(results, 1)).text).toContain(squash('$ 2.000,00'));
});
