import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type CsvVoucher, invoiceA, issuedCsv, receivedCsv } from '../../../testing/issued-csv';
import { confirm } from '../../interactive/prompts';

import {
  arcaHas,
  asked,
  base,
  countsOf,
  csvFile,
  emitted,
  errorOf,
  importAll,
  importar,
  importJson,
  invoiceC,
  nextCae,
  saved,
  store,
} from './comprobantes.importar.fixture';
import {
  answering,
  arca,
  arcaIsDown,
  location,
  queries,
  run,
  seen,
  usePendingCommands,
  writeConfig,
} from './pendientes.fixture';
import { CTRL_C } from './pendientes.reintentar.fixture';

/**
 * `arcli comprobantes importar`, antes de guardar: de quién es el archivo, qué se muestra y se pregunta, y qué se
 * rechaza. En todos los que no importan, la base tiene que quedar igual (o sin crearse).
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

usePendingCommands();

let vouchers: readonly CsvVoucher[] = [];

beforeEach(() => {
  writeConfig({ entornoPorDefecto: 'produccion' });
  vouchers = [
    invoiceC(12, { fecha: '2026-09-30' }),
    invoiceC(13, { fecha: '2026-10-31' }),
    invoiceA({ cae: nextCae(), numero: 7 }),
  ];
});

/** Lo leído y lo preguntado, sin los guiones de un CUIT. */
const shown = (result: Parameters<typeof seen>[0]) => `${seen(result)} ${asked()}`.replaceAll('-', '');

/** ARCA no dice si es de este CUIT. */
const UNKNOWN = [
  ['ARCA no contesta', () => arcaIsDown()],
  [
    'es de un punto de venta que no se consulta por web service',
    () =>
      arcaIsDown(['FECompConsultar'], {
        cuerpo: `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><FECompConsultarResponse><FECompConsultarResult><Errors><Err><Code>11002</Code><Msg>El punto de venta no se encuentra habilitado</Msg></Err></Errors></FECompConsultarResult></FECompConsultarResponse></soap:Body></soap:Envelope>`,
        estado: 200,
      }),
  ],
] as const;

