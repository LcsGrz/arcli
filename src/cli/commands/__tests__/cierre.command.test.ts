import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { mailDrafter } from '../../../services/email/mail-draft';
import type { CsvVoucher } from '../../../testing/issued-csv';
import { mockPdfRender } from '../../../testing/pdf-renderer';
import { askTextStep } from '../../interactive/prompts';

import { emitted, invoiceC, store } from './comprobantes.importar.fixture';
import {
  arca,
  invoice,
  location,
  type Run,
  run,
  seen,
  sent,
  usePendingCommands,
  writeConfig,
} from './pendientes.fixture';
import { arcaSays, DOWN, ENTER, save } from './resumen.fixture';

/**
 * `arcli cierre`, el comando entero contra el ARCA falso, el 18/11/2026: cierra octubre. Lo que se mira es la carpeta, lo
 * que se le preguntó a ARCA y lo que ve la persona. Que no se emita nada lo controla `usePendingCommands`.
 */

vi.mock('../../../services/email/mail-draft', () => ({ mailDrafter: { open: vi.fn() } }));

/** Lo que se aprieta en cada pregunta, y lo que se preguntó. */
const terminal = vi.hoisted(() => ({ asked: [] as string[], keys: [] as string[] }));

vi.mock('../../interactive/list-select', async (original) =>
  (await import('../../interactive/__tests__/keyed-list-select')).keyedListSelect(await original(), terminal),
);
vi.mock('../../interactive/prompts', async (original) => ({ ...(await original<object>()), askTextStep: vi.fn() }));

usePendingCommands();

let out = '';
let drawn = 0;

const ISSUER = { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' };
const pdfFolder = () => join(location().dataDirectory, 'pdf');
const folder = (month = '202610') => join(out, `cierre-20111111112-${month}`);
const LIST = 'comprobantes-2026-10-01-a-2026-10-31.csv';
const VAT_BOOK = 'libro-iva-20111111112-202610';
const files = (path = folder()) =>
  existsSync(path)
    ? readdirSync(path, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) =>
          join(entry.parentPath, entry.name)
            .slice(path.length + 1)
            .replaceAll('\\', '/'),
        )
        .toSorted()
    : [];

const unconfirmed = (...args: readonly string[]) => run('cierre', '--produccion', '--carpeta', out, ...args);
/** Con lo hecho por fuera ya confirmado, que es lo que hace falta para dar el mes por completo. */
const cierre = (...args: readonly string[]) => unconfirmed('--todo-importado', ...args);

interface ClosingJson {
  readonly avisos: readonly string[];
  readonly completo: boolean;
  readonly faltantes: ReadonlyArray<{ readonly comando: string; readonly mensaje: string; readonly paso: string }>;
  readonly pasos: Readonly<Record<'libroIva' | 'lista' | 'numeracion' | 'pdf' | 'pendientes', Record<string, unknown>>>;
}

function jsonOf({ code, stderr, stdout }: Run): ClosingJson {
  expect(code, stderr).toBe(0);

  return JSON.parse(stdout) as ClosingJson;
}

const closingJson = async (...args: readonly string[]) => jsonOf(await cierre('--json', ...args));

const missing = ({ faltantes }: ClosingJson) => faltantes.map(({ comando, paso }) => [paso, comando]);

/** Guardada entera, con lo que necesita el PDF. */
const complete = (voucher: CsvVoucher, changes: Parameters<typeof emitted>[1] = {}) =>
  emitted(voucher, { caeVencimiento: '2026-11-15', ...changes });

/** Una B de $ 1.210 con su IVA. */
const invoiceB = (numero: number, changes: Partial<CsvVoucher> = {}) =>
  complete(invoiceC(numero, { iva: 21_000, neto: 100_000, tipo: 6, total: 121_000, ...changes }), {
    alicuotasIva: [{ alicuotaId: 5, baseCentavos: 100_000, importeCentavos: 21_000 }],
  });

