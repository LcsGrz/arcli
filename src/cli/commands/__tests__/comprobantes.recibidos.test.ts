import { existsSync, readdirSync, readFileSync, renameSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { databaseSnapshot } from '../../../testing/database-snapshot';
import { type CsvVoucher, invoiceA, issuedCsv, receivedCsv } from '../../../testing/issued-csv';

import { parseCsv } from './comprobantes.fixture';
import {
  arcaHas,
  asked,
  base,
  countsOf,
  csvFile,
  emitted,
  errorOf,
  importar,
  importJson,
  invoiceC,
  nextCae,
  store,
  vouchersFile,
} from './comprobantes.importar.fixture';
import { answering, arca, location, plain, run, seen, usePendingCommands, writeConfig } from './pendientes.fixture';

/**
 * Los comprobantes recibidos, con el programa entero y SQLite de verdad: se importan con el mismo comando que los
 * emitidos, van en su propia base y nunca aparecen ni suman en lo emitido. Todos los datos son ficticios.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

usePendingCommands();

beforeEach(() => writeConfig({ entornoPorDefecto: 'produccion' }));

const MINE = location().cuit;
const OTHER_SUPPLIER = '30711111111';
const receivedFile = () => join(dirname(vouchersFile()), 'recibidos.db');
const receivedRows = () => databaseSnapshot(receivedFile())?.recibidos ?? [];

/** Una Factura A de $ 1.210 de un proveedor a este CUIT. */
const received = (numero: number, changes: Partial<CsvVoucher> = {}): CsvVoucher =>
  invoiceA({ cae: nextCae(), numero, receptorNumero: MINE, receptorTipo: 80, ...changes });

const importReceived = (vouchers: readonly CsvVoucher[]) => importJson(receivedCsv(vouchers), '--confirmar');

async function json<T = Record<string, unknown>>(...args: readonly string[]): Promise<T> {
  const { code, stderr, stdout } = await run(...args, '--json');

  expect(code, stderr).toBe(0);

  return JSON.parse(stdout) as T;
}

interface ReceivedJson {
  readonly comprobantes: ReadonlyArray<Record<string, unknown>>;
  readonly totales: unknown;
  readonly ultimoImportado: string | null;
}

const october = (...args: readonly string[]) =>
  json<ReceivedJson>('comprobantes', '--recibidos', '--periodo', '10/2026', ...args);

describe('importar recibidos (criterio 1)', () => {
  it('los guarda en su base, sin tocar la de emitidos ni ir a ARCA', async () => {
    expect(await importReceived([received(1), received(2)])).toMatchObject({
      archivo: 'recibidos',
      avisos: [],
      importado: true,
      noImportados: [],
      nuevos: 2,
      periodo: { desde: '2026-10-05', hasta: '2026-10-05' },
    });
    expect(receivedRows()).toHaveLength(2);
    expect(base()).toBeNull();
    expect(arca().requests).toEqual([]);
  });

  it('dos veces el mismo archivo no duplica ni cambia nada', async () => {
    const vouchers = [received(1), received(2)];

    await importReceived(vouchers);

    const before = databaseSnapshot(receivedFile());

    expect(countsOf(await importReceived(vouchers))).toEqual({
      completados: 0,
      iguales: 2,
      noImportados: 0,
      nuevos: 0,
    });
    expect(databaseSnapshot(receivedFile())).toEqual(before);
  });

  it('dos emisores con el mismo tipo, punto de venta y número son dos, aunque compartan el código', async () => {
    const one = received(1);

    expect(await importReceived([one, { ...one, emisorNumero: OTHER_SUPPLIER }])).toMatchObject({
      noImportados: [],
      nuevos: 2,
    });
    expect(receivedRows().map((row) => row.emisor_numero_documento)).toEqual(['30712345671', OTHER_SUPPLIER]);
  });

  it('un CAEA en varios números se importa: el código no es la clave', async () => {
    const cae = nextCae();

    expect(await importReceived([received(1, { cae }), received(2, { cae })])).toMatchObject({ nuevos: 2 });
  });

  it('a uno que le faltaba algo se le completa; con otro total u otra fecha, queda lo guardado y avisa', async () => {
    const [bare, total, date] = [
      received(1, { alicuotas: {}, emisorNombre: '', iva: 0, neto: 0, tipo: 6 }),
      received(2),
      received(3),
    ];

    await importReceived([bare, total, date]);

    const kept = receivedRows().slice(1);
    const result = await importReceived([
      { ...received(1, { tipo: 6 }), cae: bare.cae },
      { ...total, alicuotas: {}, iva: 0, neto: 999_900, total: 999_900 },
      { ...date, fecha: '2026-10-06' },
    ]);

    expect(countsOf(result)).toEqual({ completados: 1, iguales: 2, noImportados: 0, nuevos: 0 });
    expect(result.avisos).toEqual([
      expect.stringMatching(/^Línea 3: .*otro total u otra fecha/),
      expect.stringMatching(/^Línea 4: .*otro total u otra fecha/),
    ]);
    expect(receivedRows()[0]).toMatchObject({
      emisor_nombre: 'PROVEEDOR DE PRUEBA SA',
      iva_centavos: 21_000,
      neto_centavos: 100_000,
    });
    expect(receivedRows().slice(1)).toEqual(kept);
  });

  it('sin --confirmar muestra que son recibidos y no guarda; en una terminal pregunta', async () => {
    const file = receivedCsv([received(1)]);
    const result = await importar(file);

    expect(seen(result)).toMatch(/Archivo Recibidos .*Nuevos 1/);
    expect(seen(result)).toContain('--confirmar');
    expect(existsSync(receivedFile())).toBe(false);

    answering(true);
    expect(seen(await importar(file))).toContain('arcli comprobantes --recibidos');
    expect(asked()).toContain('¿Los importamos?');
    expect(receivedRows()).toHaveLength(1);
  });

  it('con la config en testing, el comando para verlos lleva --produccion', async () => {
    writeConfig({ entornoPorDefecto: 'testing' });
    expect(seen(await importar(receivedCsv([received(1)]), '--confirmar', '--produccion'))).toContain(
      '`arcli comprobantes --recibidos --produccion`',
    );

    const mine = invoiceC(1);

    arcaHas(mine);
    expect(seen(await importar(issuedCsv([mine]), '--confirmar', '--produccion'))).toContain(
      '`arcli comprobantes --produccion`',
    );
  });

  it('una fila que no se importa no manda a consultarla en ARCA, que es de otro', async () => {
    const result = await importReceived([
      received(1, { numeroHasta: 3 }),
      received(2, { tipo: 999 }),
      received(3, { raw: { 'Nro. Doc. Emisor': '' } }),
    ]);

    expect(result.noImportados.map(({ comando, linea, motivo }) => ({ comando, linea, motivo }))).toEqual([
      { comando: null, linea: 2, motivo: 'rango' },
      { comando: null, linea: 3, motivo: 'tipo-desconocido' },
      { comando: null, linea: 4, motivo: 'ilegible' },
    ]);
  });
});

describe('los tipos que ARCLI no emite', () => {
  const utility = { alicuotas: {}, emisorNombre: 'LUZ DE PRUEBA SA', iva: 0, neto: 0, tipo: 18, total: 50_000 };

  it('se importan con su nombre y suman, sin atajo', async () => {
    expect(await importReceived([received(1, utility), received(2, { tipo: 81 })])).toMatchObject({
      noImportados: [],
      nuevos: 2,
    });

    const listed = await october();

    expect(listed.comprobantes).toMatchObject([
      { atajo: null, comprobante: 'Liquidación de servicios públicos B', iva: null, tipoArca: 18, total: 500 },
      { atajo: null, comprobante: 'Tique factura A', iva: 210, tipoArca: 81, total: 1210 },
    ]);
    expect(listed.totales).toEqual([{ cantidad: 2, moneda: 'PES', total: 1710 }]);

    const text = seen(await run('comprobantes', '--recibidos', '--periodo', '10/2026'));

    expect(text).toMatch(/18 00003-00000001 .*LUZ DE PRUEBA SA/);
    expect(text).toContain('Códigos de ARCA: 18, liquidación de servicios públicos B; 81, tique factura A.');
  });

  it.each([38, 43, 44, 48, 53, 90, 110, 112, 113, 114, 119, 197])(
    'el %i es una nota de crédito: resta en la lista, los totales y el CSV',
    async (tipo) => {
      await importReceived([received(1), received(2, { iva: 2100, neto: 10_000, tipo, total: 12_100 })]);

      const file = join(dirname(csvFile('')), `recibidos-${tipo}.csv`);
      const listed = await october('--exportar', file);

      expect(listed.comprobantes.find(({ tipoArca }) => tipoArca === tipo)).toMatchObject({
        iva: -21,
        neto: -100,
        total: -121,
      });
      expect(listed.totales).toEqual([{ cantidad: 2, moneda: 'PES', total: 1089 }]);
      expect(readFileSync(file, 'utf8')).toContain(';-100,00;');
      expect(seen(await run('comprobantes', '--recibidos', '--periodo', '10/2026'))).toContain(
        'Las notas de crédito restan',
      );
    },
  );

  it('uno que no está en la tabla de ARCA no se importa: no se adivina si suma o resta', async () => {
    const result = await importar(receivedCsv([received(1), received(2, { tipo: 14 })]), '--confirmar');

    expect(seen(result)).toMatch(/De un tipo que ARCLI no conoce.*Comprobante 14 00003-00000002/);
    expect(receivedRows()).toHaveLength(1);
  });

  it('volver a importar el archivo suma los que habían quedado afuera, sin duplicar el resto', async () => {
    const known = received(1);

    await importReceived([known]);
    expect(countsOf(await importReceived([known, received(2, { tipo: 82 }), received(3, utility)]))).toEqual({
      completados: 0,
      iguales: 1,
      noImportados: 0,
      nuevos: 2,
    });
    expect(receivedRows()).toHaveLength(3);
  });

  it('uno que ya estaba con otro total se nombra bien en el aviso', async () => {
    await importReceived([received(1, { tipo: 82 })]);
    expect((await importReceived([received(1, { alicuotas: {}, iva: 0, tipo: 82, total: 900 })])).avisos).toEqual([
      'Línea 2: Tique factura B 00003-00000001 de PROVEEDOR DE PRUEBA SA ya estaba con otro total u otra fecha. Queda lo guardado.',
    ]);
  });

  it('en los emitidos siguen sin importarse, con el mismo texto', async () => {
    const mine = invoiceC(1);

    arcaHas(mine);
    expect((await importJson([mine, invoiceC(2, { tipo: 81 })], '--confirmar')).noImportados).toMatchObject([
      { comprobante: 'Comprobante 81 00003-00000002', motivo: 'tipo-desconocido' },
    ]);
  });
});

describe('ver los recibidos (criterio 1)', () => {
  it('por período, con el emisor, el total con las notas restando y hasta cuándo se importó', async () => {
    await importReceived([
      received(1),
      received(2, { iva: 2100, neto: 10_000, tipo: 3, total: 12_100 }),
      received(3, { fecha: '2026-11-02' }),
    ]);

    const listed = await october();

    expect(listed).toMatchObject({
      recibidos: true,
      totales: [{ cantidad: 2, moneda: 'PES', total: 1089 }],
      ultimoImportado: '2026-11-02',
    });
    expect(listed.comprobantes).toMatchObject([
      { emisor: 'PROVEEDOR DE PRUEBA SA', iva: 210, numeroDocumento: 30_712_345_671, tipoArca: 1, total: 1210 },
      { iva: -21, neto: -100, tipoArca: 3, total: -121 },
    ]);
    // La numeración es de otros: no se sabe si falta alguno.
    expect(listed).not.toHaveProperty('faltantes');
    expect(listed).not.toHaveProperty('completo');
    expect((await october('fa')).comprobantes).toHaveLength(1);

    const text = seen(await run('comprobantes', '--recibidos', '--periodo', '10/2026'));

    expect(text).toMatch(/Emisor/);
    expect(text).toContain('PROVEEDOR DE PRUEBA SA');
    expect(text).toMatch(/importaste.*02\/11\/2026/);
    expect(text).toMatch(/notas de crédito restan/);
  });

  it('una B o C sin neto ni IVA queda sin informar, nunca en 0', async () => {
    await importReceived([received(1, { alicuotas: {}, iva: 0, neto: 0, tipo: 6 })]);

    expect((await october()).comprobantes).toMatchObject([{ iva: null, neto: null, total: 1210 }]);
  });

  it('en moneda extranjera van los pesos del archivo, con su moneda y su cotización aparte', async () => {
    await importReceived([received(1, { cotizacion: '1450,5', moneda: 'USD' })]);

    const listed = await october();

    expect(listed.comprobantes).toMatchObject([
      { cotizacion: 1450.5, moneda: 'PES', monedaOriginal: 'USD', total: 1210 },
    ]);
    expect(listed.totales).toEqual([{ cantidad: 1, moneda: 'PES', total: 1210 }]);
    expect(seen(await run('comprobantes', '--recibidos', '--periodo', '10/2026'))).toMatch(/moneda extranjera.*pesos/);
  });

  it('se exportan en CSV y en JSON, el mismo de --json', async () => {
    await importReceived([received(1, { emisorNombre: '=PROVEEDOR' })]);

    const file = (name: string) => join(location().dataDirectory, name);
    const listed = await october('--exportar', file('recibidos.json'));

    expect(JSON.parse(readFileSync(file('recibidos.json'), 'utf8'))).toEqual(listed);
    expect((await run('comprobantes', '--recibidos', '--periodo', '10/2026', '--exportar', file('r.csv'))).code).toBe(
      0,
    );

    const [header = [], row = []] = parseCsv(readFileSync(file('r.csv'), 'utf8').replace('\uFEFF', ''));
    const cells = Object.fromEntries(header.map((title, index) => [title, row[index]]));

    expect(cells).toMatchObject({
      Documento: '30712345671',
      Emisor: "'=PROVEEDOR",
      'Moneda original': '',
      Total: '1210,00',
    });
    expect(header).not.toContain('Receptor');
  });

  it('sin nada importado dice cómo importarlos, y no crea la base', async () => {
    expect(await october()).toMatchObject({ comprobantes: [], totales: [], ultimoImportado: null });
    expect(seen(await run('comprobantes', '--recibidos'))).toContain('arcli comprobantes importar');
    expect(existsSync(receivedFile())).toBe(false);
  });

  it.each([
    ['--pv', '3'],
    ['--punto-venta', '3'],
    ['--cliente', 'acme'],
  ])('%s no va con --recibidos', async (flag, value) => {
    const { codigo, texto } = errorOf(await run('comprobantes', '--recibidos', flag, value, '--json'));

    expect(codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(texto).toContain(flag);
  });
});

describe('nunca en lo emitido (criterio 2)', () => {
  it('`comprobantes`, `ultimos` y los dos archivos del Libro IVA salen idénticos con recibidos guardados', async () => {
    const mine = invoiceA({ cae: nextCae(), numero: 1 });

    // El siguiente, de noviembre y hecho con ARCLI: confirma el final de octubre para el Libro IVA.
    const next = invoiceA({ cae: nextCae(), fecha: '2026-11-10', numero: 2 });

    [mine, next].forEach((voucher) => arcaHas(voucher));
    await store().save(emitted(next));
    await importJson(issuedCsv([mine]), '--confirmar');

    const folder = join(location().dataDirectory, 'libro');
    const everything = async () => {
      const outputs = [
        await run('comprobantes', '--periodo', '10/2026'),
        await run('comprobantes', '--periodo', '10/2026', '--json'),
        await run('ultimos', 'fa', '--pv', '3', '--json'),
        await run('libro-iva', '--periodo', '10/2026', '--carpeta', folder, '--reemplazar', '--json'),
      ];

      expect(
        outputs.map(({ code }) => code),
        outputs.map(({ stderr }) => stderr).join('\n'),
      ).toEqual([0, 0, 0, 0]);

      const books = readdirSync(folder, { recursive: true })
        .map(String)
        .filter((name) => name.endsWith('.txt'))
        .toSorted()
        .map((name) => [name, readFileSync(join(folder, name), 'latin1')]);

      expect(books).toHaveLength(2);

      return { books, outputs, saved: base() };
    };

    // La primera vez, `ultimos` puede guardar lo que trae: se compara con todo ya guardado.
    await everything();

    const before = await everything();

    // El mismo tipo, punto de venta y número que el emitido, y otros del mismo mes.
    await importReceived([received(1), received(2), received(3, { tipo: 3 })]);

    expect(receivedRows()).toHaveLength(3);
    expect(await everything()).toEqual(before);
  });
});

describe('de quién es (criterio 3)', () => {
  it('con una sola fila de otro CUIT no se importa nada', async () => {
    const file = receivedCsv([received(1), received(2, { receptorNumero: '30546689979' })]);
    const { codigo, texto } = errorOf(await importar(file, '--confirmar', '--json'));

    expect(codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(texto).toMatch(/30-54668997-9.*No se importó nada/);
    expect(existsSync(receivedFile())).toBe(false);
  });

  it('las vacías no frenan; si todas lo están, avisa', async () => {
    const empty = { raw: { 'Nro. Doc. Receptor': '', 'Tipo Doc. Receptor': '' } };

    expect(await importReceived([received(1), received(2, empty)])).toMatchObject({ avisos: [], nuevos: 2 });
    expect(await importReceived([received(3, empty)])).toMatchObject({
      avisos: [expect.stringMatching(/no dice de quién es/)],
      nuevos: 1,
    });
  });
});

it('importar emitidos dice que son emitidos (criterio 4)', async () => {
  const mine = invoiceC(1);

  arcaHas(mine);
  expect(await importJson([mine], '--confirmar')).toMatchObject({ archivo: 'emitidos', nuevos: 1 });
  expect(existsSync(receivedFile())).toBe(false);
});

describe('`arcli datos` (criterio 5)', () => {
  interface Status {
    readonly bases: ReadonlyArray<{ readonly base: string; readonly registros: number | null }>;
  }

  const basesOf = async () => (await json<Status>('datos', '--produccion')).bases;

  it('los muestra donde haya, con su copia, y vuelve a ella', async () => {
    expect((await basesOf()).map(({ base: name }) => name)).not.toContain('recibidos');

    await importReceived([received(1)]);
    await importReceived([received(2)]);
    expect(await basesOf()).toContainEqual(
      expect.objectContaining({ base: 'recibidos', entorno: 'produccion', registros: 2 }),
    );

    const { base: listed, copias } = await json<{ base: string; copias: ReadonlyArray<{ nombre: string }> }>(
      'datos',
      'copias',
      '--recibidos',
    );

    expect(listed).toBe('recibidos');
    expect(copias).toHaveLength(1);

    // La copia es de la primera escritura del día; por su nombre también se sabe de qué base es.
    const nombre = copias[0]?.nombre ?? '';

    for (const args of [['ultima', '--recibidos'], [nombre]]) {
      expect(await json('datos', 'restaurar', ...args, '--reemplazar')).toMatchObject({
        base: 'recibidos',
        entorno: 'produccion',
      });
      expect(receivedRows()).toHaveLength(1);
    }

    expect(base()).toBeNull();
  });

  it('con las dos bases, restaurar una no toca la otra, y `ultima` sola es de comprobantes', async () => {
    const first = invoiceC(1);
    const second = invoiceC(2);

    arcaHas(first);
    arcaHas(second);
    await importJson([first], '--confirmar');
    await importJson([second], '--confirmar');
    await importReceived([received(1)]);
    await importReceived([received(2)]);

    // La copia de recibidos, más nueva que la de comprobantes: la fecha sale del nombre.
    const folder = join(dirname(receivedFile()), 'copias');
    const copy = readdirSync(folder).find((name) => name.startsWith('recibidos-')) ?? '';

    renameSync(join(folder, copy), join(folder, 'recibidos-2099-01-01-120000.db'));

    const issued = readFileSync(vouchersFile());

    expect(await json('datos', 'restaurar', 'ultima', '--recibidos', '--reemplazar')).toMatchObject({
      base: 'recibidos',
    });
    expect(receivedRows()).toHaveLength(1);
    expect(readFileSync(vouchersFile()).equals(issued)).toBe(true);

    const receivedBytes = readFileSync(receivedFile());

    expect(await json('datos', 'restaurar', 'ultima', '--reemplazar')).toMatchObject({ base: 'comprobantes' });
    expect(base()?.comprobantes).toHaveLength(1);
    expect(readFileSync(receivedFile()).equals(receivedBytes)).toBe(true);
  });

  it.each([['copias'], ['restaurar', 'ultima']])('%s: --clientes y --recibidos juntos es un error', async (...args) => {
    expect(errorOf(await run('datos', ...args, '--clientes', '--recibidos', '--json'))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
    });
  });

  it('dañada, la muestra y al importar no guarda nada: los dos dicen cómo volver a la copia', async () => {
    await importReceived([received(1)]);
    truncateSync(receivedFile(), 100);

    const shown = plain((await run('datos', '--produccion')).stdout);
    const { codigo, texto } = errorOf(await importar(receivedCsv([received(2)]), '--confirmar', '--json'));

    expect(codigo).toBe('LOCAL_DATA_ERROR');

    for (const text of [shown, texto]) {
      expect(text).toMatch(/recibidos de producción está dañada/);
      expect(text).toContain('arcli datos restaurar ultima --recibidos --produccion');
    }

    expect((await run('datos', 'restaurar', 'ultima', '--recibidos', '--produccion', '--reemplazar')).code).toBe(0);
    expect(receivedRows()).toHaveLength(1);
  });

  it('una de comprobantes en su lugar no se toca', async () => {
    const mine = invoiceC(1);

    arcaHas(mine);
    await importJson([mine], '--confirmar');
    renameSync(vouchersFile(), receivedFile());

    const before = readFileSync(receivedFile());

    expect(errorOf(await importar(receivedCsv([received(1)]), '--confirmar', '--json')).codigo).toBe(
      'LOCAL_DATA_ERROR',
    );
    expect(readFileSync(receivedFile()).equals(before)).toBe(true);
  });
});

it('al de recibidos le falta una columna: dice cuál, y que es el de recibidos', async () => {
  const path = csvFile('');

  writeFileSync(path, receivedCsv([received(1)]).replace('"Imp. Total"', '"Total"'));
  expect(errorOf(await run('comprobantes', 'importar', path, '--confirmar', '--json')).texto).toMatch(
    /comprobantes recibidos.*"Imp. Total"/,
  );
});