describe('de quién es', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('con un CAE ya guardado de este CUIT alcanza: no va a ARCA', async () => {
    await store().save(emitted(vouchers[1]!));

    expect(await importAll(vouchers)).toMatchObject({ importado: true, nuevos: 2 });
    expect(arca().requests).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('sin ninguno guardado, consulta uno en ARCA y con ese CAE importa todos', async () => {
    vouchers.forEach((voucher) => arcaHas(voucher));

    expect(await importAll(vouchers)).toMatchObject({ importado: true, nuevos: 3 });
    expect(queries()).toHaveLength(1);
    expect((await saved()).size).toBe(3);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['ARCA tiene otro CAE en ese número', () => vouchers.forEach((voucher) => arcaHas({ ...voucher, cae: nextCae() }))],
    ['ARCA dice que no existe', () => undefined],
  ])('%s: no se importa nada, ni con --confirmar ni preguntando', async (_name, prepare) => {
    prepare();
    answering(true);

    const results = [await importar(vouchers), await importar(vouchers, '--confirmar')];

    expect(results.map(({ code }) => code)).toEqual([1, 1]);
    expect(confirm).not.toHaveBeenCalled();
    expect(shown(results[0]!)).toContain(location().cuit);
    expect(errorOf(await importar(vouchers, '--confirmar', '--json')).texto.replaceAll('-', '')).toContain(
      location().cuit,
    );
    expect(base()).toBeNull();
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno guardado en testing no dice de quién es', async () => {
    await store('testing').save(emitted(vouchers[0]!));
    vouchers.forEach((voucher) => arcaHas({ ...voucher, cae: nextCae() }));

    expect((await importar(vouchers, '--confirmar')).code).toBe(1);
    expect(base()).toBeNull();
  });

  describe.each(UNKNOWN)('no se puede comprobar: %s', (_name, prepare) => {
    // Tests primero: pasa a it() al implementarlo.
    it.fails.each([
      ['Sí', 3, true],
      ['No', 0, false],
    ])('en una terminal pregunta con el CUIT a la vista; con %s, quedan %i', async (_answer, count, answer) => {
      prepare();
      answering(answer);

      const result = await importar(vouchers);

      expect(confirm).toHaveBeenCalled();
      expect(shown(result)).toContain(location().cuit);
      expect((await saved()).size).toBe(count);
    });

    // Tests primero: pasa a it() al implementarlo.
    it.fails('en un script hace falta --confirmar', async () => {
      prepare();

      expect(await importJson(vouchers)).toMatchObject({ importado: false });
      expect(base()).toBeNull();
      expect(await importAll(vouchers)).toMatchObject({ importado: true, nuevos: 3 });
      expect((await saved()).size).toBe(3);
    });
  });
});

describe('antes de guardar', () => {
  let nameless: CsvVoucher;

  beforeEach(async () => {
    nameless = invoiceC(2, { receptorNombre: 'CLIENTE DE PRUEBA' });
    await store().save(emitted(nameless));
    await store().save(emitted(vouchers[0]!));
    vouchers = [...vouchers, nameless, invoiceC(15, { moneda: 'USD' }), invoiceC(16), invoiceC(17), invoiceC(18)];
  });

  const EXPECTED = { completados: 1, iguales: 1, noImportados: 1, nuevos: 5 };

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con --json sin --confirmar dice lo que haría, y es lo que después hace', async () => {
    const before = base();
    const preview = await importJson(vouchers);

    expect(countsOf(preview)).toEqual(EXPECTED);
    expect(preview).toMatchObject({ importado: false, periodo: { desde: '2026-09-30', hasta: '2026-10-31' } });
    expect(base()).toEqual(before);
    expect(await importAll(vouchers)).toEqual({ ...preview, importado: true });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('sin terminal muestra lo mismo en texto, no guarda y dice cómo hacerlo', async () => {
    const before = base();
    const result = await importar(vouchers);
    const text = seen(result);

    expect(result.code).toBe(0);
    expect(text).toMatch(/\b5\b[^\d]*nuevos|nuevos[^\d]*\b5\b/i);
    expect(text).toContain('30/09/2026');
    expect(text).toContain('31/10/2026');
    expect(text).toContain('--confirmar');
    expect(confirm).not.toHaveBeenCalled();
    expect(base()).toEqual(before);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('en una terminal pregunta con la base sin tocar, y con Sí importa', async () => {
    const before = base();
    let whenAsked: unknown;

    answering(true, () => {
      whenAsked = base();
    });

    const result = await importar(vouchers);

    expect(whenAsked).toEqual(before);
    expect(result.code).toBe(0);
    // El que no se importó, con su línea: 1 es el encabezado.
    expect(seen(result)).toMatch(/l[íi]nea 6\b/i);
    expect((await saved()).size).toBe(7);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['No', false],
    ['Ctrl+C', CTRL_C],
  ])('con %s no guarda nada', async (_name, answer) => {
    const before = base();

    answering(answer);
    await importar(vouchers);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(base()).toEqual(before);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con --confirmar no pregunta, aunque haya una terminal', async () => {
    answering(false);
    expect((await importar(vouchers, '--confirmar')).code).toBe(0);
    expect(confirm).not.toHaveBeenCalled();
    expect((await saved()).size).toBe(7);
  });
});

describe('el archivo no es', () => {
  const FILES: ReadonlyArray<readonly [name: string, path: () => string, says: RegExp]> = [
    ['un ZIP', () => csvFile(Buffer.from('PK\u0003\u0004emitidos.csv'), 'comprobantes.zip'), /descompr|extra/i],
    ['un ZIP con nombre de CSV', () => csvFile(Buffer.from('PK\u0003\u0004emitidos.csv')), /descompr|extra/i],
    ['un Excel', () => csvFile(Buffer.from('PK\u0003\u0004[Content_Types].xml'), 'emitidos.xlsx'), /CSV/],
    ['el de recibidos', () => csvFile(receivedCsv(vouchers)), /emitidos/i],
    ['uno vacío', () => csvFile(''), /vac[ií]o/i],
    ['uno que no está', () => join(location().dataDirectory, 'no-esta.csv'), /no-esta\.csv/],
    [
      'una carpeta',
      () => {
        const folder = join(location().dataDirectory, 'mis-descargas');

        mkdirSync(folder);

        return folder;
      },
      /carpeta/i,
    ],
    ['otro CSV', () => csvFile('nombre;saldo\nAna;100\n'), /emitidos/i],
  ];

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(FILES)('%s: dice qué hacer y no toca nada', async (_name, path, says) => {
    const { codigo, texto } = errorOf(await run('comprobantes', 'importar', path(), '--confirmar', '--json'));

    expect(codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(texto).toMatch(says);
    expect(base()).toBeNull();
    expect(arca().requests).toEqual([]);
  });
});

describe('solo producción', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['con --testing', 'produccion', ['--testing']],
    ['con la config en testing y sin escribir el entorno', 'testing', []],
  ])('%s: lo explica y no guarda en ninguno', async (_name, entornoPorDefecto, flags) => {
    writeConfig({ entornoPorDefecto });
    vouchers.forEach((voucher) => arcaHas(voucher));

    const { codigo, texto } = errorOf(await importar(vouchers, '--confirmar', '--json', ...flags));

    expect(codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(texto).toMatch(/producci[oó]n/i);
    expect([base(), base('testing')]).toEqual([null, null]);
    expect(arca().requests).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con la config en testing y --produccion, importa', async () => {
    writeConfig({ entornoPorDefecto: 'testing' });
    vouchers.forEach((voucher) => arcaHas(voucher));

    expect(await importJson(issuedCsv(vouchers), '--confirmar', '--produccion')).toMatchObject({ importado: true });
    expect((await saved()).size).toBe(3);
  });
});