/** Octubre de un monotributista: la 1 y la 2, y la 3 de noviembre. */
const seedOctober = () =>
  save(
    complete(invoiceC(1)),
    complete(invoiceC(2, { fecha: '2026-10-20' })),
    complete(invoiceC(3, { fecha: '2026-11-02' })),
  );

function inTerminal(): void {
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
}

beforeEach(() => {
  out = realpathSync(mkdtempSync(join(tmpdir(), 'arcli-cierre-')));
  drawn = 0;
  terminal.asked = [];
  terminal.keys = [];
  writeConfig({ emisor: { ...ISSUER, condicionIva: 'responsable-monotributo' }, pdfCarpeta: pdfFolder() });
  mockPdfRender(async () => Buffer.from(`pdf ${(drawn += 1)}`));
  vi.mocked(mailDrafter.open).mockReset().mockResolvedValue({ attached: true });
  arcaSays({ 11: 3 });
});

afterEach(() => rmSync(out, { force: true, recursive: true }));

describe('el mes completo', () => {
  it('un monotributista: la lista y los PDF, sin Libro IVA', async () => {
    await seedOctober();

    const json = await closingJson();

    expect(json).toMatchObject({
      carpeta: folder(),
      completo: true,
      entorno: 'produccion',
      faltantes: [],
      pasos: {
        libroIva: { archivos: [], estado: 'no-corresponde' },
        lista: {
          archivo: join(folder(), LIST),
          cantidad: 2,
          estado: 'escrito',
          totales: [{ moneda: 'PES', total: 2000 }],
        },
        numeracion: { estado: 'completa', faltantes: [] },
        pdf: { fallidos: [], yaEstaban: [] },
        pendientes: { cantidad: 0, error: null, programados: 0 },
      },
      periodo: '2026-10',
    });
    expect(files()).toEqual([LIST, 'pdf/factura-c_0003-00000001.pdf', 'pdf/factura-c_0003-00000002.pdf']);
    expect(readFileSync(join(folder(), LIST), 'utf8').trim().split('\r\n')).toHaveLength(3);
  });

  it('un responsable inscripto: también el Libro IVA, sin pedir antes `arcli ultimos`', async () => {
    writeConfig({ emisor: { ...ISSUER, condicionIva: 'responsable-inscripto' } });
    await save(invoiceB(1), invoiceB(2, { fecha: '2026-10-20' }));
    arcaSays({ 6: 2 });

    const json = await closingJson();

    expect(json.faltantes).toEqual([]);
    expect(json.pasos.libroIva).toMatchObject({ carpeta: join(folder(), VAT_BOOK), estado: 'escrito' });
    expect(files()).toEqual([
      LIST,
      `${VAT_BOOK}/LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt`,
      `${VAT_BOOK}/LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt`,
      'pdf/factura-b_0003-00000001.pdf',
      'pdf/factura-b_0003-00000002.pdf',
    ]);
  });

  it('el texto dice qué quedó', async () => {
    await seedOctober();

    const text = seen(await cierre());

    expect(text).toMatch(
      /Mes octubre de 2026.*CUIT 20-11111111-2.*Carpeta .*Lista 2 comprobantes.*Listo.*PDF 2 listos.*Libro IVA No te corresponde.*\$ 2\.000 .*Está todo/,
    );
    expect(text).not.toContain('FALTA PARA CERRAR');
  });

  it('usa el PDF que ya se había hecho, sin dibujarlo de nuevo', async () => {
    await seedOctober();
    mkdirSync(join(pdfFolder(), '20111111112'), { recursive: true });
    writeFileSync(join(pdfFolder(), '20111111112', 'factura-c_0003-00000001.pdf'), 'el que se mandó');

    await closingJson();

    expect(readFileSync(join(folder(), 'pdf/factura-c_0003-00000001.pdf'), 'utf8')).toBe('el que se mandó');
    expect(drawn).toBe(1);
  });
});

