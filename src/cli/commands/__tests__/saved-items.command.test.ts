import { existsSync, rmSync, truncateSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EXPORT_VOUCHER_KINDS } from '../../../modules/catalog/export-kinds';
import { isNote, VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import { itemData } from '../../../modules/items/__tests__/items.fixtures';
import type { ItemData, ItemStore, StoredItem } from '../../../modules/items/item-store';
import { openSqliteItemStore } from '../../../services/data';
import { databaseSnapshot } from '../../../testing/database-snapshot';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { answerAssociated, CLIENT_CUIT, rejectWsfe } from '../../__tests__/clock.fixture';
import { argsForKind } from '../../__tests__/voucher-args.fixture';

import {
  capturePdfData,
  expectNothingSentToArca,
  failure,
  failureText,
  type Json,
  json,
  sdk,
  useSavedClientFixture,
  warningsOf,
  wsfeSent,
  wsfexSent,
} from './saved-client.fixture';

/*
 * Facturar con ítems guardados (`--item "@remera|2"`, `{ "item": "remera", "cantidad": 2 }`) por el programa entero: el
 * mismo comprobante que con el ítem escrito, en cada familia y por cada entrada, y lo que corta antes de ARCA.
 */

/** `touch` de los ítems, que falla si el test lo pide, y cuántas veces se escribió. */
const items = vi.hoisted(() => ({ failing: false, touched: [] as Array<readonly string[]> }));

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteItemStore: (options: Parameters<typeof actual.openSqliteItemStore>[0]): ItemStore => {
      const store = actual.openSqliteItemStore(options);

      return {
        ...store,
        touch: (ids) => {
          items.touched.push(ids);

          return items.failing ? Promise.reject(new Error('disk I/O error')) : store.touch(ids);
        },
      };
    },
  };
});

const fixture = useSavedClientFixture();
const { run } = fixture;

