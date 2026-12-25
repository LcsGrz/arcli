import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import type { VatBookJson } from '../../../modules/vat-book/vat-book.presenter';
import { runCli } from '../../__tests__/config-keys.fixture';

import {
  ALICUOTAS_FILE,
  arcaCalls,
  bookFolder,
  bookFolderName,
  CBTE_FILE,
  CUIT,
  existsBase,
  EXPECTED_ALICUOTAS,
  EXPECTED_CBTE,
  facturasA,
  hashOf,
  json,
  jsonError,
  libroIva,
  linesOf,
  neighbors,
  NOVEMBER_SERIES,
  outFolder,
  run,
  seed,
  seedCompleteNovember,
  seen,
  useVatBookCommand,
  voucher,
  vouchersFile,
  writtenEntries,
  writtenFile,
} from './libro-iva.fixture';

/**
 * Tests de `arcli libro-iva` (Libro IVA Digital de ventas): lo que ve quien lo corre cuando el mes está
 * entero, el período, la carpeta, monotributo, testing y el `--json` de cada caso. Lo que pasa cuando falta algo está
 * en libro-iva.incompleto.test.ts. Los archivos escritos se comparan con los esperados (escritos a
 * mano desde el diseño de registro de ARCA).
 */

vi.mock('../../../services/arca/arca-client.factory', async () => {
  const { arcaCalls: calls } = await import('./libro-iva.fixture');

  return {
    ArcaClientFactory: class {
      public create(): never {
        calls.count += 1;

        throw new Error('El Libro IVA no va a ARCA.');
      }
    },
  };
});

useVatBookCommand();

const sorted = (lines: readonly string[]) => [...lines].sort();

/** El tipo, punto de venta y número (posiciones 9 a 36) de una línea de comprobante. */
const cbteKey = (line: string) => line.slice(8, 36);