describe('con faltantes', () => {
  it('arma lo que puede y lo dice arriba de todo, con su comando', async () => {
    writeConfig({ emisor: { ...ISSUER, condicionIva: 'responsable-inscripto' } });
    // Faltan la 2 y las que siguen a la 3, y ARCA dice que hay una A.
    await save(invoiceB(1), invoiceB(3, { fecha: '2026-10-20' }));
    arcaSays({ 1: 1, 6: 4 });
    await sent(invoice(41, { CbteFch: '20261010' }), { environment: 'produccion' });

    const json = await closingJson();

    expect(json.completo).toBe(false);
    expect(missing(json)).toEqual([
      ['numeracion', expect.stringMatching(/^arcli .* fa .*--pv 3/)],
      ['numeracion', expect.stringMatching(/^arcli .* fb .*--pv 3/)],
      ['numeracion', expect.stringMatching(/^arcli .* fb .*--pv 3/)],
      ['pendientes', 'arcli pendientes --produccion'],
      ['libroIva', 'arcli libro-iva --periodo 10/2026 --produccion'],
    ]);
    expect(json.pasos.libroIva).toMatchObject({ archivos: [], estado: 'incompleto' });
    expect(files()).toEqual([LIST, 'pdf/factura-b_0003-00000001.pdf', 'pdf/factura-b_0003-00000003.pdf']);

    const text = seen(await cierre('--reemplazar'));

    expect(text.indexOf('FALTA PARA CERRAR OCTUBRE DE 2026')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('FALTA PARA CERRAR OCTUBRE DE 2026')).toBeLessThan(text.indexOf('CIERRE DE MES'));
    expect(text).toContain('Falta algo');
    expect(text).toContain('Hay 1 comprobante pendiente');
  });

  it('un programado de ese mes que no salió falta; el de otro mes, no', async () => {
    await seedOctober();
    arcaSays({ 11: 2 });

    const schedule = (date: string) =>
      run('fc', '-m', '1000', '--cs', '--cfinal', '--programar', date, '--emitir', '--produccion');

    vi.setSystemTime(new Date('2026-10-20T15:00:00.000Z'));
    expect((await schedule('25/10/2026')).code).toBe(0);
    expect((await schedule('05/11/2026')).code).toBe(0);
    vi.setSystemTime(new Date('2026-11-18T15:00:00.000Z'));

    const json = await closingJson();

    expect(json.pasos.pendientes).toEqual({ cantidad: 0, error: null, programados: 1 });
    expect(missing(json)).toEqual([['pendientes', 'arcli programadas --produccion']]);
    expect(seen(await cierre())).toContain('Hay 1 comprobante programado para este mes que no salió');
  });

  it('un tipo que nunca se guardó también falta: ARCA dice que hay', async () => {
    await seedOctober();
    arcaSays({ 11: 3, 13: 2 });

    expect(missing(await closingJson())).toEqual([['numeracion', expect.stringContaining('arcli ultimos ncc --pv 3')]]);
  });

  it('sin el certificado mira lo guardado, hace lo demás y no da el mes por completo', async () => {
    await seedOctober();
    writeConfig({ cert: {}, key: {} });

    const json = await closingJson();

    expect(json.completo).toBe(false);
    expect(json.pasos.numeracion).toEqual({ estado: 'sin-comprobar', faltantes: [] });
    expect(missing(json)).toEqual([['numeracion', 'arcli config revisar']]);
    expect(files()).toHaveLength(3);
  });

  it('sin los datos del emisor: un solo faltante para todos los PDF', async () => {
    await seedOctober();
    writeConfig({ emisor: { condicionIva: 'responsable-monotributo' } });

    const json = await closingJson();

    expect(json.faltantes).toEqual([
      {
        comando: expect.stringContaining('arcli config establecer emisor.'),
        mensaje: expect.stringMatching(/^Faltan 2 PDF.*Faltan datos del emisor.*Configuralos una vez con/s),
        paso: 'pdf',
      },
    ]);
    expect(json.pasos.pdf.fallidos).toHaveLength(2);
    expect(files()).toEqual([LIST]);
  });

  it.each<[string, string | typeof BACK, number]>([
    ['contestado, salen todos', 'Calle 123', 2],
    ['con Esc, sigue sin los PDF', BACK, 0],
  ])('en una terminal pide una sola vez el dato que falta del emisor: %s', async (_name, answer, pdfs) => {
    inTerminal();
    vi.mocked(askTextStep).mockReset().mockResolvedValue(answer);
    await seedOctober();
    writeConfig({ emisor: { ...ISSUER, condicionIva: 'responsable-monotributo', domicilio: undefined } });

    const result = await cierre();

    expect(result.code, result.stderr).toBe(0);
    expect(askTextStep).toHaveBeenCalledTimes(1);
    expect(files(join(folder(), 'pdf'))).toHaveLength(pdfs);
    expect(files()).toContain(LIST);
  });

  it('sin conexión: `sin-comprobar`, sin afirmar que falta un número, y hace lo demás', async () => {
    await seedOctober();
    arca().respond(() => ({ corta: () => undefined }));

    const json = await closingJson();

    expect(json.pasos.numeracion.estado).toBe('sin-comprobar');
    expect(json.completo).toBe(false);
    expect(json.faltantes.map(({ mensaje }) => mensaje).join()).not.toContain('No está en ARCLI');
    expect(files()).toHaveLength(3);
  });

  it.each<[string, () => string, string]>([
    ['la lista', () => join(folder(), LIST), 'lista'],
    ['el Libro IVA', () => join(folder(), VAT_BOOK, 'LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt'), 'libroIva'],
  ])('no se puede guardar %s: queda dicho y sigue con lo demás', async (_name, blocked, paso) => {
    writeConfig({ emisor: { ...ISSUER, condicionIva: 'responsable-inscripto' } });
    await save(invoiceB(1));
    arcaSays({ 6: 1 });
    // Una carpeta con ese nombre: falla en todos los sistemas, como un archivo abierto en Excel en Windows.
    mkdirSync(blocked(), { recursive: true });

    const json = await closingJson();

    expect(json.faltantes).toEqual([
      {
        comando: expect.stringContaining('arcli cierre'),
        mensaje: expect.stringContaining('No se pudo guardar'),
        paso,
      },
    ]);
    expect(json.pasos[paso as 'libroIva' | 'lista'].estado).toBe('no-escrito');
    expect(files(join(folder(), 'pdf'))).toHaveLength(1);
    expect(json.pasos[paso === 'lista' ? 'libroIva' : 'lista'].estado).toBe('escrito');
  });

  it('con decenas de números, los de los otros pasos siguen a la vista', async () => {
    writeConfig({ emisor: { condicionIva: 'responsable-inscripto' } });
    await save(...Array.from({ length: 13 }, (_, index) => invoiceB(index * 2 + 1)));
    arcaSays({ 6: 25 });
    await sent(invoice(41, { CbteFch: '20261010' }), { environment: 'produccion' });

    const result = await cierre();
    const text = seen(result);

    expect(text).toContain('Y 8 más de la numeración');
    expect(text).toContain('Faltan 13 PDF');
    expect(text).toContain('arcli config establecer emisor.razonSocial');
    expect(text).toContain('El Libro IVA no se armó');
    expect(text).toContain('Hay 1 comprobante pendiente');
    expect((await closingJson()).faltantes.filter(({ paso }) => paso === 'numeracion')).toHaveLength(12);
  });

  it('antes de que venza el plazo para fechar en el mes: el libro espera, y dice hasta cuándo', async () => {
    vi.setSystemTime(new Date('2026-11-05T15:00:00.000Z'));
    writeConfig({ emisor: { ...ISSUER, condicionIva: 'responsable-inscripto' } });
    await save(invoiceB(1));
    arcaSays({ 6: 1 });

    const json = await closingJson();

    expect(json.faltantes).toEqual([
      {
        comando: expect.stringContaining('arcli cierre'),
        mensaje: expect.stringContaining('hasta el 10/11/2026'),
        paso: 'libroIva',
      },
    ]);
    expect(json.avisos.join()).toContain('Hasta el 10/11/2026 todavía se puede emitir');
  });

  it('un mes sin nada: no crea la carpeta', async () => {
    arcaSays({});

    const json = await closingJson('--periodo', '09/2026');

    expect(json.pasos.lista).toMatchObject({ archivo: null, cantidad: 0, estado: 'sin-comprobantes' });
    expect(existsSync(folder('202609'))).toBe(false);
  });
});

