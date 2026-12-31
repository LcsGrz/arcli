import { writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../../modules/local-data/local-data-error';
import type { VoucherRecordStore } from '../../../modules/vouchers/voucher-record-store';
import { expectNothingLost } from '../../../testing/database-snapshot';
import { type CsvVoucher, invoiceA } from '../../../testing/issued-csv';

import {
  arcaHas,
  base,
  countsOf,
  emitted,
  errorOf,
  importAll,
  importar,
  importJson,
  invoiceC,
  nextCae,
  saved,
  store,
  vouchersFile,
} from './comprobantes.importar.fixture';
import { answering, queries, run, usePendingCommands, writeConfig } from './pendientes.fixture';

/**
 * `arcli comprobantes importar`: qué queda guardado. Lo que no puede pasar es cambiar un dato que ya estaba, así que se
 * compara la base antes y después. De quién es el archivo y qué se pregunta, en comprobantes.importar.confirmar.test.ts.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

/** Si está, `comprobantes.db` es esta. */
const data = vi.hoisted(() => ({ records: undefined as undefined | VoucherRecordStore }));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: Parameters<typeof actual.openSqliteVoucherRecordStore>[0]) =>
      data.records ?? actual.openSqliteVoucherRecordStore(options),
  };
});

usePendingCommands();

/** Ya guardado de este CUIT y también en el archivo: alcanza para saber de quién es, sin ir a ARCA. */
let mine: CsvVoucher;

beforeEach(async () => {
  data.records = undefined;
  writeConfig({ entornoPorDefecto: 'produccion' });
  mine = invoiceC(1, { receptorNombre: 'CLIENTE DE PRUEBA' });
  await store().save(emitted(mine, { receptorNombre: 'CLIENTE DE PRUEBA' }));
});

describe('uno nuevo', () => {
  it('los A sujetos a retención se importan como los A: con el neto y el IVA', async () => {
    const vouchers = [51, 52, 53, 54].map((tipo) => invoiceA({ cae: nextCae(), numero: 7, tipo }));

    expect(await importAll([mine, ...vouchers])).toMatchObject({ noImportados: [], nuevos: 4 });

    const records = [...(await saved()).values()].filter(({ tipo }) => tipo > 50);

    expect(records.map(({ tipo }) => tipo).toSorted()).toEqual([51, 52, 53, 54]);
    expect(records.every(({ ivaCentavos, netoCentavos }) => Boolean(ivaCentavos && netoCentavos))).toBe(true);
  });

  it('se guarda como importado y sin el detalle completo; el neto y el IVA de una C, vacíos', async () => {
    const [a, c, note] = [invoiceA({ cae: nextCae(), numero: 7 }), invoiceC(12), invoiceC(2, { tipo: 13 })];

    expect(await importAll([mine, a, c, note])).toMatchObject({
      completados: 0,
      iguales: 1,
      importado: true,
      noImportados: [],
      nuevos: 3,
    });

    const records = await saved();
    const imported = { fuente: 'importado', moneda: 'PES', puntoVenta: 3, servicio: 'wsfe' };

    expect(records.size).toBe(4);
    expect(records.get(a.cae)).toMatchObject({
      ...imported,
      ivaCentavos: 21_000,
      netoCentavos: 100_000,
      numero: 7,
      receptorNombre: 'CLIENTE DE PRUEBA SA',
      tipo: 1,
      totalCentavos: 121_000,
    });

    const rows = base()?.comprobantes ?? [];

    expect(rows.find(({ cae }) => cae === a.cae)).toMatchObject({ detalle_completo: 0 });

    for (const { cae } of [c, note]) {
      expect(rows.find((row) => row.cae === cae)).toMatchObject({
        detalle_completo: 0,
        fuente: 'importado',
        iva_centavos: null,
        neto_centavos: null,
        receptor_nombre: null,
        total_centavos: 100_000,
      });
    }
  });
});

it.each(['exento', 'noGravado'])('una E nueva con todo en %s queda solo con el total', async (column) => {
  const voucher = invoiceC(5, { [column]: 100_000, tipo: 19 });

  expect(await importAll([mine, voucher])).toMatchObject({ nuevos: 1 });

  const saved = base();

  expect(saved?.comprobantes?.find(({ cae }) => cae === voucher.cae)).toMatchObject({
    detalle_completo: 0,
    exento_centavos: null,
    iva_centavos: null,
    neto_centavos: null,
    no_gravado_centavos: null,
    total_centavos: 100_000,
    tributos_centavos: null,
  });
  expect(saved?.alicuotas_iva?.filter(({ cae }) => cae === voucher.cae)).toEqual([]);
});