describe('arcli libro-iva: el mes entero', () => {
  it('escribe los dos TXT en libro-iva-<CUIT>-<AAAAMM>/, con las mismas líneas que los archivos esperados', async () => {
    await seedCompleteNovember();

    const result = await libroIva('--periodo', '11/2026');

    expect(result.code, seen(result)).toBe(0);
    expect(writtenEntries()).toEqual([bookFolderName()]);
    expect(readdirSync(bookFolder()).sort()).toEqual([ALICUOTAS_FILE, CBTE_FILE]);

    const cbte = writtenFile(CBTE_FILE);
    const alicuotas = writtenFile(ALICUOTAS_FILE);

    // Latin-1 y CRLF también al final, como los esperados; el orden de los comprobantes no lo pide la fuente.
    expect(sorted(linesOf(cbte))).toEqual(sorted(linesOf(EXPECTED_CBTE)));
    expect(sorted(linesOf(alicuotas))).toEqual(sorted(linesOf(EXPECTED_ALICUOTAS)));
    expect(cbte.length).toBe(EXPECTED_CBTE.length);
    expect(alicuotas.length).toBe(EXPECTED_ALICUOTAS.length);
    expect(cbte.subarray(-2).toString('latin1')).toBe('\r\n');
    expect(alicuotas.subarray(-2).toString('latin1')).toBe('\r\n');
  });

  it('las alícuotas siguen el orden de los comprobantes (Especificaciones: el orden de ALICUOTAS es el de CBTE)', async () => {
    await seedCompleteNovember();

    expect((await libroIva('--periodo', '11/2026')).code).toBe(0);

    const order = linesOf(writtenFile(CBTE_FILE)).map(cbteKey);
    // Tipo (3), punto de venta (5) y número (20): las primeras 28 posiciones de la línea de alícuotas.
    const positions = linesOf(writtenFile(ALICUOTAS_FILE)).map((line) => order.indexOf(line.slice(0, 28)));

    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((left, right) => left - right));
  });

  it('los A sujetos a retención van con su código, con las mismas alícuotas que los comunes', async () => {
    const series = [51, 52, 53, 54].map((tipo) => ({ desde: 5, hasta: 5, puntoVenta: 3, tipo }));

    await seed(
      series.flatMap((serie) => [voucher({ fecha: '2026-11-10', numero: 5, tipo: serie.tipo }), ...neighbors(serie)]),
    );

    const result = await libroIva('--periodo', '11/2026', '--json');

    expect(result.code, seen(result)).toBe(0);
    expect(linesOf(writtenFile(CBTE_FILE)).map((line) => line.slice(8, 11))).toEqual(['051', '052', '053', '054']);
    expect(linesOf(writtenFile(ALICUOTAS_FILE)).map((line) => [line.slice(0, 3), line.slice(43, 47)])).toEqual([
      ['051', '0005'],
      ['052', '0005'],
      ['053', '0005'],
      ['054', '0005'],
    ]);
  });

  it('la B va con sus alícuotas reales, una línea por alícuota con el IVA contenido', async () => {
    await seedCompleteNovember();

    expect((await libroIva('--periodo', '11/2026')).code).toBe(0);

    const bLines = linesOf(writtenFile(ALICUOTAS_FILE)).filter((line) => /^00[69]/.test(line));

    // fb 201, 202 y 203 y rb 9: una alícuota del 21 % cada una, con su impuesto.
    expect(bLines).toHaveLength(4);
    expect(bLines.every((line) => line.slice(43, 47) === '0005')).toBe(true);
    expect(bLines.some((line) => line.slice(47) === '000000000210000')).toBe(true);
  });

  it('en texto: cuántos comprobantes, dónde quedaron, qué se revisó y que se importa en "Moneda Original del Comprobante"', async () => {
    await seedCompleteNovember();

    const result = await libroIva('--periodo', '11/2026');
    const text = seen(result);

    expect(result.code, text).toBe(0);
    expect(text).toContain('Moneda Original del Comprobante');
    expect(text).toContain(bookFolderName());
    expect(text).toMatch(/\b11 comprobantes\b/);
    // dice qué tipos y puntos de venta revisó y que lo emitido con otros hay que traerlo antes.
    expect(text).toMatch(/(punto de venta|pv) 4\b/);
    expect(text).toMatch(/otro tipo o punto de venta/i);
    expect(text).toContain('arcli comprobantes importar');
  });

  it('--json: periodo, carpeta, archivos, comprobantes, lo revisado y el aviso de los tipos y puntos de venta no vistos', async () => {
    await seedCompleteNovember();

    const result = await libroIva('--periodo', '11/2026', '--json');
    const book = json<VatBookJson>(result);

    expect(book).toMatchObject({
      comprobantes: { cantidad: 11 },
      entorno: 'produccion',
      monedaDeLosImportes: 'original',
      periodo: '2026-11',
    });
    expect(String(book.cuit)).toBe(CUIT);
    expect(book.carpeta).toMatch(/libro-iva-20111111112-202611$/);
    expect(book.archivos).toEqual([
      expect.objectContaining({ bytes: 11 * 268, nombre: CBTE_FILE, registros: 11 }),
      expect.objectContaining({ bytes: 12 * 64, nombre: ALICUOTAS_FILE, registros: 12 }),
    ]);
    expect(book.archivos.map(({ ruta }) => ruta)).toEqual([
      expect.stringMatching(/LIBRO_IVA_DIGITAL_VENTAS_CBTE\.txt$/),
      expect.stringMatching(/LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS\.txt$/),
    ]);
    expect(book.revisado).toHaveLength(NOVEMBER_SERIES.length);
    expect(book.revisado).toEqual(
      expect.arrayContaining(NOVEMBER_SERIES.map(({ puntoVenta, tipo }) => ({ puntoVenta, tipo }))),
    );
    expect(book.comprobantes.porTipo).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ cantidad: 4, desde: 101, hasta: 104, puntoVenta: 3, tipo: 1 }),
        expect.objectContaining({ cantidad: 1, desde: 31, hasta: 31, puntoVenta: 4, tipo: 19 }),
      ]),
    );
    expect(
      book.avisos.some(
        (aviso) => /otro tipo o punto de venta/i.test(aviso) && aviso.includes('arcli comprobantes importar'),
      ),
    ).toBe(true);
  });

  it('--json: los totales cierran como el archivo (la E suma al neto, como su alícuota del 0 %)', async () => {
    await seedCompleteNovember();

    const { totales } = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));
    const centavos = (pesos: number) => Math.round(pesos * 100);

    expect(
      centavos(totales.neto) + centavos(totales.iva) + centavos(totales.exento) + centavos(totales.noGravado),
    ).toBe(centavos(totales.total));
  });

  it.each([
    ['', 1, 3],
    [' (las sujetas a retención)', 51, 53],
  ])('--json: los totales en pesos, con las notas de crédito restando%s', async (_kind, invoice, note) => {
    await seed([
      // fa 1: $ 10.000 + 21 % = $ 12.100; nca 1: $ 1.000 + 21 % = $ 1.210; fa 2 exenta de $ 500.
      voucher({ fecha: '2026-11-02', numero: 1, tipo: invoice }),
      voucher({
        alicuotasIva: [],
        exentoCentavos: 50_000,
        fecha: '2026-11-03',
        ivaCentavos: 0,
        netoCentavos: 0,
        numero: 2,
        tipo: invoice,
        totalCentavos: 50_000,
      }),
      voucher({
        alicuotasIva: [{ alicuotaId: 5, baseCentavos: 100_000, importeCentavos: 21_000 }],
        fecha: '2026-11-04',
        ivaCentavos: 21_000,
        netoCentavos: 100_000,
        numero: 1,
        tipo: note,
        totalCentavos: 121_000,
      }),
      ...neighbors({ desde: 1, hasta: 2, puntoVenta: 3, tipo: invoice }),
      ...neighbors({ desde: 1, hasta: 1, puntoVenta: 3, tipo: note }),
    ]);

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.totales).toEqual({ exento: 500, iva: 1890, neto: 9000, noGravado: 0, total: 11_390 });
  });

  it.skipIf(process.platform === 'win32')(
    'los archivos quedan solo para el dueño (0600), como la base: tienen datos de clientes',
    async () => {
      await seedCompleteNovember();

      expect((await libroIva('--periodo', '11/2026')).code).toBe(0);

      for (const name of [CBTE_FILE, ALICUOTAS_FILE]) {
        expect(statSync(join(bookFolder(), name)).mode & 0o777).toBe(0o600);
      }
    },
  );

  it('no va a ARCA ni necesita certificado: la config no tiene ninguno', async () => {
    await seedCompleteNovember();

    const result = await libroIva('--periodo', '11/2026', '--json');

    expect(result.code, seen(result)).toBe(0);
    expect(writtenEntries()).toEqual([bookFolderName()]);
    expect(arcaCalls.count).toBe(0);
  });
});

