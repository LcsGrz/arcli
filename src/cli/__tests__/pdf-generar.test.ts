import { existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LocalDataError, type LocalDataErrorReason } from '../../modules/local-data/local-data-error';
import type { InvoicePdfData, InvoicePdfOptions } from '../../modules/pdf/pdf.types';
import type { VoucherRecord } from '../../modules/vouchers/voucher-record-store';
import { openSqliteVoucherRecordStore } from '../../services/data';
import { at } from '../../testing/indices';
import { mockPdfRender } from '../../testing/pdf-renderer';
import { stripAnsi } from '../../ui';
import { reportCliError } from '../error-output';
import { createProgram } from '../program';

import { arcaAnswersWith, arcaForgets, mirrorArca } from './arca-mirror.fixture';
import { PROFILE_CUIT } from './arca-profile.fixture';
import { CLIENT_CUIT, CLOCK_CONFIG, sdk, useClockFixture } from './clock.fixture';

/**
 * `arcli pdf generar <tipo> <numero>`: rehacer el PDF de un comprobante ya emitido. Entra por el CLI entero, con la
 * base real en una carpeta temporal y un ARCA falso que contesta la consulta con lo que recibió al emitir. Lo que se
 * compara es lo que recibe el que dibuja el PDF, contra lo que recibió al emitir ese mismo comprobante.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('./clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

/** Las operaciones de la base que fallan a propósito, y las que se llamaron. */
const base = vi.hoisted(() => ({ calls: [] as string[], faults: {} as Partial<Record<string, Error>> }));

// La base real, con cada operación anotada y la falla que pida el test.
vi.mock('../../services/data', async (original) => {
  const actual = await original<typeof import('../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: Parameters<typeof actual.openSqliteVoucherRecordStore>[0]) =>
      new Proxy(actual.openSqliteVoucherRecordStore(options), {
        get(target, property, receiver) {
          const value = Reflect.get(target, property, receiver) as unknown;

          return typeof value !== 'function' || typeof property !== 'string'
            ? value
            : async (...args: unknown[]) => {
                base.calls.push(property);

                if (base.faults[property]) {
                  throw base.faults[property];
                }

                return (value as (...values: unknown[]) => Promise<unknown>).apply(target, args);
              };
        },
      }),
  };
});

/*
 * El contrato propuesto, en un solo lugar: lo que todavía no existe en ningún otro comando.
 */

/** Los avisos de lo que ARCA no tiene nombran la opción para pasarlo. */
const PDF_DATA = {
  condicionVenta: ['--condicion-venta', 'contado'],
  descripcion: ['--descripcion', 'Servicios de noviembre'],
  domicilio: ['--receptor-domicilio', 'Calle Falsa 123'],
  nombre: ['--receptor-nombre', 'Cliente de Prueba SA'],
} as const;

const ALL_PDF_DATA = [...PDF_DATA.descripcion, ...PDF_DATA.domicilio, ...PDF_DATA.nombre];
const SALE_CONDITION = PDF_DATA.condicionVenta;

const profile = useClockFixture();

type Json = Record<string, unknown>;

interface Run {
  readonly code: number;
  readonly error?: Json;
  readonly stderr: string;
  readonly stdout: string;
}

interface DrawnPdf {
  readonly data: InvoicePdfData;
  readonly options: InvoicePdfOptions;
}