describe('lo que no se emitió con ARCLI', () => {
  /** La 3, hecha en la web en otro punto de venta e importada. */
  const seedFromWeb = (...numbers: readonly number[]) =>
    save(
      ...numbers.map((numero) =>
        complete(invoiceC(numero, { fecha: '2026-10-20', puntoVenta: 5 }), {
          detalleCompleto: false,
          fuente: 'importado',
        }),
      ),
    );

  it('sin confirmarlo no está todo: el comando que lo afirma', async () => {
    await seedOctober();

    const json = jsonOf(await unconfirmed('--json'));

    expect(json.completo).toBe(false);
    expect(json.pasos.numeracion.estado).toBe('sin-comprobar');
    expect(json.faltantes).toEqual([
      {
        comando: expect.stringMatching(/^arcli cierre --periodo 10\/2026 .*--todo-importado --produccion$/),
        mensaje: expect.stringMatching(/^No está confirmado/),
        paso: 'numeracion',
      },
    ]);
  });

  it.each<[string, readonly string[], string]>([
    ['todos salieron de acá', [`${DOWN}${ENTER}`], 'Está todo'],
    ['faltan importar', [ENTER, ENTER], 'arcli comprobantes importar emitidos.csv --produccion'],
  ])('en una terminal lo pregunta, por ese mes: %s', async (_name, keys, expected) => {
    inTerminal();
    terminal.keys = [...keys];
    await seedOctober();

    const text = seen(await unconfirmed());

    expect(terminal.asked[0]).toContain('del 01/10/2026 al 31/10/2026');
    expect(terminal.asked).toHaveLength(keys.length);
    expect(text).toContain(expected);
  });

  it.each<[string, Readonly<Record<number, number>>]>([
    ['ARCA dice que no existe', {}],
    ['ARCA rechaza su punto de venta', { 5: 11002 }],
  ])('un importado que ARCA no da por web service es un solo aviso y no frena: %s', async (_name, rejected) => {
    await seedOctober();
    await seedFromWeb(1, 2);
    arcaSays({ 11: 3 }, undefined, rejected);

    // El punto de venta 5 no es de web service: ARCA contesta 0 o lo rechaza.
    const json = await closingJson();

    expect(json.pasos.pdf.fallidos).toEqual([]);
    expect(json.pasos.pdf.enLaWeb).toEqual([
      { numero: 1, puntoVenta: 5, tipoArca: 11 },
      { numero: 2, puntoVenta: 5, tipoArca: 11 },
    ]);
    expect(json.avisos.filter((notice) => notice.includes('web de ARCA'))).toEqual([
      expect.stringContaining('factura C 1 del pv 5 y factura C 2 del pv 5'),
    ]);
    expect(json.faltantes.filter(({ paso }) => paso === 'pdf')).toEqual([]);
  });
});