describe('arcli libro-iva: el período', () => {
  it('sin --periodo es el mes anterior (con el reloj en el 15/12/2026, noviembre)', async () => {
    await seedCompleteNovember();

    const book = json<VatBookJson>(await libroIva('--json'));

    expect(book.periodo).toBe('2026-11');
    expect(writtenEntries()).toEqual([bookFolderName('202611')]);
  });

  it('el mes anterior se cuenta en la Argentina: a las 02:00 UTC del 1/12 todavía es 30/11, y el anterior es octubre', async () => {
    vi.setSystemTime(new Date('2026-12-01T02:00:00Z'));

    const book = json<VatBookJson>(await libroIva('--json'));

    expect(book.periodo).toBe('2026-10');
  });

  it.each(['11/2026', '2026-11', '202611'])('--periodo %s es noviembre de 2026', async (periodo) => {
    await seedCompleteNovember();

    const book = json<VatBookJson>(await libroIva('--periodo', periodo, '--json'));

    expect(book.periodo).toBe('2026-11');
    expect(writtenEntries()).toEqual([bookFolderName('202611')]);
  });

  it.each(['13/2026', '2026-13', '202600', 'noviembre'])(
    '--periodo %s es un error de entrada y no escribe nada',
    async (periodo) => {
      const error = jsonError(await libroIva('--periodo', periodo, '--json'));

      expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
      expect(error.error).toContain(periodo);
      expect(writtenEntries()).toEqual([]);
    },
  );

  it('el período se valida antes de abrir la base: con la base dañada, el error es el del período', async () => {
    mkdirSync(join(vouchersFile(), '..'), { recursive: true });
    writeFileSync(vouchersFile(), 'esto no es una base de SQLite, es basura de prueba');
    const before = hashOf(vouchersFile());

    const error = jsonError(await libroIva('--periodo', '13/2026', '--json'));

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toContain('13/2026');
    expect(hashOf(vouchersFile())).toBe(before);
  });

  it.each([
    ['el mes en curso', '12/2026', /diciembre/i],
    ['un mes que viene', '01/2027', /enero/i],
  ])('%s no terminó: error de entrada, sin abrir la base ni escribir', async (_name, periodo, month) => {
    const error = jsonError(await libroIva('--periodo', periodo, '--json'));

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toMatch(/todavía no terminó/);
    expect(error.error).toMatch(month);
    expect(existsBase()).toBe(false);
    expect(writtenEntries()).toEqual([]);
  });

  it('noviembre no terminó si en la Argentina todavía es 30/11 (02:00 UTC del 1/12)', async () => {
    vi.setSystemTime(new Date('2026-12-01T02:00:00Z'));

    const error = jsonError(await libroIva('--periodo', '11/2026', '--json'));

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toMatch(/todavía no terminó/);
  });
});

