import { existsSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { openSqliteItemStore } from '../../../services/data';
import { testFolder } from '../../__tests__/config-keys.fixture';
import { confirm } from '../../interactive/prompts';

import {
  asTerminal,
  clientsFile,
  CUIT,
  failure,
  ISO,
  json,
  plain,
  run,
  useClientsCommandFixture,
} from './clientes.fixture';

/* `arcli items` por el programa entero, con la base de verdad en una carpeta de config por test. */

vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

useClientsCommandFixture();

beforeEach(() => {
  vi.mocked(confirm).mockReset();
});

const add = (...args: readonly string[]) => run('items', 'agregar', ...args);

/** Dos en pesos, uno con alias y otro por kg, y uno en dólares. */
async function seedItems(): Promise<void> {
  json(await add('Remera lisa', '--precio', '15000', '--alias', 'remera', '--json'));
  json(await add('Yerba suelta', '--precio', '4.500,50', '--unidad', 'kg', '--codigo', 'YER-1', '--json'));
  json(await add('Consultoría', '--precio', '60', '--moneda', 'USD', '--unidad', 'hora', '--json'));
}

const savedPrices = async () =>
  Object.fromEntries(
    json<{ items: ReadonlyArray<{ descripcion: string; precio: number }> }>(await run('items', '--json')).items.map(
      ({ descripcion, precio }) => [descripcion, precio],
    ),
  );

const PRICES = { Consultoría: 60, 'Remera lisa': 15000, 'Yerba suelta': 4500.5 };

describe('arcli items: agregar, listar, buscar y ver', () => {
  it('sin ninguno, dice cómo agregar el primero y no crea la base', async () => {
    expect(plain((await run('items')).stdout)).toContain('Todavía no guardaste ítems. Agregá uno con');
    expect(json(await run('items', '--json'))).toEqual({ items: [] });
    expect(existsSync(clientsFile())).toBe(false);
  });

  it('agregar --json: todas las claves siempre, con pesos y unidad por defecto', async () => {
    const ISO_TEXT = expect.stringMatching(ISO) as string;

    expect(json(await add('Remera lisa', '--precio', '15.000', '--json'))).toEqual({
      actualizadoEl: ISO_TEXT,
      alias: null,
      avisos: [],
      codigo: null,
      creadoEl: ISO_TEXT,
      descripcion: 'Remera lisa',
      id: expect.any(String) as string,
      moneda: 'PES',
      precio: 15000,
      ultimoUsoEl: null,
      unidad: 'unidad',
    });
  });

  it('la lista muestra precio, unidad y moneda, y busca por descripción, alias o código', async () => {
    await seedItems();

    const shown = plain((await run('items')).stdout);

    expect(shown).toContain('remera Remera lisa $ 15.000');
    expect(shown).toContain('Yerba suelta $ 4.500,50 por kg Código YER-1');
    expect(shown).toMatch(/Consultoría 60 USD por hora/);
    expect(shown).toContain('3 ítems');

    const found = plain((await run('items', 'yer-1')).stdout);

    expect(found).toContain('Yerba suelta');
    expect(found).not.toContain('Remera');
    expect(plain((await run('items', 'gorra')).stdout)).toContain('Ningún ítem guardado coincide con "gorra"');
  });

  it('ver muestra la ficha; el --json es el del ítem', async () => {
    await seedItems();

    expect(plain((await run('items', 'ver', 'yerba suelta')).stdout)).toMatch(
      /Precio \$ 4\.500,50 Unidad kg Moneda .*Código YER-1/,
    );
    expect(json(await run('items', 'ver', 'REMERA', '--json'))).toMatchObject({ alias: 'remera', precio: 15000 });
    expect(failure(await run('items', 'ver', 'remer'))).toMatchObject({
      codigo: 'ITEM_NOT_FOUND',
      sugerencia: 'Parecidos: Remera lisa (remera).',
    });
  });

  it('una unidad común se guarda y se muestra por su singular, también al editar', async () => {
    json(await add('Consultoría', '--precio', '60', '--unidad', 'hs', '--json'));

    expect(plain((await run('items')).stdout)).toContain('Consultoría $ 60 por hora');
    expect(plain((await run('items', 'ver', 'consultoria')).stdout)).toContain('Unidad hora');
    expect(json(await run('items', 'editar', 'consultoria', '--unidad', 'kilos', '--json'))).toMatchObject({
      unidad: 'kg',
    });
    json(await run('items', 'editar', 'consultoria', '--unidad', 'unidades', '--json'));
    expect(plain((await run('items')).stdout)).not.toContain('por');
  });

  it.each([
    [['Remera'], 'INPUT_VALIDATION_ERROR'],
    [['Remera', '--precio', '-5'], 'INPUT_VALIDATION_ERROR'],
    [['Otra', '--precio', '1', '--alias', 'remera'], 'ITEM_ALREADY_EXISTS'],
    [['Seña', '--precio', '1', '--unidad', '97'], 'INPUT_VALIDATION_ERROR'],
  ])('agregar %j no guarda nada: %s', async (args, codigo) => {
    await seedItems();

    expect(failure(await add(...args))).toMatchObject({ codigo });
    await expect(savedPrices()).resolves.toEqual(PRICES);
  });
});

describe('arcli items editar y eliminar', () => {
  it('editar cambia solo lo que se pasa y vacía con --sin-…', async () => {
    await seedItems();

    const before = json(await run('items', 'ver', 'remera', '--json'));
    const after = json(await run('items', 'editar', 'remera', '--precio', '16.500', '--sin-alias', '--json'));

    expect(after).toEqual({ ...before, actualizadoEl: after.actualizadoEl, alias: null, precio: 16500 });
    expect(plain((await run('items', 'editar', 'yerba suelta', '--moneda', 'USD')).stdout)).toContain('GUARDADO');
  });

  it.each([
    [['remera'], 'No hay nada para cambiar.'],
    [['remera', '--alias', 'x', '--sin-alias'], 'juntos no'],
  ])('editar %j es un error', async (args, message) => {
    await seedItems();

    expect((failure(await run('items', 'editar', ...args)) as { error: string }).error).toContain(message);
  });

  it('eliminar sin confirmar no borra; con --confirmar, sí', async () => {
    await seedItems();

    expect(failure(await run('items', 'eliminar', 'remera', '--json'))).toMatchObject({
      codigo: 'ITEM_DELETE_CONFIRMATION',
    });
    await expect(savedPrices()).resolves.toEqual(PRICES);
    expect(json(await run('items', 'eliminar', 'remera', '--confirmar', '--json'))).toMatchObject({
      avisos: [],
      eliminado: { alias: 'remera', descripcion: 'Remera lisa' },
    });
    await expect(savedPrices()).resolves.toEqual({ Consultoría: 60, 'Yerba suelta': 4500.5 });
  });
});

describe('arcli items aumentar y reducir', () => {
  it('--json: los que cambiaron con el precio de antes, y avisa los de otra moneda', async () => {
    await seedItems();

    expect(json(await run('items', 'aumentar', '8,3', '--redondear', '100', '--confirmar', '--json'))).toEqual({
      avisos: ['No cambia 1 ítem de otra moneda (1 en USD). La moneda se elige con `--moneda`.'],
      items: [
        expect.objectContaining({ descripcion: 'Remera lisa', precio: 16200, precioAnterior: 15000 }),
        expect.objectContaining({ descripcion: 'Yerba suelta', precio: 4900, precioAnterior: 4500.5 }),
      ],
      porcentaje: 8.3,
      redondeo: 100,
    });
    await expect(savedPrices()).resolves.toEqual({ Consultoría: 60, 'Remera lisa': 16200, 'Yerba suelta': 4900 });
  });

  // Uno de $ 100 redondeado a 100 y uno en 0 quedan igual: no se guardan ni se cuentan.
  it('los que quedan con el mismo precio no se cuentan ni se tocan', async () => {
    await add('Remera lisa', '--precio', '15000');
    await add('Bolsa', '--precio', '100');
    await add('Muestra', '--precio', '0');

    const list = async () =>
      json<{ items: ReadonlyArray<{ actualizadoEl: string; descripcion: string }> }>(await run('items', '--json'))
        .items;
    const before = await list();
    const { stdout } = await run('items', 'aumentar', '10', '--redondear', '100', '--confirmar');

    expect(plain(stdout)).toMatch(
      /Bolsa \$ 100 sin cambios Muestra \$ 0 sin cambios Remera lisa \$ 15\.000 \$ 16\.500/,
    );
    expect(plain(stdout)).toContain('Se guardó 1 precio nuevo.');

    const after = await list();

    expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
    expect(after[2]).toMatchObject({ descripcion: 'Remera lisa', precio: 16500 });

    const result = json<{ items: readonly unknown[] }>(
      await run('items', 'aumentar', '10', '--redondear', '100', '--confirmar', '--json'),
    );

    expect(result.items).toEqual([
      { ...before[0], precioAnterior: 100 },
      { ...before[1], precioAnterior: 0 },
      expect.objectContaining({ precio: 18200, precioAnterior: 16500 }),
    ]);
  });

  it('reducir algunos, por nombre', async () => {
    await seedItems();

    const { stdout } = await run('items', 'reducir', '10', 'remera', 'consultoría', '--confirmar');

    expect(plain(stdout)).toMatch(/REDUCIR 10%.*Antes Ahora.*\$ 15\.000 \$ 13\.500/);
    expect(plain(stdout)).toContain('Se guardaron 2 precios nuevos.');
    await expect(savedPrices()).resolves.toEqual({ Consultoría: 54, 'Remera lisa': 13500, 'Yerba suelta': 4500.5 });
  });

  it.each([[[]], [['--json']]])('sin terminal y sin --confirmar no guarda: %j', async (flags) => {
    await seedItems();

    expect(failure(await run('items', 'aumentar', '10', ...flags))).toMatchObject({
      codigo: 'ITEM_PRICES_CONFIRMATION',
    });
    expect(confirm).not.toHaveBeenCalled();
    await expect(savedPrices()).resolves.toEqual(PRICES);
  });

  it.each([
    [true, 'Se guardaron 2 precios nuevos.', { ...PRICES, 'Remera lisa': 16500, 'Yerba suelta': 4950.55 }],
    [false, undefined, PRICES],
  ])('en una terminal muestra la tabla y pregunta; con %s', async (answer, done, expected) => {
    await seedItems();
    asTerminal();
    vi.mocked(confirm).mockResolvedValue(answer);

    const result = await run('items', 'aumentar', '10');

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(plain(result.stdout)).toMatch(/AUMENTAR 10%.*\$ 15\.000 \$ 16\.500.*\$ 4\.500,50 \$ 4\.950,55/);

    if (done === undefined) {
      expect(failure(result)).toMatchObject({ codigo: 'ITEM_PRICES_CONFIRMATION' });
    } else {
      expect(plain(result.stdout)).toContain(done);
    }

    await expect(savedPrices()).resolves.toEqual(expected);
  });

  // Se guarda solo lo que se mostró: si otro ARCLI cambió uno mientras tanto, ninguno.
  it('si un precio cambió mientras se confirmaba, no guarda ninguno', async () => {
    await seedItems();
    asTerminal();
    vi.mocked(confirm).mockImplementation(async () => {
      const other = openSqliteItemStore({
        clock: { now: () => new Date() },
        cuit: CUIT,
        dataDirectory: testFolder(),
        version: '0.0.0-otro',
      });
      const yerba = (await other.list()).find(({ descripcion }) => descripcion === 'Yerba suelta');

      await other.update([
        { changes: { precio: 5000 }, expectedUpdatedAt: yerba?.updatedAt ?? '', id: yerba?.id ?? '' },
      ]);

      return true;
    });

    expect(failure(await run('items', 'aumentar', '10'))).toMatchObject({ codigo: 'ITEM_CHANGED' });
    await expect(savedPrices()).resolves.toEqual({ ...PRICES, 'Yerba suelta': 5000 });
  });
});