describe('los PDF', () => {
  it('lo que les falta sale una sola vez, con cómo rehacerlo', async () => {
    await save(
      complete(invoiceC(1, { receptorNumero: '20222222223', receptorTipo: 80 })),
      complete(invoiceC(2, { fecha: '2026-10-20', receptorNumero: '20222222223', receptorTipo: 80 })),
      complete(invoiceC(3, { fecha: '2026-11-02' })),
    );

    const { avisos, completo } = await closingJson();

    expect(completo).toBe(true);
    expect(
      avisos.filter((notice) => notice.startsWith('PDF de factura C 1 del pv 3 y factura C 2 del pv 3:\n')),
    ).toHaveLength(1);
    expect(avisos.filter((notice) => notice.includes('arcli pdf generar fc 1 --pv 3 --produccion'))).toHaveLength(1);
  });

  it('con `--reemplazar` lleva el último que se hizo, no el primero', async () => {
    await seedOctober();
    await closingJson();

    const target = join(folder(), 'pdf/factura-c_0003-00000001.pdf');
    const before = readFileSync(target, 'utf8');

    expect((await run('pdf', 'generar', 'fc', '1', '--pv', '3', '--produccion', '--json')).code).toBe(0);
    await closingJson();
    expect(readFileSync(target, 'utf8')).toBe(before);

    await closingJson('--reemplazar');
    expect(readFileSync(target, 'utf8')).toBe(`pdf ${drawn}`);
    expect(files(join(folder(), 'pdf'))).toHaveLength(2);
  });
});