describe('arcli libro-iva: la carpeta', () => {
  it('sin --carpeta, en la carpeta actual', async () => {
    await seedCompleteNovember();
    const previous = process.cwd();

    process.chdir(outFolder());

    try {
      expect((await run(['libro-iva', '--periodo', '11/2026'])).code).toBe(0);
    } finally {
      process.chdir(previous);
    }

    expect(writtenEntries()).toEqual([bookFolderName()]);
  });

  it('una carpeta del libro que ya existe vacía se usa', async () => {
    await seedCompleteNovember();
    mkdirSync(bookFolder());

    expect((await libroIva('--periodo', '11/2026')).code).toBe(0);
    expect(linesOf(writtenFile(CBTE_FILE))).toHaveLength(11);
  });

  it('con los archivos ya escritos y sin --reemplazar: VAT_BOOK_REPLACE_CONFIRMATION y no los toca', async () => {
    await seedCompleteNovember();
    mkdirSync(bookFolder());
    writeFileSync(join(bookFolder(), CBTE_FILE), 'el de antes');
    writeFileSync(join(bookFolder(), ALICUOTAS_FILE), 'el de antes');
    const before = [hashOf(join(bookFolder(), CBTE_FILE)), hashOf(join(bookFolder(), ALICUOTAS_FILE))];

    const error = jsonError(await libroIva('--periodo', '11/2026', '--json'));

    expect(error.codigo).toBe('VAT_BOOK_REPLACE_CONFIRMATION');
    expect(error.sugerencia).toContain('--reemplazar');
    expect([hashOf(join(bookFolder(), CBTE_FILE)), hashOf(join(bookFolder(), ALICUOTAS_FILE))]).toEqual(before);
  });

  it('con --reemplazar los vuelve a escribir', async () => {
    await seedCompleteNovember();
    mkdirSync(bookFolder());
    writeFileSync(join(bookFolder(), CBTE_FILE), 'el de antes');
    writeFileSync(join(bookFolder(), ALICUOTAS_FILE), 'el de antes');

    expect((await libroIva('--periodo', '11/2026', '--reemplazar')).code).toBe(0);
    expect(writtenFile(CBTE_FILE).length).toBe(EXPECTED_CBTE.length);
    expect(writtenFile(ALICUOTAS_FILE).length).toBe(EXPECTED_ALICUOTAS.length);
  });
});

describe('arcli libro-iva: el orden de porTipo', () => {
  it('por punto de venta y tipo, aunque la base los dé por tipo primero', async () => {
    const series = [
      { desde: 201, hasta: 201, puntoVenta: 3, tipo: 6 },
      { desde: 50, hasta: 50, puntoVenta: 5, tipo: 1 },
      { desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 },
    ];

    await seed(
      series.flatMap((serie) => [
        voucher({ fecha: '2026-11-10', numero: serie.desde, puntoVenta: serie.puntoVenta, tipo: serie.tipo }),
        ...neighbors(serie),
      ]),
    );

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.comprobantes.porTipo.map(({ puntoVenta, tipo }) => [puntoVenta, tipo])).toEqual([
      [3, 1],
      [3, 6],
      [5, 1],
    ]);
  });
});