const EMIT = ['--emitir', '--json'];
const SERVICES = ['--cs', '--cfinal'];
const MONTH = ['--periodo-desde', '01/10/2026', '--periodo-hasta', '31/10/2026'];
const EXPORT = ['--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '1 Main St', '--pais-destino', '212'];

const store = () =>
  openSqliteItemStore({
    clock: { now: () => new Date('2026-11-20T15:00:00.000Z') },
    cuit: PROFILE_CUIT,
    dataDirectory: fixture.profile.configDirectory,
    version: '0.0.0-test',
  });

async function seedItems(...list: ReadonlyArray<Partial<ItemData>>): Promise<StoredItem[]> {
  items.failing = false;
  items.touched.length = 0;

  const saved: StoredItem[] = [];

  for (const data of list) {
    saved.push(await store().create(itemData(data)));
  }

  return saved;
}

const REMERA = { alias: 'remera', codigo: 'REM-1', precio: 500_000 };
const YERBA = { alias: 'yerba', descripcion: 'Yerba suelta', precio: 100_000.5, unidad: 'kg' };

const WRITTEN = ['--item', 'REM-1|Remera lisa|2|500000|unidad', '--item', 'Yerba suelta|1,5|100.000,50|kg'];
const SAVED = ['--item', '@remera|2', '--item', '@Yerba SUELTA|1,5'];
const SAVED_JSON = [
  { cantidad: 2, item: 'remera' },
  { cantidad: 1.5, item: '@yerba' },
];
const WRITTEN_JSON = [
  { cantidad: 2, codigo: 'REM-1', descripcion: 'Remera lisa', precioUnitario: 500_000 },
  { cantidad: 1.5, descripcion: 'Yerba suelta', precioUnitario: 100_000.5, unidad: 'kg' },
];

/** Lo que cambia entre dos corridas del mismo comprobante: ids, momentos y el lote. */
const VOLATILE = /(^id$|_id$|_el$|^lote)/;

/** Lo guardado de los comprobantes, sin lo que cambia en cada corrida. */
function savedVouchers(): unknown {
  const { comprobantes = [], items: rows = [] } = databaseSnapshot(fixture.vouchersFile()) ?? {};
  const stable = (row: Readonly<Record<string, unknown>>) =>
    Object.fromEntries(Object.entries(row).filter(([column]) => !VOLATILE.test(column)));

  return { comprobantes: comprobantes.map(stable), items: rows.map(stable) };
}

/** Lo que recibió ARCA, el PDF y lo guardado, con el ítem escrito y con el guardado, cada uno desde una base vacía. */
async function bothWays(written: readonly string[], saved: readonly string[], sent: () => readonly Json[]) {
  const drawn = capturePdfData(fixture, { moneda: 'PES' });
  const outcome = async (args: readonly string[]) => {
    const [requests, pdfs] = [sent().length, drawn().length];

    for (const suffix of ['', '-shm', '-wal']) rmSync(`${fixture.vouchersFile()}${suffix}`, { force: true });

    const output = json<Json | Json[]>(await run(...args, ...EMIT));

    return {
      keys: [output].flat().map((voucher) => Object.keys(voucher)),
      pdfs: drawn().slice(pdfs),
      requests: sent().slice(requests),
      vouchers: savedVouchers(),
    };
  };
  const expected = await outcome(written);

  expect(expected.requests.length).toBeGreaterThan(0);
  expect(expected.pdfs).toHaveLength(expected.requests.length);

  return { actual: await outcome(saved), expected };
}

type Family = readonly [name: string, args: readonly string[], sent: () => readonly Json[]];

/** Todas: las notas de A, B y C por período, y las FCE, que no pueden, sobre una factura. */
const FAMILIES: readonly Family[] = [
  ...Object.values(VOUCHER_KIND_MAP).map((kind): Family => {
    const args = argsForKind(kind, CLIENT_CUIT).filter((arg) => arg !== '-m' && arg !== '1000000');

    return isNote(kind) && !kind.isElectronicCredit
      ? [`${kind.shortcut} por período`, [...args.slice(0, args.indexOf('--ac')), ...MONTH], wsfeSent]
      : [kind.shortcut, args, wsfeSent];
  }),
  ...EXPORT_VOUCHER_KINDS.map(({ shortcut }): Family => [
    shortcut,
    [shortcut, ...EXPORT, '--moneda', 'PES', '--tipo-expo', '4', '--idioma', '1'],
    wsfexSent,
  ]),
];

beforeEach(() => {
  answerAssociated({ DocNro: CLIENT_CUIT, DocTipo: 80, ImpNeto: 9_000_000, ImpTotal: 9_000_000 });
  sdk.wsfex.getParamUMed.mockResolvedValue({
    FEXGetPARAM_UMedResult: {
      FEXResultGet: {
        ClsFEXResponse_UMed: [
          { Umed_Ds: 'kilogramos', Umed_Id: 1 },
          { Umed_Ds: 'unidades', Umed_Id: 7 },
          { Umed_Ds: 'toneladas', Umed_Id: 29 },
          { Umed_Ds: 'otras unidades', Umed_Id: 98 },
        ],
      },
    },
  });
});

describe.each(FAMILIES)('%s: un ítem guardado da el mismo comprobante que escrito', (name, args, sent) => {
  it('con --item y con --cargar', async () => {
    await seedItems(REMERA, YERBA);

    const byFlag = await bothWays([...args, ...WRITTEN], [...args, ...SAVED], sent);

    expect(byFlag.actual).toEqual(byFlag.expected);

    const loading = (file: string, content: unknown) => [...args, '--cargar', fixture.writeInput(file, content)];
    const byFile = await bothWays(
      loading('escrito.json', { items: WRITTEN_JSON }),
      loading('guardado.json', { items: SAVED_JSON }),
      sent,
    );

    expect(byFile.actual).toEqual(byFile.expected);
    expect(byFile.actual.requests).toHaveLength(1);
  });

  // La E no acepta lotes.
  it.skipIf(sent === wsfexSent)(`${name}: en un lote`, async () => {
    await seedItems(REMERA, YERBA);

    const batch = (file: string, rows: readonly unknown[]) => [
      ...args,
      '--cargar',
      fixture.writeInput(
        file,
        rows.map((row) => ({ items: [row] })),
      ),
    ];
    const { actual, expected } = await bothWays(
      batch('escritos.json', WRITTEN_JSON),
      batch('guardados.json', SAVED_JSON),
      sent,
    );

    expect(actual).toEqual(expected);
    expect(actual.requests).toHaveLength(2);
    // Una escritura por comprobante.
    expect(items.touched).toHaveLength(2);
  });
});

describe('el precio escrito', () => {
  it('va solo en ese comprobante: el guardado no cambia', async () => {
    const [saved] = await seedItems(REMERA);

    json(await run('fc', '--item', '@remera|2|18000', ...SERVICES, ...EMIT));
    json(
      await run(
        ...['fc', ...SERVICES, '--cargar'],
        fixture.writeInput('a.json', { items: [{ cantidad: 1, item: 'remera', precioUnitario: 0.5 }] }),
        ...EMIT,
      ),
    );

    expect(wsfeSent().map(({ ImpTotal }) => ImpTotal)).toEqual([36_000, 0.5]);
    await expect(store().list()).resolves.toMatchObject([{ id: saved!.id, precio: 500_000 }]);
  });

  it('es el del comprobante: vale con otra moneda', async () => {
    await seedItems(REMERA);
    json(await run('fc', '--item', '@remera|2|12', '--moneda', 'USD', ...SERVICES, ...EMIT));

    expect(wsfeSent()).toEqual([expect.objectContaining({ ImpTotal: 24, MonId: 'DOL' })]);
  });
});

describe('se rechaza sin llamar a ARCA', () => {
  const TWO = [REMERA, { ...REMERA, alias: 'remera-usd', codigo: undefined, moneda: 'DOL', precio: 12 }];
  const row = (changes: object) => ({ items: [{ cantidad: 2, item: 'remera', ...changes }] });
  const NOTHING: readonly string[] = [];

  it.each<[string, readonly string[], object | undefined, RegExp]>([
    ['uno que no existe', ['--item', '@remerra|2'], undefined, /No hay ningún ítem|remerra/],
    ['uno que se repite', ['--item', '@Remera lisa|2'], undefined, /Hay 2 ítems guardados.*[\s\S]*remera-usd/],
    ['uno en otra moneda', ['--item', '@remera-usd|2'], undefined, /dólares|USD/i],
    [
      'uno en pesos en un comprobante en dólares',
      ['--item', '@remera|2', '--moneda', 'USD'],
      undefined,
      /@remera\|2\|/,
    ],
    ['sin cantidad', ['--item', '@remera'], undefined, /"@item\|cantidad"/],
    ['con la cantidad vacía', ['--item', '@remera| '], undefined, /"@item\|cantidad"/],
    ['con el precio vacío', ['--item', '@remera|2|'], undefined, /"@item\|cantidad"/],
    ['con más de tres partes', ['--item', '@remera|2|18000|kg'], undefined, /"@item\|cantidad"/],
    ['sin nombre', ['--item', '@|2'], undefined, /"@item\|cantidad"/],
    ['con cantidad 0', ['--item', '@remera|0'], undefined, /cantidad/],
    ['con un precio de más de dos decimales', ['--item', '@remera|1|1,555'], undefined, /2 decimales/],
    ['`item` con `descripcion`', NOTHING, row({ descripcion: 'Otra' }), /"items\[0\]" .*"descripcion"/],
    ['`item` con `unidad` y `codigo`', NOTHING, row({ codigo: 'X', unidad: 'kg' }), /"unidad" y "codigo"/],
    ['`item` sin `cantidad`', NOTHING, row({ cantidad: undefined }), /Falta "items\[0\]\.cantidad"/],
    ['`item` que no es un texto', NOTHING, row({ item: 3 }), /"items\[0\]\.item" tiene que ser un texto/],
    ['una clave mal escrita', NOTHING, { items: [{ cantidad: 2, items: 'remera' }] }, /¿quisiste decir "item"\?/],
  ])('%s', async (_name, args, file, message) => {
    await seedItems(...TWO);

    const loaded = file ? ['--cargar', fixture.writeInput('comprobante.json', file)] : [];
    const result = await run('fc', ...args, ...SERVICES, ...loaded, ...EMIT);

    expect(failureText(result)).toMatch(message);
    expect(result.code).toBe(1);
    expectNothingSentToArca();
  });

  it('en la E sin moneda van dólares: uno en pesos no entra y uno en dólares, sí', async () => {
    await seedItems(...TWO);

    expect(failureText(await run('fe', '--item', '@remera|2', ...EXPORT, ...EMIT))).toMatch(/pesos/i);
    expectNothingSentToArca();

    json(await run('fe', '--item', '@remera-usd|2', ...EXPORT, ...EMIT));
    expect(wsfexSent()).toEqual([expect.objectContaining({ Imp_total: 24, Moneda_Id: 'DOL' })]);
  });

  it('una nota E sin moneda va en la de su asociado, que recién se sabe al consultarlo: no se emite', async () => {
    await seedItems(...TWO);

    // El asociado falso está en pesos.
    const note = (ref: string) => run('nce', '--item', `@${ref}|1`, '--ar', '1', '--apv', '3', ...EMIT);

    expect(failureText(await note('remera-usd'))).toMatch(/pesos/i);
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });

  it('en un lote, dice qué comprobante es, y --revisar no corta los demás', async () => {
    await seedItems(REMERA);

    const file = fixture.writeInput('lote.json', [
      { items: [{ cantidad: 1, item: 'remera' }] },
      { items: [{ cantidad: 1, item: 'campera' }] },
    ]);
    const args = ['fc', ...SERVICES, '--cargar', file];

    expect(failureText(await run(...args, ...EMIT))).toMatch(/#2: .*campera/);
    expectNothingSentToArca();

    const review = await run(...args, '--revisar', '--json');

    expect(JSON.parse(review.stdout)).toMatchObject({
      comprobantes: [
        { errores: [], indice: 1 },
        { errores: [{ codigo: 'ITEM_NOT_FOUND' }], indice: 2 },
      ],
    });
  });
});

describe('sin `@` no se abre la base', () => {
  it('un ítem escrito, también con `@` en una descripción de --cargar', async () => {
    fixture.profile.writeConfig({
      ...fixture.profile.configWith(fixture.profile.healthy, { puntoVentaPorDefecto: 3 }),
    });
    json(await run('fc', '--item', 'Remera|1|100', ...SERVICES, ...EMIT));
    json(
      await run(
        ...['fc', ...SERVICES, '--cargar'],
        fixture.writeInput('a.json', { items: [{ cantidad: 1, descripcion: '@remera', precioUnitario: 100 }] }),
        ...EMIT,
      ),
    );

    expect(wsfeSent()).toHaveLength(2);
    expect(existsSync(fixture.clientsFile())).toBe(false);
  });
});

describe('las unidades en la E', () => {
  const emitted = async (unidad: string) => {
    await seedItems({ alias: 'x', descripcion: 'Servicio', moneda: 'DOL', precio: 10, unidad });

    const result = await run('fe', '--item', '@x|2', ...EXPORT, ...EMIT);

    json(result);

    return {
      units: wsfexSent().map(({ Items }) => (Items as { Item: Json[] }).Item[0]?.Pro_umed),
      text: warningsOf(result),
    };
  };

  it.each([
    ['hora', 98, /ARCA no tiene horas/],
    ['bolsa', 98, /ARCA no tiene "bolsa" .*el ítem "Servicio" va como "otras unidades" \(98\)/],
    ['kg', 1, undefined],
    ['tonelada', 29, undefined],
  ])('%s va como %s', async (unidad, code, warning) => {
    const { text, units } = await emitted(unidad);

    expect(units).toEqual([code]);

    if (warning) {
      expect(text).toMatch(warning);
    } else {
      expect(text).not.toMatch(/ARCA no tiene/);
    }
  });

  it('escrita a mano, una que no está sigue siendo un error', async () => {
    expect(failureText(await run('fe', '--item', 'Servicio|2|10|bolsa', ...EXPORT, ...EMIT))).toMatch(
      /La unidad "bolsa" no existe/,
    );
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });
});

describe('el último uso', () => {
  const listed = async () =>
    json<{ items: ReadonlyArray<{ alias: string; ultimoUsoEl: string | null }> }>(
      await run('items', '--json'),
    ).items.map(({ alias, ultimoUsoEl }) => [alias, ultimoUsoEl !== null]);

  it('después de emitir, arcli items lo lista primero; con una vista previa, no', async () => {
    await seedItems({ alias: 'anteojos', descripcion: 'Anteojos' }, REMERA);
    json(await run('fc', '--item', '@remera|1', ...SERVICES, '--previsualizar', '--json'));

    await expect(listed()).resolves.toEqual([
      ['anteojos', false],
      ['remera', false],
    ]);

    json(await run('fc', '--item', '@remera|1', '--item', '@remera|2', ...SERVICES, ...EMIT));

    await expect(listed()).resolves.toEqual([
      ['remera', true],
      ['anteojos', false],
    ]);
    expect(items.touched).toHaveLength(1);
  });

  it('un rechazo no lo anota', async () => {
    await seedItems(REMERA);
    sdk.wsfe.createVoucher.mockImplementation(rejectWsfe);

    expect((await run('fc', '--item', '@remera|1', ...SERVICES, ...EMIT)).code).toBe(2);
    expect(items.touched).toEqual([]);
  });

  it.each([
    ['fc', ['fc', ...SERVICES]],
    ['fe', ['fe', ...EXPORT, '--moneda', 'PES']],
  ])('%s: si no se puede anotar, la emisión no cambia y hay un aviso en stderr', async (_name, args) => {
    await seedItems(REMERA);
    items.failing = true;

    const result = await run(...args, '--item', '@remera|1', ...EMIT);

    expect(json(result)).toMatchObject({ estado: 'aprobado' });
    expect(result.stderr).toMatch(/No se pudo anotar el último uso de los ítems guardados \(disk/);
  });

  it('con la base que no se puede leer, corta antes de ARCA', async () => {
    await seedItems(REMERA);
    truncateSync(fixture.clientsFile(), 40);

    expect(failure(await run('fc', '--item', '@remera|1', ...SERVICES, ...EMIT))).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
    });
    expectNothingSentToArca();
  });
});

describe('lo emitido con un ítem guardado', () => {
  it('no cambia si después se edita o se elimina el ítem', async () => {
    await seedItems(REMERA);
    json(await run('fc', '--item', '@remera|2', ...SERVICES, ...EMIT));

    const before = savedVouchers();

    json(await run('items', 'editar', 'remera', '--precio', '999', '--descripcion', 'Otra', '--json'));
    json(await run('items', 'eliminar', 'remera', '--confirmar', '--json'));

    expect(before).toMatchObject({ items: [{ descripcion: 'Remera lisa' }] });
    expect(savedVouchers()).toEqual(before);
  });

  it('una E que quedó pendiente se reintenta con su unidad, aunque ARCA no la tenga', async () => {
    await seedItems({ alias: 'x', descripcion: 'Servicio', moneda: 'DOL', precio: 10, unidad: 'bolsa' });
    sdk.wsfex.getLastCmp.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.1:443'));

    const down = await run('fe', '--item', '@x|2', ...EXPORT, '--dejar-pendiente', ...EMIT);
    const { pendiente } = failure(down).detalles as { pendiente: string };

    // Eliminado entre medio: el pendiente ya tiene el ítem completo.
    json(await run('items', 'eliminar', 'x', '--confirmar', '--json'));
    await run('pendientes', 'reintentar', pendiente, '--emitir', '--json');

    expect(wsfexSent()).toMatchObject([{ Items: { Item: [{ Pro_ds: 'Servicio', Pro_umed: 98 }] } }]);
  });

  describe('una nota E sin moneda, con ARCA caída al leer su asociado, que dice la moneda', () => {
    const HOUR = { alias: 'hora', descripcion: 'Consultoría', moneda: 'DOL', precio: 60 };
    const NOTE = ['nce', '--ar', '1', '--apv', '3', '--dejar-pendiente', ...EMIT];
    const pendings = async () =>
      json<{ pendientes: ReadonlyArray<{ id: string }> }>(await run('pendientes', '--json')).pendientes;

    /** El asociado, en `currency`; la primera consulta falla. */
    async function arcaDownOnce(currency: string) {
      const answer = (await sdk.wsfex.getCmp()) as { FEXGetCMPResult: { FEXResultGet: Json } };
      const { FEXResultGet: voucher } = answer.FEXGetCMPResult;

      sdk.wsfex.getCmp.mockResolvedValue({
        FEXGetCMPResult: {
          ...answer.FEXGetCMPResult,
          FEXResultGet: { ...voucher, Moneda_ctz: currency === 'PES' ? 1 : 1000, Moneda_Id: currency },
        },
      });
      sdk.wsfex.getCmp.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.1:443'));
    }

    it.each([[[]], [['--moneda', '']]])(
      'con el precio guardado no queda pendiente, y dice qué hacer (%j)',
      async (currency) => {
        await seedItems(HOUR);
        await arcaDownOnce('PES');

        const down = failure(await run(...NOTE, '--item', '@hora|1', ...currency));

        expect(down.sugerencia).toMatch(/No quedó pendiente: .*"Consultoría".*USD.*`--moneda`.*"@hora\|1\|<precio>"/);
        await expect(pendings()).resolves.toEqual([]);
        expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
      },
    );

    it.each<[string, readonly string[], string, Json]>([
      ['con --moneda', ['--item', '@hora|1', '--moneda', 'USD'], 'DOL', { Imp_total: 60, Moneda_Id: 'DOL' }],
      ['con el precio escrito', ['--item', '@hora|1|900'], 'PES', { Imp_total: 900, Moneda_Id: 'PES' }],
    ])('%s queda, y al reintentar emite lo correcto', async (_name, args, currency, expected) => {
      await seedItems(HOUR);
      await arcaDownOnce(currency);

      const { pendiente } = failure(await run(...NOTE, ...args)).detalles as { pendiente: string };

      expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
      await run('pendientes', 'reintentar', pendiente, '--emitir', '--json');

      expect(wsfexSent()).toEqual([expect.objectContaining(expected)]);
    });
  });
});