describe('repetirlo', () => {
  it('igual: no escribe nada', async () => {
    await seedOctober();
    await closingJson();

    const before = drawn;
    const json = await closingJson();

    expect(json.completo).toBe(true);
    expect(json.pasos.lista.estado).toBe('ya-estaba');
    expect(json.pasos.pdf).toMatchObject({ nuevos: [], yaEstaban: [expect.any(String), expect.any(String)] });
    expect(drawn).toBe(before);
  });

  it('cortado en el medio: completa lo que falta', async () => {
    writeConfig({ emisor: { ...ISSUER, condicionIva: 'responsable-inscripto' } });
    await save(invoiceB(1), invoiceB(2, { fecha: '2026-10-20' }));
    arcaSays({ 6: 2 });
    await closingJson();

    const whole = files();

    rmSync(join(folder(), LIST));
    rmSync(join(folder(), 'pdf/factura-b_0003-00000002.pdf'));
    rmSync(join(folder(), VAT_BOOK, 'LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt'));

    expect((await closingJson()).completo).toBe(true);
    expect(files()).toEqual(whole);
  });

  it('una lista distinta no se pisa sin `--reemplazar`, y lo dice', async () => {
    await seedOctober();
    await closingJson();
    writeFileSync(join(folder(), LIST), 'corregida a mano');

    const json = await closingJson();

    expect(json.faltantes).toEqual([
      {
        comando: expect.stringContaining('--reemplazar'),
        mensaje: expect.stringContaining('no se tocó'),
        paso: 'lista',
      },
    ]);
    expect(readFileSync(join(folder(), LIST), 'utf8')).toBe('corregida a mano');

    expect((await closingJson('--reemplazar')).completo).toBe(true);
    expect(readFileSync(join(folder(), LIST), 'utf8')).toContain('Punto de venta');
  });
});

describe('--email', () => {
  const draft = () => vi.mocked(mailDrafter.open).mock.calls[0]?.[0];

  it('abre un borrador con todos los archivos', async () => {
    inTerminal();
    await seedOctober();

    const result = await cierre('--email', 'contador@ejemplo.com');

    expect(result.code, result.stderr).toBe(0);
    expect(draft()).toMatchObject({
      attachmentPaths: files().map((file) => join(folder(), file)),
      subject: 'Comprobantes de octubre de 2026 de Empresa de Prueba SA',
      to: ['contador@ejemplo.com'],
    });
    expect(draft()?.text).not.toContain('puede faltar');
    expect(seen(result)).toContain('Falta enviarlo');
  });

  it('la razón social que se acaba de escribir llega al email', async () => {
    inTerminal();
    vi.mocked(askTextStep).mockReset().mockResolvedValue('Ana Prueba');
    await seedOctober();
    writeConfig({ emisor: { ...ISSUER, condicionIva: 'responsable-monotributo', razonSocial: undefined } });

    await cierre('--email', 'contador@ejemplo.com');

    expect(draft()?.subject).toBe('Comprobantes de octubre de 2026 de Ana Prueba');
  });

  it('si falta algo, el texto lo dice; y una lista vieja no va', async () => {
    inTerminal();
    await seedOctober();
    mkdirSync(folder());
    writeFileSync(join(folder(), LIST), 'vieja');

    await cierre('--email', 'contador@ejemplo.com');

    expect(draft()?.attachmentPaths).not.toContain(join(folder(), LIST));
    expect(draft()?.attachmentPaths).toHaveLength(2);
    expect(draft()?.text).toContain('Todavía puede faltar algo');
  });

  it('demasiado pesados: el borrador va sin adjuntos, y lo dice', async () => {
    inTerminal();
    await seedOctober();
    mockPdfRender(async () => Buffer.alloc(8 * 1024 * 1024));
    vi.mocked(mailDrafter.open).mockResolvedValue({ attached: false });

    const result = await cierre('--email', 'contador@ejemplo.com');

    expect(draft()?.attachmentPaths).toEqual([]);
    expect(seen(result)).toContain('pesan 16 MB, demasiado para un email');
  });

  it.each<[string, readonly string[]]>([
    ['sin terminal', []],
    ['con --json', ['--json']],
  ])('%s: es un error antes de hacer nada', async (_name, args) => {
    const result = await cierre('--email', 'contador@ejemplo.com', ...args);

    expect(result.code).toBe(1);
    expect(files()).toEqual([]);
    expect(arca().requests).toEqual([]);
    expect(mailDrafter.open).not.toHaveBeenCalled();
  });
});