const ISSUER = { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' };

/** Lo que recibió el que dibuja cada PDF, en orden. */
let drawn: DrawnPdf[] = [];
let drawingFails = false;

/** La carpeta de la computadora en uso: la de la fixture o la de `otherComputer`. */
let computer = '';

const pdfFolder = () => join(computer, 'pdf');

/** Los PDF guardados, con su ruta dentro de `pdfCarpeta` y `/` en cualquier sistema. */
const savedPdfs = () =>
  existsSync(pdfFolder())
    ? readdirSync(pdfFolder(), { encoding: 'utf8', recursive: true })
        .filter((path) => path.endsWith('.pdf'))
        .map((path) => path.replaceAll('\\', '/'))
        .sort()
    : [];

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

/** Otra computadora con el mismo emisor: sin nada guardado, y ARCA con lo emitido. */
function otherComputer(extra: Json = {}): void {
  computer = profile.temporaryDirectory('arcli-otra-compu-');
  process.env.ARCLI_CONFIG_DIR = computer;
  writeFileSync(
    join(computer, 'config.json'),
    JSON.stringify(
      profile.configWith(profile.healthy, {
        ...CLOCK_CONFIG,
        emisor: ISSUER,
        entornoPorDefecto: 'produccion',
        pdfCarpeta: pdfFolder(),
        ...extra,
      }),
    ),
    'utf8',
  );
}

/** Corre el comando y termina como `index.ts`. */
async function run(args: readonly string[]): Promise<Run> {
  const json = args.includes('--json');
  const [stdoutStart, stderrStart] = [profile.stdout.length, profile.stderr.length];
  let code = 0;

  try {
    await createProgram().parseAsync(['node', 'arcli', ...args]);
  } catch (error) {
    code = reportCliError(error, json);
  }

  const stderr = stripAnsi(profile.stderr.slice(stderrStart));

  return {
    code,
    ...(json && code !== 0 ? { error: JSON.parse(stderr) as Json } : {}),
    stderr,
    stdout: stripAnsi(profile.stdout.slice(stdoutStart)),
  };
}

function jsonOf(result: Run): Json {
  expect(result.code, `tiene que terminar bien; stderr: ${flat(result.stderr)}`).toBe(0);

  return JSON.parse(result.stdout) as Json;
}

const flat = (text: string) => text.replace(/[│┃║╏╎┊▎╭╮╰╯─\s]+/g, ' ').trim();

/** Emite por el CLI con su PDF y devuelve lo que recibió el que lo dibujó. */
async function emit(shortcut: string, args: readonly string[]): Promise<DrawnPdf> {
  const before = drawn.length;
  const result = jsonOf(await run([shortcut, ...args, '--emitir', '--exportar-pdf', '--json']));

  expect(result, 'la preparación: emitido, guardado y con su PDF').toMatchObject({
    guardadoLocal: { guardado: true },
    numero: 42,
    pdf: { ruta: expect.any(String) as string },
  });
  expect(drawn).toHaveLength(before + 1);

  return at(drawn, before);
}

/** Las consultas de un comprobante que recibió ARCA. */
const arcaQueries = () => sdk.generic.call.mock.calls.filter(([, method]) => method === 'FECompConsultar').length;

/** Todo lo que recibió ARCA, de cualquier servicio. */
const arcaCalls = () =>
  Object.values(sdk)
    .flatMap((service) => Object.values(service))
    .reduce((total, mock) => total + mock.mock.calls.length, 0);

const emissions = () => sdk.wsfe.createVoucher.mock.calls.length + sdk.wsfex.authorize.mock.calls.length;

/** `arcli pdf generar`, que en ningún caso emite. */
async function generate(...args: readonly string[]): Promise<Run> {
  const before = emissions();
  const result = await run(['pdf', 'generar', ...args]);

  expect(emissions(), 'no emite nada').toBe(before);

  return result;
}

/** Genera con `--json` y devuelve el JSON y lo que recibió el que dibujó el PDF, que tiene que ser uno solo. */
async function regenerate(...args: readonly string[]): Promise<DrawnPdf & { readonly json: Json }> {
  const before = drawn.length;
  const json = jsonOf(await generate(...args, '--json'));

  expect(drawn).toHaveLength(before + 1);

  return { ...at(drawn, before), json };
}

const noticesOf = (json: Json) => (json.avisos as string[]).join('\n');

beforeEach(() => {
  drawn = [];
  drawingFails = false;
  base.calls.length = 0;
  base.faults = {};
  computer = profile.configDirectory;
  configure();
  mirrorArca();
  mockPdfRender(async (data, options) => {
    if (drawingFails) {
      throw new Error('no se pudo abrir la fuente');
    }

    drawn.push({ data, options });

    return new Uint8Array([drawn.length]);
  });
});

const CLIENT = ['--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'];
const CONSUMER = ['--cs', '--cfinal'];
const CBU = ['--cbu', '0110599520000012345678'];
const FA = ['-m', '12100', ...CLIENT, ...ALL_PDF_DATA, ...SALE_CONDITION];

interface Family {
  readonly args: readonly string[];
  /** Lo que ajusta una nota: se emite antes, con el número 42. */
  readonly invoice?: readonly [shortcut: string, args: readonly string[]];
  /** Si el tipo se repite, qué cambia. */
  readonly name?: string;
  readonly shortcut: string;
}

const noteOn = (shortcut: string) => ['--ac', shortcut, '--apv', '3', '--ar', '42'];

/** Uno por familia y letra que cambia lo que lleva el PDF. */
const FAMILIES: readonly Family[] = [
  // Con exento y no gravado: renglones aparte.
  { args: ['-m', '12100', ...CLIENT, '--exento', '500', '--nogravado', '300'], shortcut: 'fa' },
  { args: ['-m', '12100', ...CONSUMER], shortcut: 'fb' },
  { args: ['-m', '100', ...CONSUMER, '--moneda', 'USD', '--cm', '1450'], shortcut: 'fc' },
  { args: ['-m', '5000000', ...CLIENT, ...CBU], shortcut: 'fcea' },
  { args: ['-m', '1210', ...CLIENT, ...noteOn('fa')], invoice: ['fa', ['-m', '12100', ...CLIENT]], shortcut: 'nca' },
  { args: ['-m', '1000', ...CONSUMER, ...noteOn('fc')], invoice: ['fc', ['-m', '5000', ...CONSUMER]], shortcut: 'ndc' },
  {
    args: ['-m', '1000000', ...CLIENT, ...noteOn('fcea'), '--anulacion'],
    invoice: ['fcea', ['-m', '5000000', ...CLIENT, ...CBU]],
    shortcut: 'ncea',
  },
  { args: ['-m', '12100', ...CLIENT], shortcut: 'ra' },
  { args: ['-m', '1000', ...CONSUMER], shortcut: 'rc' },
  { args: ['-m', '12100', ...CONSUMER], shortcut: 'rb' },
  // Productos: sin período de servicio ni vencimiento.
  { args: ['-m', '12100', '--cp', '--cfinal'], name: 'fb de productos', shortcut: 'fb' },
  {
    args: ['-m', '2315', ...CLIENT, '--alicuota', '21:1210', '--alicuota', '10.5:1105'],
    name: 'fa con dos alícuotas',
    shortcut: 'fa',
  },
  {
    args: ['-m', '2315', ...CONSUMER, '--alicuota', '21:1210', '--alicuota', '10.5:1105'],
    name: 'fb con dos alícuotas',
    shortcut: 'fb',
  },
  {
    args: ['-m', '1210', ...CONSUMER, '--periodo-desde', '1/10/2026', '--periodo-hasta', '31/10/2026'],
    name: 'ncb por período',
    shortcut: 'ncb',
  },
  // Lleva la leyenda del crédito fiscal.
  {
    args: ['-m', '12100', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-rm'],
    name: 'fa a un monotributista',
    shortcut: 'fa',
  },
  { args: ['-m', '5000000', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-se', ...CBU], shortcut: 'fceb' },
  { args: ['-m', '5000000', ...CLIENT, ...CBU], shortcut: 'fcec' },
];

describe.each(FAMILIES.map((family) => ({ ...family, name: family.name ?? family.shortcut })))(
  'pdf generar $name: el mismo contenido que el PDF que salió al emitir',
  (family) => {
    const { args, invoice, shortcut } = family;

    async function emitFamily(): Promise<DrawnPdf> {
      if (invoice) {
        await emit(...invoice);
      }

      return emit(shortcut, [...args, ...ALL_PDF_DATA, ...SALE_CONDITION]);
    }

    it('guardado en esta computadora: sin una sola llamada a ARCA', async () => {
      const original = await emitFamily();
      const before = arcaCalls();
      const again = await regenerate(shortcut, '42');

      expect(arcaCalls(), 'no le pide nada a ARCA').toBe(before);
      expect(again.data).toEqual(original.data);
      expect(again.options).toEqual(original.options);
    });

    it('desde otra computadora: sale de ARCA, con lo que ARCA no tiene pasado por opción', async () => {
      const original = await emitFamily();

      otherComputer();

      const again = await regenerate(shortcut, '42', ...ALL_PDF_DATA, ...SALE_CONDITION);

      expect(arcaQueries()).toBeGreaterThan(0);
      expect(again.data).toEqual(original.data);
      expect(again.options).toEqual(original.options);
    });
  },
);

/** Con ítems: ARCA no los tiene, así que solo salen de lo guardado en esta computadora. */
describe('pdf generar: los ítems de un A, B o C', () => {
  const ITEMS = ['--item', 'Remera|2|15000', '--item', 'ENV-1|Envío|0,5|3500,55|servicio'];

  it.each<[string, readonly string[]]>([
    ['fa', CLIENT],
    ['fb', CONSUMER],
    ['fc', CONSUMER],
    ['ra', CLIENT],
    ['fcea', [...CLIENT, ...CBU]],
  ])('%s: el mismo PDF que al emitir, también con --arca', async (shortcut, args) => {
    const original = await emit(shortcut, [...args, ...ITEMS]);
    const { importeNetoGravado, importeTotal, items } = original.data;

    expect(items.map(({ descripcion, unidadMedida }) => [descripcion, unidadMedida])).toEqual([
      ['Remera', 'unidades'],
      ['ENV-1 - Envío', 'servicio'],
    ]);
    // El recibo A no discrimina el IVA en el detalle: sus ítems suman el total.
    expect(items.reduce((sum, { subtotal }) => sum + subtotal, 0)).toBeCloseTo(
      shortcut === 'ra' ? importeTotal : importeNetoGravado,
      6,
    );

    const again = await regenerate(shortcut, '42');

    expect(again.data).toEqual(original.data);
    // La descripción está: es la de cada ítem.
    expect(noticesOf(again.json)).not.toContain('--descripcion');
    expect((await regenerate(shortcut, '42', '--arca')).data).toEqual(original.data);
  });

  it('desde otra computadora sale un solo renglón y avisa que falta la descripción', async () => {
    await emit('fc', [...CONSUMER, ...ITEMS]);
    otherComputer();

    const { data, json } = await regenerate('fc', '42');

    expect(data.items).toMatchObject([{ descripcion: 'Según detalle', subtotal: 31_750.28 }]);
    expect(noticesOf(json)).toContain('--descripcion');
  });

  it('--descripcion cambia la de su único ítem; con más de uno es un error', async () => {
    await emit('fc', [...CONSUMER, '--item', 'Clase|4|2500']);

    expect((await regenerate('fc', '42', '--descripcion', 'Clases de noviembre')).data.items).toMatchObject([
      { cantidad: 4, descripcion: 'Clases de noviembre', precioUnitario: 2500, subtotal: 10_000 },
    ]);

    otherComputer();
    await emit('fc', [...CONSUMER, ...ITEMS]);

    const { code, error } = await generate('fc', '42', '--descripcion', 'Ropa', '--json');

    expect(code).toBe(1);
    expect(JSON.stringify(error)).toContain('2 ítems');
  });
});

describe('pdf generar: la nota que ajusta un período', () => {
  it.each([
    ['nca', CLIENT],
    ['ndb', CONSUMER],
    ['ncc', CONSUMER],
  ])('la %s lleva el período en el PDF: al emitir, desde lo guardado y desde ARCA', async (shortcut, client) => {
    const period = ['--periodo-desde', '1/10/2026', '--periodo-hasta', '31/10/2026'];
    const periodoAsociado = { desde: '20261001', hasta: '20261031' };

    expect((await emit(shortcut, ['-m', '1210', ...client, ...period])).data).toMatchObject({ periodoAsociado });
    expect((await regenerate(shortcut, '42')).data).toMatchObject({ periodoAsociado });

    otherComputer();
    expect((await regenerate(shortcut, '42')).data).toMatchObject({ periodoAsociado });
  });
});

describe('pdf generar: lo que contesta', () => {
  it('con --json: qué comprobante es, de dónde salió, la ruta del archivo y sin avisos', async () => {
    await emit('fa', FA);
    // Que el archivo que se mira sea el de este comando y no el de la emisión.
    configure({ pdfCarpeta: join(computer, 'pdf', 'otra') });

    const { json } = await regenerate('fa', '42');
    const [path] = savedPdfs().filter((saved) => saved.startsWith('otra/'));

    expect(json).toMatchObject({ avisos: [], entorno: 'produccion', numero: 42, origen: 'local', puntoVenta: 3 });
    expect(path).toBe(`otra/${PROFILE_CUIT}/factura-a_0003-00000042.pdf`);
    expect((json.pdf as Json).ruta).toBe(join(pdfFolder(), ...String(path).split('/')));
  });

  it('en texto: dice dónde quedó el PDF', async () => {
    await emit('fa', FA);

    const result = await generate('fa', '42');

    expect(result.code, flat(result.stderr)).toBe(0);
    expect(flat(result.stdout)).toContain('PDF guardado en');
  });

  it('--pv elige el punto de venta, como en `consultar`', async () => {
    await emit('fa', [...FA, '--pv', '5']);

    expect((await regenerate('fa', '42', '--pv', '5')).data.puntoVenta).toBe(5);
  });

  it('un archivo que ya existe no se pisa: el nuevo lleva -2, como al emitir', async () => {
    await emit('fa', FA);

    const { json } = await regenerate('fa', '42');

    expect(savedPdfs()).toEqual([
      `${PROFILE_CUIT}/factura-a_0003-00000042-2.pdf`,
      `${PROFILE_CUIT}/factura-a_0003-00000042.pdf`,
    ]);
    expect((json.pdf as Json).ruta).toMatch(/factura-a_0003-00000042-2\.pdf$/);
  });

  it('si no se puede dibujar, el comando falla con el error de siempre y sin archivo', async () => {
    await emit('fa', FA);
    drawingFails = true;

    const result = await generate('fa', '42', '--json');

    expect(result.error).toMatchObject({ codigo: 'PDF_GENERATION_ERROR' });
    expect(result.stdout).toBe('');
    expect(savedPdfs()).toHaveLength(1);
  });
});

describe('pdf generar: lo que no está, o está incompleto, se pide a ARCA', () => {
  it('lo guarda: después `consultar` lo contesta desde esta computadora', async () => {
    await emit('fa', FA);
    otherComputer();

    expect((await regenerate('fa', '42')).json).toMatchObject({ origen: 'arca' });
    expect(jsonOf(await run(['consultar', 'fa', '42', '--json']))).toMatchObject({ numero: 42, origen: 'local' });
  });

  it('guardado sin el detalle: se pide a ARCA y sale con el detalle', async () => {
    const original = await emit('fa', FA);

    otherComputer();

    // Lo mínimo que acepta la base, sin `detalleCompleto`: faltan el IVA, el receptor y las fechas de servicio.
    const minimal: VoucherRecord = {
      cae: original.data.cae,
      fecha: original.data.cbteFecha.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
      fuente: 'importado',
      numero: 42,
      puntoVenta: 3,
      servicio: 'wsfe',
      tipo: 1,
      totalCentavos: 1_210_000,
    };

    await openSqliteVoucherRecordStore({
      clock: { now: () => new Date() },
      cuit: PROFILE_CUIT,
      dataDirectory: computer,
      environment: 'produccion',
      version: '0.0.0-test',
    }).save(minimal);

    const { data } = await regenerate('fa', '42', ...ALL_PDF_DATA, ...SALE_CONDITION);

    expect(data).toEqual(original.data);
  });

  it('si ARCA no lo tiene: VOUCHER_NOT_FOUND y ningún archivo', async () => {
    const result = await generate('fa', '42', '--json');

    expect(result.error).toMatchObject({ codigo: 'VOUCHER_NOT_FOUND' });
    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe('');
    expect(savedPdfs()).toEqual([]);
  });
});

describe('pdf generar: lo que ARCA no tiene', () => {
  it('si falta, el PDF sale igual y `avisos` nombra la opción de cada dato', async () => {
    await emit('fa', FA);
    otherComputer();

    const { json } = await regenerate('fa', '42');

    expect(savedPdfs()).toHaveLength(1);

    for (const [flag] of Object.values(PDF_DATA)) {
      expect(noticesOf(json)).toContain(flag);
    }
  });

  it('la condición de venta que no se sabe: el aviso dice la de la config, o que falta', async () => {
    await emit('fa', FA);
    otherComputer({ condicionVenta: 'cuenta-corriente' });

    const fromConfig = await regenerate('fa', '42');

    expect(fromConfig.data.condicionVenta).toBe('Cuenta Corriente');
    expect(noticesOf(fromConfig.json)).toMatch(/"Cuenta Corriente".*--condicion-venta/);

    otherComputer();

    const missing = await regenerate('fa', '42');

    expect(missing.data.condicionVenta).toBeUndefined();
    expect(noticesOf(missing.json)).toMatch(/Falta la condición de venta.*--condicion-venta/);
  });

  it('a consumidor final sin identificar no le faltan el nombre ni el domicilio; a uno con DNI, sí', async () => {
    await emit('fb', ['-m', '1000', ...CONSUMER]);
    otherComputer();

    const unidentified = noticesOf((await regenerate('fb', '42')).json);

    expect(unidentified).toContain('--descripcion');
    expect(unidentified).not.toMatch(/--receptor/);

    arcaAnswersWith({ DocNro: 30_111_222, DocTipo: 96 });
    otherComputer();

    const identified = noticesOf((await regenerate('fb', '42')).json);

    expect(identified).toContain('--receptor-nombre');
    expect(identified).toContain('--receptor-domicilio');
  });

  it('solo avisa de lo que falta', async () => {
    await emit('fa', FA);
    otherComputer();

    const { data, json } = await regenerate('fa', '42', ...PDF_DATA.nombre);

    expect(data.receptor.razonSocial).toBe(PDF_DATA.nombre[1]);
    expect(noticesOf(json)).toContain(PDF_DATA.descripcion[0]);
    expect(noticesOf(json)).toContain(PDF_DATA.domicilio[0]);
    expect(noticesOf(json)).not.toContain(PDF_DATA.nombre[0]);
  });

  it('en texto, el aviso también se ve', async () => {
    await emit('fa', FA);
    otherComputer();

    const result = await generate('fa', '42');

    expect(result.code, flat(result.stderr)).toBe(0);
    expect(flat(`${result.stdout} ${result.stderr}`)).toContain(PDF_DATA.nombre[0]);
  });

  it('lo que se pasa por opción le gana a lo guardado, y lo demás queda', async () => {
    await emit('fa', FA);

    const { data } = await regenerate('fa', '42', '--receptor-nombre', 'Otro Nombre SRL');

    expect(data.receptor).toMatchObject({ domicilio: PDF_DATA.domicilio[1], razonSocial: 'Otro Nombre SRL' });
    expect(at(data.items, 0).descripcion).toContain(PDF_DATA.descripcion[1]);
  });
});

describe('pdf generar: no cambia lo guardado', () => {
  it('ni con datos por opción ni con otro emisor en la config: el próximo sale como el primero', async () => {
    const original = await emit('fa', FA);

    configure({ emisor: { ...ISSUER, domicilio: 'Avenida Nueva 456' } });
    await regenerate(
      ...['fa', '42', '--descripcion', 'Otra', '--receptor-nombre', 'Otro', '--receptor-domicilio', 'Otro 1'],
      ...['--cv', 'cheque'],
    );

    expect((await regenerate('fa', '42')).data).toEqual(original.data);
  });

  it('con --arca le pregunta a ARCA y no pierde lo que solo está guardado', async () => {
    const original = await emit('fa', FA);
    const before = arcaQueries();
    const { data, json } = await regenerate('fa', '42', '--arca');

    expect(arcaQueries()).toBe(before + 1);
    expect(json).toMatchObject({ avisos: [], origen: 'arca' });
    expect(data).toEqual(original.data);
  });
});

describe('pdf generar: los datos del emisor', () => {
  const MOVED = { ...ISSUER, domicilio: 'Avenida Nueva 456', razonSocial: 'Otra Razón Social SRL' };

  it('salen de lo guardado con el comprobante, aunque la config haya cambiado', async () => {
    const original = await emit('fa', FA);

    configure({ emisor: MOVED });

    expect((await regenerate('fa', '42')).data.emisor).toEqual(original.data.emisor);
  });

  // Lo que no estaba configurado al emitir no se agrega: el PDF rehecho diría algo que el original no decía.
  it('IIBB, condición de IVA y condición de venta configurados después no aparecen', async () => {
    const original = await emit('fa', [...CLIENT, '-m', '12100', ...ALL_PDF_DATA]);

    configure({
      condicionVenta: 'cheque',
      emisor: { ...ISSUER, condicionIva: 'sujeto-exento', iibb: '901-123456-7' },
    });

    expect((await regenerate('fa', '42')).data).toEqual(original.data);
  });

  it('si no quedaron guardados, salen de la config', async () => {
    await emit('fa', FA);
    otherComputer({ emisor: MOVED });

    expect((await regenerate('fa', '42')).data.emisor).toMatchObject({
      domicilioComercial: MOVED.domicilio,
      razonSocial: MOVED.razonSocial,
    });
  });

  it('si no están en ningún lado: PDF_ISSUER_INCOMPLETE, como al emitir, y ningún archivo', async () => {
    await emit('fa', FA);
    otherComputer({ emisor: {} });

    const result = await generate('fa', '42', '--json');

    expect(result.error).toMatchObject({ codigo: 'PDF_ISSUER_INCOMPLETE' });
    expect(savedPdfs()).toEqual([]);
  });
});

describe('pdf generar: testing y producción no se mezclan', () => {
  it('el mismo tipo, punto de venta y número en los dos entornos son dos comprobantes', async () => {
    const production = await emit('fc', ['-m', '1000', ...CONSUMER]);
    // Desde acá ARCA contesta con el de testing.
    const testing = await emit('fc', ['-m', '2000', ...CONSUMER, '--testing']);

    const fromProduction = await regenerate('fc', '42', '--produccion');
    const fromTesting = await regenerate('fc', '42', '--testing');

    expect(fromProduction.json).toMatchObject({ entorno: 'produccion' });
    expect(fromProduction.data).toEqual(production.data);
    expect(fromProduction.options).toEqual(production.options);
    expect(fromTesting.json).toMatchObject({ entorno: 'testing' });
    expect(fromTesting.data).toEqual(testing.data);
    // El pie "COMPROBANTE DE PRUEBA".
    expect(fromTesting.options).toEqual(testing.options);
    expect(savedPdfs()).toEqual([
      `${PROFILE_CUIT}/factura-c_0003-00000042-2.pdf`,
      `${PROFILE_CUIT}/factura-c_0003-00000042.pdf`,
      `testing/${PROFILE_CUIT}/factura-c_0003-00000042-2.pdf`,
      `testing/${PROFILE_CUIT}/factura-c_0003-00000042.pdf`,
    ]);
  });

  it('en testing, lo que solo tiene ARCLI sale de lo guardado', async () => {
    const original = await emit('fa', [...FA, '--testing']);

    expect((await regenerate('fa', '42', '--testing')).data).toEqual(original.data);
  });

  it('guardado solo en testing, en producción no existe', async () => {
    await emit('fc', ['-m', '2000', ...CONSUMER, '--testing']);
    arcaForgets();

    const result = await generate('fc', '42', '--produccion', '--json');

    expect(result.error).toMatchObject({ codigo: 'VOUCHER_NOT_FOUND' });
    expect(savedPdfs()).toEqual([`testing/${PROFILE_CUIT}/factura-c_0003-00000042.pdf`]);
  });
});

describe('pdf generar: errores de entrada, sin llamar a ARCA', () => {
  it.each<[string, readonly string[], RegExp]>([
    // La E lleva forma de pago, que ya va en el comprobante.
    ['una condición de venta en la E', ['fe', '42', '--cv', 'contado'], /--condicion-venta.*forma de pago/],
    ['el nombre de la E de más de 200 (1651)', ['fe', '42', '--receptor-nombre', 'x'.repeat(201)], /200.*1651/],
    // Los mismos textos que `consultar`.
    ['un tipo que no existe', ['zz', '42'], /El tipo "zz" no es válido/],
    ['un número que no es', ['fa', '0'], /El número "0" no es válido/],
    // El límite de --descripcion al emitir.
    ['una descripción de más de 200', ['fa', '42', '--descripcion', 'x'.repeat(201)], /parámetros inválidos/],
  ])('%s', async (_name, args, message) => {
    const result = await generate(...args, '--json');

    expect(result.error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(result.error?.error).toMatch(message);
    expect(arcaCalls()).toBe(0);
    expect(savedPdfs()).toEqual([]);
  });
});

describe('pdf generar: los que ARCLI todavía no puede dibujar bien', () => {
  it.each<[string, string, Json, RegExp]>([
    ['una B con tributos', 'fb', { ImpTotal: 1050, ImpTrib: 50 }, /otros tributos.* \$ 50\./],
    ['una C con tributos', 'fc', { ImpTotal: 1050, ImpTrib: 50 }, /otros tributos.* \$ 50\./],
    ['uno con CAEA', 'fc', { EmisionTipo: 'CAEA' }, /CAEA/],
  ])('%s: error claro, sin PDF', async (_name, shortcut, fields, message) => {
    await emit(shortcut, ['-m', '1000', ...CONSUMER]);
    otherComputer();
    arcaAnswersWith(fields);

    const before = drawn.length;
    const result = await generate(shortcut, '42', '--json');

    expect(result.error).toMatchObject({ codigo: 'PDF_GENERATION_ERROR' });
    expect(result.error?.error).toMatch(message);
    expect(result.stdout).toBe('');
    expect(drawn).toHaveLength(before);
    expect(savedPdfs()).toEqual([]);
  });
});

describe('pdf generar: la base de esta computadora falla', () => {
  const UNREADABLE = /No se pudieron leer los datos guardados en esta computadora/;
  const fault = (reason: LocalDataErrorReason) => new LocalDataError(reason, `falla de prueba: ${reason}`);
  const reads = () => base.calls.filter((method) => method === 'findByNumber').length;

  it('si no se puede leer lo guardado, lo dice en `avisos`: no es lo mismo que no tenerlo', async () => {
    await emit('fa', FA);
    base.faults = { findByNumber: fault('unavailable') };

    expect(noticesOf((await regenerate('fa', '42')).json)).toMatch(UNREADABLE);

    otherComputer();
    base.faults = {};

    expect(noticesOf((await regenerate('fa', '42')).json)).not.toMatch(UNREADABLE);
  });

  it('tomada al leer: no la espera otra vez', async () => {
    await emit('fa', FA);
    base.calls.length = 0;
    base.faults = { findByNumber: fault('locked') };

    expect(noticesOf((await regenerate('fa', '42')).json)).toMatch(UNREADABLE);
    expect(base.calls).toEqual(['findByNumber']);
  });

  it('tomada al guardar lo de ARCA: no la espera otra vez para leer', async () => {
    await emit('fa', FA);
    base.calls.length = 0;
    base.faults = { save: fault('locked') };

    expect(noticesOf((await regenerate('fa', '42', '--arca')).json)).toMatch(UNREADABLE);
    expect(base.calls).toEqual(['save']);
  });

  // Sin lugar no se puede escribir, pero sí leer: lo guardado al emitir se usa igual.
  it('sin lugar en el disco al guardar: usa lo guardado', async () => {
    const original = await emit('fa', FA);

    base.faults = { save: fault('disk-full') };

    const { data, json } = await regenerate('fa', '42', '--arca');

    expect(data).toEqual(original.data);
    expect(json.avisos).toEqual([]);
    expect(reads()).toBeGreaterThan(0);
  });

  describe('y el PDF tampoco sale', () => {
    const SET_ASIDE = /comprobantes\.rota-/;

    async function damagedBase(): Promise<void> {
      await emit('fa', FA);

      const file = join(computer, 'datos', PROFILE_CUIT, 'produccion', 'comprobantes.db');

      writeFileSync(file, 'esto no es una base');
      // Con fecha vieja: a una recién escrita ARCLI la vuelve a mirar 3 s antes de apartarla (puede estar copiándose).
      utimesSync(file, 0, 0);
      drawingFails = true;
    }

    it('en texto, el aviso de la base sale igual, además del error', async () => {
      await damagedBase();

      const result = await generate('fa', '42');

      expect(result.code).toBe(1);
      expect(flat(result.stderr)).toMatch(SET_ASIDE);
      expect(flat(result.stderr)).toContain('no se pudo abrir la fuente');
    });

    it('con --json, va en la `sugerencia`: stderr sigue siendo un solo JSON', async () => {
      await damagedBase();

      const result = await generate('fa', '42', '--json');

      expect(result.error).toMatchObject({ codigo: 'PDF_GENERATION_ERROR' });
      expect(result.error?.sugerencia).toMatch(SET_ASIDE);
      expect(result.stdout).toBe('');
    });

    it('sin poder leer el emisor guardado, el error de que falta lo explica', async () => {
      await emit('fa', FA);
      configure({ emisor: {} });
      base.faults = { findByNumber: fault('unavailable') };

      const result = await generate('fa', '42', '--json');

      expect(result.error).toMatchObject({ codigo: 'PDF_ISSUER_INCOMPLETE' });
      expect(result.error?.sugerencia).toContain('arcli config establecer emisor');
      expect(result.error?.sugerencia).toContain('No se pudo leer lo guardado en esta computadora');
    });
  });
});

/** Un cliente con letras que no son Latin-1: WSFEX las devuelve como `¿`. */
const FOREIGN = ['--receptor-nombre', 'Łódź O’Neill', '--receptor-domicilio', 'Ulica Świętej 1'];
const PLAIN_FOREIGN = ['--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St'];
const EXPORT_BASE = ['--pais-destino', '212', '--cm', '1450,25'];
const EXPORT_ITEMS = ['--item', 'S-1|Consultoría|2,5|600|unidades', '--item', '|Café molido|1|100|kilogramos'];
const FE = [...PLAIN_FOREIGN, ...EXPORT_BASE, ...EXPORT_ITEMS];
const exportNoteOn = ['--ac', 'fe', '--apv', '3', '--ar', '42', '--item', 'Ajuste|1|100'];

/** Las consultas a WSFEX, sin contar la emisión. */
const wsfexTables = () => [sdk.wsfex.getParamDstPais, sdk.wsfex.getParamMon, sdk.wsfex.getParamUMed];

describe('pdf generar: la E y sus notas', () => {
  beforeEach(() => {
    sdk.wsfex.getLastCmp.mockResolvedValue({
      FEXGetLast_CMPResult: { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXResult_LastCMP: { Cbte_nro: 41 } },
    });
    sdk.wsfex.getParamUMed.mockResolvedValue({
      FEXGetPARAM_UMedResult: {
        FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
        FEXResultGet: {
          ClsFEXResponse_UMed: [
            { Umed_Ds: 'kilogramos', Umed_Id: 1 },
            { Umed_Ds: 'unidades', Umed_Id: 7 },
          ],
        },
      },
    });
  });

  const EXPORT_FAMILIES: ReadonlyArray<Family & { readonly name: string }> = [
    {
      args: [...FE, '--observaciones', 'Pedido 7', '--obs-comerciales', 'Sin devolución', '--fecha-pago', '31/12/2099'],
      name: 'fe de servicios, con observaciones y fecha de pago',
      shortcut: 'fe',
    },
    {
      args: [
        ...FE,
        ...['--tipo-expo', '1', '--incoterm', 'FOB', '--permiso-existente', '--permiso', '26001EC01000001A'],
        ...['--id-impositivo', '12-3456789', '--forma-pago', 'Carta de crédito', '--actividad', '620100'],
      ],
      name: 'fe de bienes, con permiso, incoterm y forma de pago',
      shortcut: 'fe',
    },
    { args: exportNoteOn, invoice: ['fe', FE], name: 'nce', shortcut: 'nce' },
    { args: exportNoteOn, invoice: ['fe', FE], name: 'nde', shortcut: 'nde' },
  ];

  describe.each(EXPORT_FAMILIES)('$name: el mismo contenido que al emitir', ({ args, invoice, shortcut }) => {
    async function emitFamily(...extra: readonly string[]): Promise<DrawnPdf> {
      if (invoice) {
        await emit(invoice[0], [...invoice[1], ...extra]);
      }

      return emit(shortcut, [...args, ...extra]);
    }

    it('guardado en esta computadora: sin una sola llamada a ARCA', async () => {
      const original = await emitFamily();
      const before = arcaCalls();
      const again = await regenerate(shortcut, '42');

      expect(arcaCalls(), 'no le pide nada a ARCA').toBe(before);
      expect(again.json).toMatchObject({ atajo: shortcut, avisos: [], numero: 42, origen: 'local' });
      expect(again.data).toEqual(original.data);
      expect(again.options).toEqual(original.options);
    });

    it('desde otra computadora: sale de ARCA, se guarda y el próximo ya no la consulta', async () => {
      const original = await emitFamily();

      otherComputer();

      const fromArca = await regenerate(shortcut, '42');

      expect(fromArca.json).toMatchObject({ avisos: [], origen: 'arca' });
      expect(fromArca.data).toEqual(original.data);

      const before = arcaCalls();
      const saved = await regenerate(shortcut, '42');

      expect(arcaCalls()).toBe(before);
      expect(saved.json).toMatchObject({ avisos: [], origen: 'local' });
      expect(saved.data).toEqual(original.data);
    });

    it('en testing, que siempre consulta a ARCA', async () => {
      const original = await emitFamily('--testing');
      const again = await regenerate(shortcut, '42', '--testing');

      expect(again.json).toMatchObject({ avisos: [], entorno: 'testing', origen: 'arca' });
      expect(again.data).toEqual(original.data);
      expect(again.options).toEqual(original.options);
    });
  });

  it('en pesos y sin CUIT del país, desde ARCA: el cliente va con su ID impositivo', async () => {
    sdk.wsfex.getParamMon.mockResolvedValue({
      FEXGetPARAM_MONResult: {
        FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
        FEXResultGet: { ClsFEXResponse_Mon: [{ Mon_Ds: 'Pesos Argentinos', Mon_Id: 'PES' }] },
      },
    });
    sdk.wsfex.getParamDstCuit.mockResolvedValue({
      FEXGetPARAM_DST_CUITResult: { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXResultGet: {} },
    });

    const original = await emit('fe', [
      ...PLAIN_FOREIGN,
      ...['--pais-destino', '212', '--moneda', 'PES', '--id-impositivo', '12-3456789', '--item', 'Consultoría|1|100'],
    ]);

    otherComputer();

    const { data, json } = await regenerate('fe', '42');

    expect(json.avisos).toEqual([]);
    expect(data).toEqual(original.data);
    expect(data.receptor.documentoNro).toBe('12-3456789');
  });

  describe('las letras que ARCA cambia por ¿', () => {
    const ITEM = ['--item', 'Usługa|1|100'];
    const LODZ = [...FOREIGN, ...EXPORT_BASE, ...ITEM];

    it.each(['--arca', '--testing'])('con %s vale lo guardado al emitir, también la segunda vez', async (flag) => {
      const original = await emit('fe', [...LODZ, ...(flag === '--testing' ? [flag] : [])]);

      for (const time of ['primera', 'segunda']) {
        const { data, json } = await regenerate('fe', '42', flag);

        expect(json, time).toMatchObject({ avisos: [], origen: 'arca' });
        expect(data).toEqual(original.data);
      }
    });

    it('sin lo guardado, avisa cada texto con la opción para pasarlo, y con la opción ya no', async () => {
      const original = await emit('fe', [...LODZ, '--forma-pago', 'Przelew € 30 dni']);

      otherComputer();

      // Traído de ARCA y ya guardado: sigue siendo el texto de ARCA.
      for (const origen of ['arca', 'local']) {
        const { data, json } = await regenerate('fe', '42');
        const notices = noticesOf(json);

        expect(json).toMatchObject({ origen });
        expect(data.receptor.razonSocial).toBe("¿ód¿ O'Neill");
        expect(notices).toMatch(/nombre.*"¿ód¿ O'Neill".*--receptor-nombre/);
        expect(notices).toMatch(/domicilio.*--receptor-domicilio/);
        expect(notices).toMatch(/descripción.*"Us¿uga".*--descripcion/);
        expect(notices).toMatch(/forma de pago.*"Przelew ¿ 30 dni"/);
      }

      const typed = await regenerate('fe', '42', ...FOREIGN, '--descripcion', 'Usługa');

      expect(typed.data).toEqual({ ...original.data, formaPago: 'Przelew ¿ 30 dni' });
      expect(typed.json.avisos).toHaveLength(1);
    });
  });

  it('--descripcion con más de un ítem es un error: no se sabe cuál cambia', async () => {
    await emit('fe', FE);

    const result = await generate('fe', '42', '--descripcion', 'Otra', '--json');

    expect(result.error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(result.error?.error).toMatch(/2 ítems/);
    expect(savedPdfs()).toHaveLength(1);
  });

  it('si ARCA no contesta las tablas, sale con los códigos, avisa y la próxima las vuelve a pedir', async () => {
    const original = await emit('fe', FE);

    otherComputer();

    for (const table of wsfexTables()) {
      table.mockRejectedValueOnce(new Error('ARCA no contesta'));
    }

    const { data, json } = await regenerate('fe', '42');

    expect(data).toMatchObject({ destinoComprobante: '212', divisa: 'USD' });
    expect(noticesOf(json)).toMatch(/país de destino.*moneda.*unidad/);

    const again = await regenerate('fe', '42');

    expect(again.json.avisos).toEqual([]);
    expect(again.data).toEqual(original.data);
  });

  // Hasta la 2.8 no se guardaban los nombres de las tablas ni, de lo traído de ARCA, las observaciones y la fecha de pago.
  it('traído de ARCA por una versión anterior: se completa una vez y queda', async () => {
    const original = await emit('fe', [...FE, '--observaciones', 'Pedido 7', '--obs-comerciales', 'Sin devolución']);

    otherComputer();
    await openSqliteVoucherRecordStore({
      clock: { now: () => new Date() },
      cuit: PROFILE_CUIT,
      dataDirectory: computer,
      environment: 'produccion',
      version: '2.8.1',
    }).save({
      cae: original.data.cae,
      detalleCompleto: true,
      exportacion: { formaPago: original.data.formaPago, tipoExpo: 2 },
      fecha: '2026-11-10',
      fuente: 'arca',
      items: [],
      numero: 42,
      puntoVenta: 3,
      servicio: 'wsfex',
      tipo: 19,
      totalCentavos: 160_000,
    });

    expect((await regenerate('fe', '42')).data).toEqual(original.data);
    expect(await regenerate('fe', '42')).toMatchObject({
      data: { observaciones: 'Sin devolución · Pedido 7' },
      json: { origen: 'local' },
    });
  });

  describe('emitida con la 2.8.1, que no guardaba los nombres de las tablas', () => {
    const LODZ = [...FOREIGN, ...EXPORT_BASE, '--item', 'Usługa|1|100', '--forma-pago', 'Przelew – 30 dni'];
    const store = (version?: string) =>
      openSqliteVoucherRecordStore({
        clock: { now: () => new Date() },
        cuit: PROFILE_CUIT,
        dataDirectory: computer,
        environment: 'produccion',
        ...(version ? { version } : {}),
      } as Parameters<typeof openSqliteVoucherRecordStore>[0]);

    /** Emite y deja lo guardado como lo dejaba la 2.8.1. */
    async function emittedBefore(changes: Partial<VoucherRecord> = {}): Promise<DrawnPdf> {
      const original = await emit('fe', LODZ);
      const saved = await store('2.8.1').findByNumber({ numero: 42, puntoVenta: 3, tipo: 19 });

      if (!saved) {
        throw new Error('La emisión no quedó guardada.');
      }

      const { 'arcli.exportacion': names, ...extras } = saved.extras ?? {};

      expect(names, 'lo que la 2.8.1 no guardaba').toBeDefined();
      otherComputer();
      await store('2.8.1').save({ ...saved, extras, ...changes });

      return original;
    }

    it('consulta una vez, completa los nombres, conserva los textos y después sale de lo guardado', async () => {
      const original = await emittedBefore();
      const first = await regenerate('fe', '42');

      expect(first.json).toMatchObject({ avisos: [], origen: 'arca' });
      expect(first.data).toEqual(original.data);

      const before = arcaCalls();
      const second = await regenerate('fe', '42');

      expect(arcaCalls()).toBe(before);
      expect(second.json).toMatchObject({ avisos: [], origen: 'local' });
      expect(second.data).toEqual(original.data);
    });

    it('con el nombre ya reemplazado por el de ARCA, avisa', async () => {
      await emittedBefore({ receptorNombre: "¿ód¿ O'Neill" });

      for (const origen of ['arca', 'local']) {
        const { data, json } = await regenerate('fe', '42');

        expect(json).toMatchObject({ origen });
        expect(data.receptor.razonSocial).toBe("¿ód¿ O'Neill");
        expect(json.avisos).toHaveLength(1);
        expect(noticesOf(json)).toMatch(/nombre.*"¿ód¿ O'Neill".*--receptor-nombre/);
      }
    });

    it('si ARCA no contesta, sale con lo guardado, los códigos y el aviso; la próxima se completa', async () => {
      const original = await emittedBefore();

      sdk.wsfex.getCmp.mockRejectedValueOnce(new Error('connect ECONNREFUSED 200.1.116.1:443'));

      const { data, json } = await regenerate('fe', '42');

      expect(json).toMatchObject({ origen: 'local' });
      expect(data).toMatchObject({
        destinoComprobante: '212',
        divisa: 'USD',
        formaPago: 'Przelew - 30 dni',
        receptor: { razonSocial: "Łódź O'Neill" },
      });
      expect(json.avisos).toHaveLength(1);
      expect(noticesOf(json)).toMatch(/No se pudo leer de ARCA.*país de destino.*moneda/);
      expect((await regenerate('fe', '42')).data).toEqual(original.data);
    });

    it.each<[string, Partial<VoucherRecord>, readonly string[]]>([
      ['con --arca', {}, ['--arca']],
      ['sin el detalle completo', { detalleCompleto: false }, []],
    ])('si ARCA no contesta, %s es un error', async (_name, changes, flags) => {
      await emittedBefore(changes);
      sdk.wsfex.getCmp.mockRejectedValueOnce(new Error('connect ECONNREFUSED 200.1.116.1:443'));

      const pdfs = savedPdfs();
      const result = await generate('fe', '42', '--json', ...flags);

      expect(result.code).toBe(1);
      expect(result.stdout).toBe('');
      expect(savedPdfs()).toEqual(pdfs);
    });
  });

  it('un número que ARCA no tiene: VOUCHER_NOT_FOUND', async () => {
    const result = await generate('nce', '42', '--json');

    expect(result.error).toMatchObject({ codigo: 'VOUCHER_NOT_FOUND' });
    expect(savedPdfs()).toEqual([]);
  });
});

describe('la cuenta para cobrar (`pdfCuenta`)', () => {
  const ACCOUNTS = [
    { alias: 'mi.alias.galicia', cbu: '0070054220000001234569', nombre: 'galicia' },
    { cbu: '0110599520000012345678', nombre: 'nacion' },
  ];

  it('sale al emitir y al rehacer el PDF; eliminada la cuenta, el PDF sale sin ella y avisa', async () => {
    configure({ cuentas: ACCOUNTS, pdfCuenta: 'galicia' });

    expect((await emit('fa', FA)).data.cuentaPago).toEqual(ACCOUNTS[0]);

    const again = await regenerate('fa', '42', '--produccion');

    expect(again.data.cuentaPago).toEqual(ACCOUNTS[0]);
    expect(noticesOf(again.json)).not.toContain('cuenta');

    configure({ cuentas: ACCOUNTS.slice(1), pdfCuenta: 'galicia' });

    const without = await regenerate('fa', '42', '--produccion');

    expect(without.data).not.toHaveProperty('cuentaPago');
    expect(noticesOf(without.json)).toContain(
      'La cuenta galicia ya no está guardada: el PDF salió sin cuenta para pagar.',
    );
  });

  it('al emitir, el aviso va en `avisos`', async () => {
    configure({ cuentas: ACCOUNTS, pdfCuenta: 'predeterminada' });

    const json = jsonOf(await run(['fa', ...FA, '--emitir', '--exportar-pdf', '--json']));

    expect(noticesOf(json)).toContain('No hay una cuenta bancaria predeterminada: el PDF salió sin cuenta');
  });

  it('un recibo no la lleva ni avisa que falta', async () => {
    configure({ cuentas: ACCOUNTS, pdfCuenta: 'santander' });

    const json = jsonOf(await run(['ra', ...FA, '--emitir', '--exportar-pdf', '--json']));

    expect(noticesOf(json)).not.toContain('santander');
  });
});