describe('arcli libro-iva: para quién', () => {
  it('monotributo (emisor.condicionIva): VAT_BOOK_NOT_APPLICABLE, con la RG 4597 y arcli monotributo, sin escribir', async () => {
    await seedCompleteNovember();
    expect((await runCli('config', 'establecer', 'emisor.condicionIva', 'responsable-monotributo')).code).toBe(0);

    const result = await libroIva('--periodo', '11/2026', '--json');
    const error = jsonError(result);

    expect(error.codigo).toBe('VAT_BOOK_NOT_APPLICABLE');
    expect(`${error.error} ${error.sugerencia}`).toContain('RG 4597');
    expect(`${error.error} ${error.sugerencia}`).toContain('arcli monotributo');
    expect(writtenEntries()).toEqual([]);
  });

  it('sujeto exento: VAT_BOOK_NOT_APPLICABLE, con la sugerencia de traerlos desde ARCA en el Portal IVA', async () => {
    await seedCompleteNovember();
    expect((await runCli('config', 'establecer', 'emisor.condicionIva', 'sujeto-exento')).code).toBe(0);

    const error = jsonError(await libroIva('--periodo', '11/2026', '--json'));

    expect(error.codigo).toBe('VAT_BOOK_NOT_APPLICABLE');
    expect(error.sugerencia).toContain('Importar desde ARCA');
    expect(writtenEntries()).toEqual([]);
  });

  it('sin emisor.condicionIva y solo con comprobantes C en el mes: la misma negativa, y dice cómo configurarlo si es exento', async () => {
    await seed([
      voucher({
        alicuotasIva: [],
        fecha: '2026-11-05',
        ivaCentavos: 0,
        netoCentavos: 1_210_000,
        numero: 8,
        tipo: 11,
      }),
    ]);

    const error = jsonError(await libroIva('--periodo', '11/2026', '--json'));

    expect(error.codigo).toBe('VAT_BOOK_NOT_APPLICABLE');
    expect(`${error.error} ${error.sugerencia}`).toContain('emisor.condicionIva');
    expect(writtenEntries()).toEqual([]);
  });

  it('inscripto con solo comprobantes C en el mes: no es "sin movimiento", y dice que las C no van al libro', async () => {
    await seed([
      voucher({ alicuotasIva: [], fecha: '2026-11-05', ivaCentavos: 0, netoCentavos: 1_210_000, numero: 8, tipo: 11 }),
    ]);
    expect((await runCli('config', 'establecer', 'emisor.condicionIva', 'responsable-inscripto')).code).toBe(0);

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.archivos).toEqual([]);
    expect(book.avisos.some((aviso) => /sin movimiento/i.test(aviso))).toBe(false);
    expect(book.avisos).toContainEqual(expect.stringContaining('solo hay 1 comprobante C'));
    expect(writtenEntries()).toEqual([]);
  });

  it('sin emisor.condicionIva y con A o B, es inscripto: genera', async () => {
    await seed([...facturasA(5), ...neighbors({ desde: 5, hasta: 5, puntoVenta: 3, tipo: 1 })]);

    expect((await libroIva('--periodo', '11/2026')).code).toBe(0);
    expect(linesOf(writtenFile(CBTE_FILE))).toHaveLength(1);
  });
});