describe('uno que ya estaba', () => {
  it('se llena lo que tenía vacío, y nada más', async () => {
    const mineToo = invoiceC(2);

    await store().save(emitted(mineToo, { descripcion: 'Clases de octubre' }));

    const before = base();

    expect(countsOf(await importAll([{ ...mineToo, receptorNombre: 'NOMBRE DEL ARCHIVO' }]))).toEqual({
      completados: 1,
      iguales: 0,
      noImportados: 0,
      nuevos: 0,
    });
    expectNothingLost(before, base());
    expect((await saved()).get(mineToo.cae)).toMatchObject({
      descripcion: 'Clases de octubre',
      detalleCompleto: true,
      fuente: 'emitido',
      netoCentavos: 100_000,
      receptorNombre: 'NOMBRE DEL ARCHIVO',
    });
  });

  it.each(['emitido', 'arca', 'importado'])('de fuente %s, el archivo no cambia lo que dice', async (fuente) => {
    const other = invoiceC(2);

    await store().save(emitted(other, { fuente, receptorNombre: 'EL DE SIEMPRE' }));

    const before = base();

    await importAll([
      {
        ...other,
        cotizacion: '2',
        fecha: '2026-10-20',
        iva: 100,
        neto: 900,
        receptorNombre: 'OTRO NOMBRE',
        receptorNumero: '30712345671',
        receptorTipo: 80,
        total: 1000,
      },
    ]);
    expectNothingLost(before, base());
  });

  it('con otro total u otra fecha queda lo guardado, cuenta como igual y lo avisa', async () => {
    const before = base();
    const result = await importAll([{ ...mine, total: mine.total + 100 }]);

    expect(result).toMatchObject({ avisos: [expect.stringContaining('Línea 2')], iguales: 1, noImportados: [] });
    expect(base()).toEqual(before);
  });

  it.each([
    ['otro total', { total: 100_100 }],
    ['otra fecha', { fecha: '2026-10-20' }],
  ])('con %s no se completa nada de esa fila, aunque le falte algo', async (_name, changes) => {
    const other = invoiceC(2);

    await store().save(emitted(other));

    const before = base();
    const result = await importAll([{ ...other, receptorNombre: 'NOMBRE DEL ARCHIVO', ...changes }]);

    expect(result).toMatchObject({ avisos: [expect.stringContaining('Línea 2')], completados: 0, iguales: 1 });
    expect(base()).toEqual(before);
  });

  it('importar dos veces: la segunda no toca la base', async () => {
    const vouchers = [mine, invoiceA({ cae: nextCae(), numero: 7 }), invoiceC(12), invoiceC(13, { moneda: 'USD' })];

    expect(countsOf(await importAll(vouchers))).toEqual({ completados: 0, iguales: 1, noImportados: 1, nuevos: 2 });

    const before = base();

    vi.setSystemTime(new Date('2026-11-20T15:00:00.000Z'));

    expect(countsOf(await importAll(vouchers))).toEqual({ completados: 0, iguales: 3, noImportados: 1, nuevos: 0 });
    expect(base()).toEqual(before);
  });
});