it('`mes-pasado` y una ruta con `~` entre comillas valen, como en `libro-iva`', async () => {
  const { code, stderr, stdout } = await run(
    ...['cierre', '--produccion', '--periodo', 'mes-pasado', '--carpeta', "'~/cierres'", '--json'],
  );

  expect(code, stderr).toBe(0);
  expect(JSON.parse(stdout)).toMatchObject({
    carpeta: join(homedir(), 'cierres/cierre-20111111112-202610'),
    periodo: '2026-10',
  });
});

it.each<[string, string]>([
  ['el mes en curso', '11/2026'],
  ['el mes en curso, con su nombre', 'mes-actual'],
  ['mal escrito', '13/2026'],
])('--periodo, %s: es un error antes de hacer nada', async (_name, periodo) => {
  const result: Run = await cierre('--periodo', periodo);

  expect(result.code).toBe(1);
  expect(arca().requests).toEqual([]);
});

it('anota el último número que dijo ARCA, como `arcli ultimos`', async () => {
  await seedOctober();
  await closingJson();

  const { lastNumbers } = await store().readPeriod('2026-10-01', '2026-10-31');

  expect(lastNumbers).toMatchObject([{ numero: 3, puntoVenta: 3, tipo: 11 }]);
});

it('con varios CUIT cierra el mes del elegido, sin mezclar lo del otro', async () => {
  await seedOctober();
  await run('emisores', 'agregar', '30709965812', '--alias', 'estudio');

  const data = location().dataDirectory;
  const saved = JSON.parse(readFileSync(join(data, 'datos/20111111112/config.json'), 'utf8')) as object;

  // El mismo certificado ficticio: ARCA es falso y acá importa con qué CUIT se pide.
  writeFileSync(join(data, 'datos/30709965812/config.json'), JSON.stringify({ ...saved, cuit: '30709965812' }));

  const other = await closingJson('--emisor', 'estudio');

  expect(other).toMatchObject({
    carpeta: join(out, 'cierre-30709965812-202610'),
    cuit: 30_709_965_812,
    emisor: { alias: 'estudio', cuit: '30709965812', razonSocial: ISSUER.razonSocial },
    pasos: { lista: { cantidad: 0 } },
  });
  // ARCA le informa tres C, y las de Ana no cuentan.
  expect(missing(other)).toEqual([
    ['numeracion', expect.stringContaining('arcli ultimos --emisor 30709965812 fc --pv 3')],
  ]);
  expect(existsSync(folder())).toBe(false);
  expect(seen(await cierre('--emisor', 'estudio'))).toContain('Emisor estudio (30-70996581-2)');

  const active = await closingJson();

  expect(active).toMatchObject({ completo: true, cuit: 20_111_111_112, pasos: { lista: { cantidad: 2 } } });
});

it('con un solo CUIT no cambia nada: el `CUIT` en pantalla y sin `emisor` en el `--json`', async () => {
  await seedOctober();

  expect(await closingJson()).not.toHaveProperty('emisor');

  const text = seen(await cierre());

  expect(text).toContain('CUIT 20-11111111-2');
  expect(text).not.toContain('Emisor');
});