describe('arcli libro-iva: testing', () => {
  it('--testing lee la base de testing, avisa que son de prueba y la carpeta termina en -testing', async () => {
    // Producción tiene la fa 5; testing, la fa 7: el libro de testing tiene que ser el de la 7.
    await seed([...facturasA(5), ...neighbors({ desde: 5, hasta: 5, puntoVenta: 3, tipo: 1 })]);
    await seed([...facturasA(7), ...neighbors({ desde: 7, hasta: 7, puntoVenta: 3, tipo: 1 })], 'testing');

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--testing', '--json'));

    expect(book.entorno).toBe('testing');
    expect(writtenEntries()).toEqual([bookFolderName('202611', 'testing')]);
    expect(book.avisos.some((aviso) => /prueba/i.test(aviso) && /Portal/.test(aviso))).toBe(true);
    expect(linesOf(writtenFile(CBTE_FILE, '202611', 'testing')).map(cbteKey)).toEqual([
      `00100003${'7'.padStart(20, '0')}`,
    ]);
  });

  it('para lo que falta manda a `arcli ultimos`: importar es solo de producción', async () => {
    const fetchBefore = /traelo antes con `?arcli ultimos <atajo> --pv <punto de venta>/;

    await seed([...facturasA(7), ...neighbors({ desde: 7, hasta: 7, puntoVenta: 3, tipo: 1 })], 'testing');

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--testing', '--json'));

    expect(book.avisos.at(-1)).toMatch(fetchBefore);
    expect(seen(await libroIva('--periodo', '11/2026', '--testing', '--reemplazar'))).toMatch(fetchBefore);

    // Sin el siguiente, el mismo aviso va en el error.
    const { error } = jsonError(await libroIva('--periodo', '10/2026', '--testing', '--json'));

    expect(error).toMatch(fetchBefore);
    expect(error).not.toContain('importar');
  });

  it('en texto, el aviso de testing también se ve', async () => {
    await seed([...facturasA(7), ...neighbors({ desde: 7, hasta: 7, puntoVenta: 3, tipo: 1 })], 'testing');

    const result = await libroIva('--periodo', '11/2026', '--testing');

    expect(result.code, seen(result)).toBe(0);
    expect(seen(result)).toMatch(/de prueba/i);
  });
});

describe('arcli libro-iva: un período sin comprobantes', () => {
  it('sin nada guardado: no escribe nada y dice que en el Portal se informa "Sin movimiento"', async () => {
    const result = await libroIva('--periodo', '11/2026');

    expect(result.code, seen(result)).toBe(0);
    expect(seen(result)).toMatch(/sin movimiento/i);
    expect(writtenEntries()).toEqual([]);
  });

  it('--json: sin archivos, cantidad 0 y el aviso de "Sin movimiento"', async () => {
    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book.archivos).toEqual([]);
    expect(book.comprobantes.cantidad).toBe(0);
    expect(book.avisos.some((aviso) => /sin movimiento/i.test(aviso))).toBe(true);
    expect(writtenEntries()).toEqual([]);
  });

  it('una serie conocida sin comprobantes en el mes, confirmada por el siguiente de diciembre: sin movimiento', async () => {
    await seed([
      voucher({ fecha: '2026-10-20', numero: 40, tipo: 1 }),
      voucher({ fecha: '2026-12-02', numero: 41, tipo: 1 }),
    ]);

    const result = await libroIva('--periodo', '11/2026');

    expect(result.code, seen(result)).toBe(0);
    expect(seen(result)).toMatch(/sin movimiento/i);
    expect(writtenEntries()).toEqual([]);
  });
});

describe('arcli libro-iva: a 40 columnas, sin color y en ASCII', () => {
  it('lo que escribe entra en 40 columnas y sin caracteres de dibujo', async () => {
    vi.stubEnv('NO_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', '1');
    await seedCompleteNovember();

    const result = await run(['libro-iva', '--carpeta', outFolder(), '--periodo', '11/2026'], { columns: 40 });
    // Una ruta no se parte: la línea de la carpeta puede pasarse.
    const lines = `${result.stdout}\n${result.stderr}`.split('\n').filter((line) => !line.includes('libro-iva-'));

    expect(result.code, result.stderr).toBe(0);
    expect(seen(result)).toContain('Moneda Original del Comprobante');
    expect(lines.filter((line) => line.length > 40)).toEqual([]);
    expect(`${result.stdout}${result.stderr}`).not.toMatch(/[─-╿•✓-✖⚠]/);
    expect(`${result.stdout}${result.stderr}`).not.toContain('\u001B');
  });
});