describe('lo que no se importa', () => {
  const good = () => invoiceC(50);

  it.each<readonly [string, string, () => Partial<CsvVoucher>]>([
    ['en otra moneda', 'moneda-extranjera', () => ({ cotizacion: '1450,5', moneda: 'USD' })],
    ['un número guardado con otro CAE', 'otro-cae', () => ({ numero: 1 })],
    ['un CAE guardado con otro número', 'cae-en-otro-numero', () => ({ cae: mine.cae })],
    ['de un tipo que ARCLI no conoce', 'tipo-desconocido', () => ({ tipo: 55 })],
    ['un rango de números', 'rango', () => ({ numeroHasta: 25 })],
    ['una fila que no se puede leer', 'ilegible', () => ({ fecha: '2026-02-30' })],
  ])('%s: no toca la base, lo dice con su línea y los demás entran', async (_name, motivo, changes) => {
    const [first, last] = [good(), invoiceC(51)];
    const before = base();
    const result = await importAll([mine, first, invoiceC(20, changes()), last]);

    expect(result.noImportados).toMatchObject([{ linea: 4, motivo }]);
    expect(result).toMatchObject({ importado: true, nuevos: 2 });
    expectNothingLost(before, base());
    expect([...(await saved()).keys()].toSorted()).toEqual([mine.cae, first.cae, last.cae].toSorted());
  });

  it('un CAE que otro reemplazó no vuelve a valer', async () => {
    const [old, current] = [invoiceC(2), invoiceC(2)];

    await store().save(emitted(old));
    await store().save(emitted(current, { fuente: 'arca' }));

    const before = base();

    expect((await importAll([mine, old])).noImportados).toMatchObject([{ linea: 3, motivo: 'otro-cae' }]);
    expect(base()).toEqual(before);
  });

  it('el archivo trae dos CAE para el mismo número: ninguno reemplaza al otro', async () => {
    const first = invoiceC(2);

    expect(await importAll([mine, first, invoiceC(2)])).toMatchObject({
      noImportados: [{ linea: 4, motivo: 'otro-cae' }],
      nuevos: 1,
    });

    const rows = base()?.comprobantes ?? [];

    expect(rows.some(({ cae }) => cae === first.cae)).toBe(true);

    expect(rows.filter(({ reemplazado_por }) => reemplazado_por !== null)).toEqual([]);
    expect(rows.filter(({ numero }) => numero === 2).length).toBeLessThanOrEqual(1);
  });

  it('el archivo trae un código en varios números: puede ser un CAEA y no se guarda ninguno', async () => {
    const cae = nextCae();
    // El tercero no se importa por otra cosa, pero dice que el código se repite.
    const [first, second] = [invoiceC(20, { cae }), invoiceC(22, { cae: nextCae() })];
    const before = base();
    const result = await importAll([
      mine,
      first,
      invoiceC(21, { cae }),
      second,
      invoiceC(23, { cae: second.cae, moneda: 'USD' }),
    ]);

    expect(result.noImportados).toEqual([
      { comando: null, comprobante: 'Factura C 00003-00000020', linea: 3, motivo: 'codigo-repetido' },
      { comando: null, comprobante: 'Factura C 00003-00000021', linea: 4, motivo: 'codigo-repetido' },
      { comando: null, comprobante: 'Factura C 00003-00000022', linea: 5, motivo: 'codigo-repetido' },
      expect.objectContaining({ linea: 6, motivo: 'moneda-extranjera' }),
    ]);
    expect(base()).toEqual(before);
  });

  it('el archivo trae la misma fila dos veces: se guarda una', async () => {
    const twice = invoiceC(2);

    expect(await importAll([mine, twice, twice])).toMatchObject({ nuevos: 1 });
    expect((await saved()).size).toBe(2);
  });
});

describe('en moneda extranjera: el archivo trae los importes en pesos', () => {
  const dollarsOf = (changes: Partial<CsvVoucher> = {}) =>
    invoiceC(20, { cotizacion: '1450,5', fecha: '2026-10-09', moneda: 'USD', total: 145_050_00, ...changes });
  /** Como la guardó ARCLI: en dólares, con otro total que el del archivo. */
  const savedInDollars = (voucher: CsvVoucher, changes: Parameters<typeof emitted>[1] = {}) =>
    store().save(
      emitted(voucher, {
        cotizacion: '1450.500000',
        moneda: 'DOL',
        netoCentavos: 10_000,
        totalCentavos: 10_000,
        ...changes,
      }),
    );

  it.each([
    ['una C', {}, {}],
    ['una E', { tipo: 19 }, { servicio: 'wsfex' as const }],
  ])('%s ya guardada cuenta en "Ya estaban", en la vista previa y al importar, sin tocarla', async (_name, csv, db) => {
    const dollars = dollarsOf(csv);

    await savedInDollars(dollars, db);

    const before = base();
    const expected = {
      archivo: 'emitidos',
      avisos: [],
      completados: 0,
      iguales: 1,
      importado: false,
      noImportados: [],
      nuevos: 0,
      periodo: { desde: '2026-10-09', hasta: '2026-10-09' },
    };

    expect(await importJson([dollars])).toEqual(expected);
    // Con `--confirmar`, `importado` es `true` también si ya estaban todos.
    expect(await importAll([dollars])).toEqual({ ...expected, importado: true });
    expect(base()).toEqual(before);

    // Con una nueva sí se escribe: la de dólares queda igual.
    const mixed = await importAll([dollars, invoiceC(2)]);

    expect(countsOf(mixed)).toEqual({ completados: 0, iguales: 1, noImportados: 0, nuevos: 1 });
    expectNothingLost(before, base());
    expect((await saved()).get(dollars.cae)).toMatchObject({ moneda: 'DOL', totalCentavos: 10_000 });
  });

  it('en texto no dice que falta', async () => {
    const dollars = dollarsOf();

    await savedInDollars(dollars);

    const { stdout } = await importar([dollars]);

    expect(stdout).toMatch(/Ya estaban\s+1/);
    expect(stdout).not.toContain('arcli consultar');
  });

  it('una que no está guardada sigue sin importarse, con su comando', async () => {
    expect((await importAll([mine, dollarsOf()])).noImportados).toEqual([
      {
        comando: 'arcli consultar fc 20 --pv 3 --arca',
        comprobante: 'Factura C 00003-00000020',
        linea: 3,
        motivo: 'moneda-extranjera',
      },
    ]);
  });

  it.each([
    ['otro número', { numero: 21 }],
    ['otro punto de venta', { puntoVenta: 4 }],
    ['otro tipo', { tipo: 13 }],
  ])('su CAE ya está con %s: es el mismo conflicto que en pesos', async (_name, changes) => {
    const dollars = dollarsOf();

    await savedInDollars({ ...dollars, ...changes });

    const before = base();

    expect((await importAll([mine, dollars])).noImportados).toMatchObject([{ linea: 3, motivo: 'cae-en-otro-numero' }]);
    expect(base()).toEqual(before);
  });

  it('su CAE lo reemplazó otro: no cuenta como guardada', async () => {
    const [old, current] = [dollarsOf(), dollarsOf()];

    await savedInDollars(old);
    await savedInDollars(current, { fuente: 'arca' });

    expect((await importAll([mine, old])).noImportados).toMatchObject([{ linea: 3, motivo: 'otro-cae' }]);
  });
});

describe('el comando que trae de ARCA lo que no se importó', () => {
  /** Lo corre tal cual, y tiene que ir a ARCA: contestar con lo guardado no lo trae. */
  async function runSuggested(comando: string | null | undefined) {
    expect(comando).toMatch(/^arcli consultar /);
    expect(queries()).toHaveLength(0);

    const result = await run(...String(comando).split(' ').slice(1), '--json');

    expect(result.code, result.stderr).toBe(0);
    expect(queries()).toHaveLength(1);
  }

  it('en dólares: queda guardado en dólares', async () => {
    const dollars = invoiceC(20, { moneda: 'USD', puntoVenta: 4, tipo: 6, total: 145_050_00 });

    arcaHas(dollars, { ImpNeto: 100, ImpTotal: 100, MonCotiz: 1450.5, MonId: 'DOL' });

    const { noImportados } = await importAll([mine, dollars]);

    await runSuggested(noImportados[0]?.comando);
    expect((await saved()).get(dollars.cae)).toMatchObject({ moneda: 'DOL', tipo: 6, totalCentavos: 10_000 });
  });

  it('otro CAE: lo guardado está completo, y aun así va a ARCA', async () => {
    const other = invoiceC(1);

    arcaHas(other);

    const { noImportados } = await importAll([mine, other]);

    await runSuggested(noImportados[0]?.comando);
  });

  it('con la config en testing, va a producción', async () => {
    writeConfig({ entornoPorDefecto: 'testing' });

    const dollars = invoiceC(20, { moneda: 'USD' });

    arcaHas(dollars, { MonCotiz: 1450.5, MonId: 'DOL' });

    const { noImportados } = await importJson([mine, dollars], '--confirmar', '--produccion');

    await runSuggested(noImportados[0]?.comando);
    expect((await saved()).has(dollars.cae)).toBe(true);
    expect(base('testing')).toBeNull();
  });

  it('un tipo que ARCLI no conoce no tiene comando', async () => {
    const { noImportados } = await importAll([mine, invoiceC(20, { tipo: 55 })]);

    expect(noImportados).toMatchObject([{ comando: null }]);
  });
});

describe('todo o nada', () => {
  it('si uno falla al guardarse, no queda ninguno', async () => {
    const database = new DatabaseSync(vouchersFile());

    database.exec(`CREATE TRIGGER falla BEFORE INSERT ON comprobantes WHEN NEW.numero = 12
      BEGIN SELECT RAISE(ABORT, 'falla de prueba'); END`);
    database.close();

    const before = base();
    const result = await importar([mine, invoiceC(11), invoiceC(12), invoiceC(13)], '--confirmar', '--json');

    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe('');
    expect(base()).toEqual(before);
  });

  it('mientras se preguntaba, otro ARCLI guardó ese número con otro CAE: vale el suyo', async () => {
    const [mineToo, theirs] = [invoiceC(2), invoiceC(2)];

    answering(true, () => store().save(emitted(theirs)));
    await importar([mine, mineToo]);

    const rows = base()?.comprobantes ?? [];

    expect(rows.find(({ cae }) => cae === theirs.cae)).toMatchObject({ reemplazado_por: null });
    expect(rows.some(({ cae }) => cae === mineToo.cae)).toBe(false);
  });

  it('con la base tomada por otro ARCLI, el error de siempre', async () => {
    data.records = new Proxy({} as VoucherRecordStore, {
      get: () => () => Promise.reject(new LocalDataError('locked', 'base tomada de prueba')),
    });

    expect(errorOf(await importar([mine, invoiceC(2)], '--confirmar', '--json')).codigo).toBe('LOCAL_DATA_ERROR');
  });

  it('con la base dañada, el error de siempre y sin empezar otra vacía', async () => {
    writeFileSync(vouchersFile(), 'esto no es una base de SQLite'.repeat(200));

    expect(errorOf(await importar([mine, invoiceC(2)], '--confirmar', '--json')).codigo).toBe('LOCAL_DATA_ERROR');
    expect(() => base()).toThrow(/not a database/);
  });
});
