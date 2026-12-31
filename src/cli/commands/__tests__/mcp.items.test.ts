import { describe, expect, it, vi } from 'vitest';

import { VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import { readTag } from '../../../testing/arca-soap';

import {
  ask,
  connect,
  ERAS,
  onRun,
  ranCommands,
  type Reply,
  shownForms,
  shownHeads,
  shownMessages,
  useMcpClient,
  YES,
} from './mcp.fixture';
import { arca, run, savedVoucher, writeConfig } from './pendientes.fixture';
import { CLIENT_CUIT } from './pending-unsent.fixture';
import { caeOf, useRepeatedSales } from './repeated-sale.fixture';

/**
 * Los ítems guardados desde un programa de IA: verlos, guardarlos con el sí de la persona y facturarlos por lo que mostró
 * el cuadro. Con un cliente de MCP de verdad, el programa entero y el ARCA falso. Datos ficticios.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));

useRepeatedSales();
useMcpClient();

const NO: Reply = () => ({ action: 'decline' });

type SavedItem = Record<string, unknown> & {
  readonly descripcion: string;
  readonly id: string;
  readonly precio: number;
};

const saved = async () => (JSON.parse((await run('items', '--json')).stdout) as { items: readonly SavedItem[] }).items;
const savedItem = async (name: string) => (await saved()).find(({ descripcion }) => descripcion === name);
const prices = async () => Object.fromEntries((await saved()).map(({ descripcion, precio }) => [descripcion, precio]));

const PRICES = { Consultoría: 60, 'Remera lisa': 15_000, 'Yerba suelta': 4500.5 };

async function seedItems(): Promise<void> {
  await run('items', 'agregar', 'Remera lisa', '--precio', '15000', '--alias', 'remera');
  await run('items', 'agregar', 'Yerba suelta', '--precio', '4500,50', '--unidad', 'kg', '--codigo', 'YER-1');
  await run('items', 'agregar', 'Consultoría', '--precio', '60', '--moneda', 'USD', '--unidad', 'hora');
  expect(await prices()).toEqual(PRICES);
}

/** Lo que corrió el servidor para guardar. */
const savingCommands = () =>
  ranCommands().filter(([first, second]) => first === 'items' && !['--json', undefined].includes(second));

/** Los argumentos de un comando con comillas simples de POSIX, sin `arcli`. */
const argsOf = (command: unknown) =>
  [...String(command).matchAll(/(?:'[^']*'|[^\s'])+/g)].slice(1).map(([word]) => word.replaceAll("'", ''));

describe('ver los ítems', () => {
  it('trae los datos para facturarlos, y busca', async () => {
    await seedItems();
    await connect(undefined);

    const { data } = await ask('items', { entorno: 'produccion' });

    expect(data.items).toHaveLength(3);
    expect((await ask('items', { entorno: 'testing', texto: '@REMERA' })).data).toEqual({
      entorno: 'testing',
      items: [
        {
          alias: 'remera',
          codigo: null,
          descripcion: 'Remera lisa',
          id: expect.any(String) as string,
          moneda: 'PES',
          precio: 15_000,
          unidad: 'unidad',
        },
      ],
    });
  });

  it('un texto que se llama como un subcomando es un texto', async () => {
    await run('items', 'agregar', 'Lentes para ver', '--precio', '1');
    await connect(undefined);

    expect((await ask('items', { entorno: 'testing', texto: 'ver' })).data.items).toHaveLength(1);
  });
});

const CHANGES = [
  {
    command: /^arcli items agregar Gorra --alias gorra --precio 9000$/,
    input: { alias: 'gorra', descripcion: 'Gorra', precio: 9000 },
    name: 'agregar_item',
  },
  {
    command: /^arcli items editar [\da-f-]{36} --precio 16000,50 --sin-alias$/,
    input: { item: 'remera', precio: 16_000.5, vaciar: ['alias'] },
    name: 'editar_item',
  },
  {
    command: /^arcli items aumentar 8,30 --redondear 100$/,
    input: { porcentaje: 8.3, redondear: 100, sentido: 'aumentar' },
    name: 'cambiar_precios',
  },
];

describe.each(ERAS)('guardar (%s)', (era) => {
  it.each(CHANGES.flatMap((each) => [NO, undefined].map((reply) => ({ ...each, reply }))))(
    '$name sin el sí de la persona no guarda nada, y su comando hace lo mismo',
    async ({ command, input, name, reply }) => {
      vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
      await seedItems();
      await connect(reply, era);

      const before = await saved();
      const { data } = await ask(name, input);

      expect(data).toMatchObject({ guardado: false, motivo: reply ? 'rechazado' : 'sin-cuadro' });
      expect(data.comando).toMatch(command);
      expect(shownForms()).toHaveLength(reply ? 1 : 0);
      expect(savingCommands()).toEqual([]);
      expect(await saved()).toEqual(before);

      await run(...argsOf(data.comando), ...(name === 'cambiar_precios' ? ['--confirmar'] : []), '--json');
      expect(await saved()).not.toEqual(before);
    },
  );

  it('agregar: muestra lo que va a quedar guardado', async () => {
    await connect(YES, era);

    const { data } = await ask('agregar_item', {
      alias: 'Yerba',
      codigo: 'YER-1',
      descripcion: 'Yerba suelta',
      precio: 4500.5,
      unidad: 'kilos',
    });

    expect(data).toMatchObject({ alias: 'yerba', guardado: true, moneda: 'PES', precio: 4500.5, unidad: 'kg' });
    expect(shownMessages()).toEqual([
      [
        '¿Guardamos este ítem a $ 4.500,50 por kg?',
        'Descripción: Yerba suelta',
        'Alias: yerba · Código: YER-1',
        '',
        'Descripción: Yerba suelta',
        'Precio: $ 4.500,50',
        'Unidad: kg',
        'Moneda: Pesos argentinos (ARS)',
        'Alias: yerba',
        'Código: YER-1',
      ].join('\n'),
    ]);
    expect(await saved()).toHaveLength(1);
  });

  it.each([
    ['uno', ['Remera lisa'], 'Ya tenés uno que se llama igual, a $ 15.000.'],
    ['dos', ['Remera lisa', 'rémera LISA'], 'Ya tenés 2 que se llaman igual, a $ 15.000 y $ 15.000.'],
    ['uno parecido, no', ['Remera lisa negra'], undefined],
  ])('agregar: si ya hay %s con ese nombre, el cuadro lo dice y la persona decide', async (_what, names, note) => {
    for (const name of names) {
      await run('items', 'agregar', name, '--precio', '15000');
    }

    await connect(YES, era);

    expect((await ask('agregar_item', { descripcion: 'REMERA  LISA', precio: 1 })).data).toMatchObject({
      guardado: true,
    });
    expect(
      shownMessages()[0]
        ?.split('\n')
        .filter((line) => line.startsWith('- ')),
    ).toEqual(note ? [`- ${note}`] : []);
    expect(shownHeads()[0]?.[2]).toBe(note ?? '');
    expect(await saved()).toHaveLength(names.length + 1);
  });

  it('editar: lo que decía y lo que va a decir', async () => {
    await seedItems();
    await connect(YES, era);

    const { data } = await ask('editar_item', { item: 'remera', moneda: 'USD', precio: 12, vaciar: ['alias'] });

    expect(data).toMatchObject({ alias: null, descripcion: 'Remera lisa', guardado: true, moneda: 'DOL', precio: 12 });
    expect(shownMessages()).toEqual([
      [
        '¿Cambiamos estos datos de Remera lisa (remera)?',
        'Precio: $ 15.000 → 12 USD',
        'Y 2 más: Moneda, Alias',
        '',
        'Precio',
        '  Antes: $ 15.000',
        '  Ahora: 12 USD',
        'Moneda',
        '  Antes: Pesos argentinos (ARS)',
        '  Ahora: Dólares estadounidenses (USD)',
        'Alias',
        '  Antes: remera',
        '  Ahora: vacío',
      ].join('\n'),
    ]);
  });

  it('cambiar precios: cada uno con el de antes y el nuevo, y los de otra moneda no cambian', async () => {
    await seedItems();
    await connect(YES, era);

    const { data } = await ask('cambiar_precios', { porcentaje: 8.3, redondear: 100, sentido: 'aumentar' });

    expect(data).toMatchObject({ guardado: true, porcentaje: 8.3, redondeo: 100 });
    expect(data.avisos).toEqual(['No cambia 1 ítem de otra moneda (1 en USD).']);
    expect(data.items).toMatchObject([
      { descripcion: 'Remera lisa', precio: 16_200, precioAnterior: 15_000 },
      { descripcion: 'Yerba suelta', precio: 4900, precioAnterior: 4500.5 },
    ]);
    expect(shownMessages()).toEqual([
      [
        '¿Aumentamos 8,3% el precio de 2 ítems, redondeado a $ 100?',
        'Remera lisa (remera): $ 15.000 → $ 16.200',
        'No cambia 1 ítem de otra moneda (1 en USD).',
        '',
        'Remera lisa (remera)',
        '  Antes: $ 15.000',
        '  Ahora: $ 16.200',
        'Yerba suelta',
        '  Antes: $ 4.500,50 por kg',
        '  Ahora: $ 4.900 por kg',
        '',
        '- No cambia 1 ítem de otra moneda (1 en USD).',
        '- Cada precio va al múltiplo de $ 100 más cercano.',
      ].join('\n'),
    ]);
    expect(await prices()).toEqual({ ...PRICES, 'Remera lisa': 16_200, 'Yerba suelta': 4900 });
  });

  it('cambiar precios de muchos: el primero y cuántos más', async () => {
    for (const [name, price] of [
      ['Agenda', '100'],
      ['Birome', '200'],
      ['Cuaderno', '300'],
    ] as const) {
      await run('items', 'agregar', name, '--precio', price);
    }

    await connect(NO, era);
    await ask('cambiar_precios', { porcentaje: 50, sentido: 'reducir' });

    expect(shownHeads()).toEqual([
      ['¿Reducimos 50% el precio de 3 ítems?', 'Agenda: $ 100 → $ 50', 'Y 2 más: Birome, Cuaderno'],
    ]);
  });

  it.each([
    ['editar_item', { item: 'remera', precio: 1 }],
    ['cambiar_precios', { porcentaje: 10, sentido: 'reducir' }],
  ])('%s: si un ítem cambia antes del sí, no guarda ninguno', async (name, input) => {
    await seedItems();
    await connect(async () => {
      await run('items', 'editar', 'remera', '--precio', '20000');

      return YES();
    }, era);

    expect((await ask(name, input)).data).toMatchObject({ guardado: false, motivo: 'cambio' });
    expect(savingCommands()).toEqual([]);
    expect(await prices()).toEqual({ ...PRICES, 'Remera lisa': 20_000 });
  });

  it.each([
    ['cambia', ['items', 'editar', 'remera', '--precio', '20000'], { ...PRICES, 'Remera lisa': 20_000 }],
    ['se suma', ['items', 'agregar', 'Gorra', '--precio', '100'], { ...PRICES, Gorra: 100 }],
  ])(
    'cambiar precios: si un ítem %s con el sí ya dado, justo antes de guardar, ninguno',
    async (_what, other, left) => {
      await seedItems();
      await connect(YES, era);
      onRun(async ([, action]) => {
        if (action === '__guardar-precios') {
          await run(...other);
        }
      });

      expect(await ask('cambiar_precios', { porcentaje: 10, sentido: 'aumentar' })).toMatchObject({
        data: { codigo: 'ITEM_CHANGED' },
        isError: true,
      });
      expect(await prices()).toEqual(left);
    },
  );
});

describe('lo que no llega al cuadro', () => {
  it.each([
    [
      'un alias de otro al agregar',
      'agregar_item',
      { alias: 'REMERA', descripcion: 'x', precio: 1 },
      'ITEM_ALREADY_EXISTS',
    ],
    ['un alias de otro al editar', 'editar_item', { alias: 'remera', item: 'yerba suelta' }, 'ITEM_ALREADY_EXISTS'],
    ['uno que no está', 'editar_item', { item: 'rem', precio: 1 }, 'ITEM_NOT_FOUND'],
    ['un precio negativo', 'agregar_item', { descripcion: 'x', precio: -1 }, 'INPUT_VALIDATION_ERROR'],
    ['más de dos decimales', 'agregar_item', { descripcion: 'x', precio: 1.234 }, 'INPUT_VALIDATION_ERROR'],
    ['algo que parece un flag', 'agregar_item', { descripcion: '--json', precio: 1 }, 'INPUT_VALIDATION_ERROR'],
    ['nada para cambiar', 'editar_item', { item: 'remera' }, 'INPUT_VALIDATION_ERROR'],
    [
      'un precio que quedaría en 0',
      'cambiar_precios',
      { porcentaje: 10, redondear: 100_000, sentido: 'reducir' },
      'INPUT_VALIDATION_ERROR',
    ],
    [
      'ítems y moneda juntos',
      'cambiar_precios',
      { items: ['remera'], moneda: 'USD', porcentaje: 10, sentido: 'reducir' },
      'INPUT_VALIDATION_ERROR',
    ],
  ])('%s', async (_what, name, input, codigo) => {
    await seedItems();
    await connect(YES);

    expect(await ask(name, input)).toMatchObject({ data: { codigo }, isError: true });
    expect(shownForms()).toEqual([]);
    expect(await prices()).toEqual(PRICES);
  });

  it('editar con lo que ya tiene', async () => {
    await seedItems();
    await connect(YES);

    expect((await ask('editar_item', { item: 'yerba suelta', unidad: 'kilos' })).data).toEqual({
      guardado: false,
      mensaje: expect.stringContaining('No cambia nada') as string,
    });
    expect(shownForms()).toEqual([]);
  });
});

describe('facturar con ítems guardados', () => {
  const ITEMS = [
    { cantidad: 2, item: 'remera' },
    { cantidad: 0.5, item: 'Yerba suelta', precioUnitario: 5000 },
    { cantidad: 1, descripcion: 'Envío', precioUnitario: 3500 },
  ];
  const SALE = { concepto: 'productos', items: ITEMS, tipoDocumento: 'consumidor-final' };
  const input = (comprobante: object, tipo = 'fc') => ({ comprobante, entorno: 'testing', tipo });
  const emit = (comprobante: object = SALE, tipo = 'fc') => ask('emitir_comprobante', input(comprobante, tipo));
  const sentToArca = () => arca().count('FECAESolicitar');
  const lastSent = () => arca().requests.findLast(({ operation }) => operation === 'FECAESolicitar')?.body ?? '';
  /** Con el sí dado, justo antes de que ARCLI emita. */
  const whileEmitting = (change: () => unknown) =>
    onRun(async (args) => {
      if (args.includes('--emitir')) {
        await change();
      }
    });

  it('la IA ve las dos formas de escribir un ítem', async () => {
    const client = await connect(undefined);
    const { tools } = await client.listTools();

    for (const name of ['previsualizar_comprobante', 'emitir_comprobante']) {
      const schema = tools.find((tool) => tool.name === name)?.inputSchema;

      expect(schema).toMatchObject({
        properties: {
          comprobante: {
            properties: {
              items: {
                items: {
                  anyOf: [
                    { required: ['cantidad', 'descripcion', 'precioUnitario'] },
                    { properties: { item: { type: 'string' } }, required: ['cantidad', 'item'] },
                  ],
                },
              },
            },
          },
        },
      });
    }
  });

  it.each(ERAS)('el cuadro muestra cada renglón entero, y se emite y se guarda eso (%s)', async (era) => {
    await seedItems();
    await connect(YES, era);

    expect((await ask('previsualizar_comprobante', input(SALE))).data).toMatchObject({
      solicitud: { ImpTotal: 36_000 },
    });
    expect((await emit()).data).toMatchObject({ emitido: 'si', solicitud: { ImpTotal: 36_000 } });
    expect(shownMessages()[0]).toContain(
      [
        'Ítem 1: Remera lisa, 2 x $ 15.000 = $ 30.000',
        'Ítem 2: YER-1 - Yerba suelta, 0,50 kg x $ 5.000 = $ 2.500',
        'Ítem 3: Envío, 1 x $ 3.500 = $ 3.500',
      ].join('\n'),
    );
    expect(await savedVoucher(caeOf())).toMatchObject({
      items: [
        { descripcion: 'Remera lisa', precioUnitario: '15000.000000' },
        { codigo: 'YER-1', descripcion: 'Yerba suelta', precioUnitario: '5000.000000' },
        { descripcion: 'Envío' },
      ],
    });
    // Se anota el último uso y el precio escrito no cambia el guardado.
    expect((await savedItem('Remera lisa'))?.ultimoUsoEl).toEqual(expect.any(String));
    expect((await savedItem('Yerba suelta'))?.ultimoUsoEl).toEqual(expect.any(String));
    expect((await savedItem('Consultoría'))?.ultimoUsoEl).toBeNull();
    expect(await prices()).toEqual(PRICES);
  });

  it.each(Object.values(VOUCHER_KIND_MAP).filter(({ isElectronicCredit }) => !isElectronicCredit))(
    '$shortcut: $displayName',
    async ({ letter, shortcut }) => {
      await seedItems();
      await connect(YES);

      const { data } = await emit(
        {
          concepto: 'productos',
          items: [{ cantidad: 2, item: 'remera' }],
          ...(letter === 'a'
            ? { ivaReceptor: 'responsable-inscripto', numeroDocumento: Number(CLIENT_CUIT), tipoDocumento: 'cuit' }
            : { tipoDocumento: 'consumidor-final' }),
          ...(/^n/.test(shortcut) ? { periodoAsociado: { desde: '01/11/2026', hasta: '15/11/2026' } } : {}),
        },
        shortcut,
      );

      expect(data).toMatchObject({ atajo: shortcut, emitido: 'si', solicitud: { ImpTotal: 30_000 } });
      expect(shownMessages()[0]).toContain('Ítem 1: Remera lisa, 2 x $ 15.000 = $ 30.000');
    },
  );

  it.each(ERAS)('si el precio cambia entre el cuadro y el sí, no emite y se confirma de nuevo (%s)', async (era) => {
    await seedItems();
    await connect(async () => {
      if (shownForms().length === 1) {
        await run('items', 'aumentar', '10', '--confirmar');
      }

      return YES();
    }, era);

    expect((await emit()).data).toMatchObject({ emitido: 'no', motivo: 'cambio' });
    expect(sentToArca()).toBe(0);
    expect((await emit()).data).toMatchObject({ emitido: 'si', solicitud: { ImpTotal: 39_000 } });
    expect(shownMessages()[1]).toContain('Remera lisa, 2 x $ 16.500 = $ 33.000');
  });

  it.each([
    ['su precio', () => run('items', 'editar', 'remera', '--precio', '99999')],
    [
      'su alias, que ahora es de otro',
      async () => {
        await run('items', 'editar', 'remera', '--sin-alias');
        await run('items', 'agregar', 'Otra', '--precio', '1', '--alias', 'remera');
      },
    ],
    ['su moneda', () => run('items', 'editar', 'remera', '--moneda', 'USD', '--precio', '10')],
    ['la moneda de la config', () => writeConfig({ monedaPorDefecto: 'USD' })],
  ])('si con el sí ya dado cambia %s, sale lo que mostró el cuadro', async (_what, change) => {
    await seedItems();
    await connect(YES);
    whileEmitting(change);

    expect((await emit()).data).toMatchObject({ emitido: 'si' });
    expect(readTag(lastSent(), 'ImpTotal')).toBe('36000');
    expect(readTag(lastSent(), 'MonId')).toBe('PES');
    expect(await savedVoucher(caeOf())).toMatchObject({
      items: [{ descripcion: 'Remera lisa', precioUnitario: '15000.000000' }, {}, {}],
    });
  });

  it('si con el sí ya dado se elimina el ítem, no emite', async () => {
    await seedItems();
    await connect(YES);
    whileEmitting(() => run('items', 'eliminar', 'remera', '--confirmar'));

    expect(await emit()).toMatchObject({ data: { codigo: 'ITEM_NOT_FOUND', emitido: 'no' }, isError: true });
    expect(sentToArca()).toBe(0);
  });

  it.each([
    ['uno que no está', { cantidad: 1, item: 'gorra' }, 'ITEM_NOT_FOUND', 'No hay un ítem guardado con "gorra"'],
    ['uno en otra moneda', { cantidad: 1, item: 'consultoría' }, 'INPUT_VALIDATION_ERROR', 'ARCLI no lo convierte'],
    ['con descripción', { cantidad: 1, descripcion: 'x', item: 'remera' }, 'INPUT_VALIDATION_ERROR', undefined],
    ['algo que parece un flag', { cantidad: 1, item: '--emitir' }, 'INPUT_VALIDATION_ERROR', undefined],
    ['sin cantidad', { item: 'remera' }, 'INPUT_VALIDATION_ERROR', undefined],
  ])('%s: el error de ARCLI, sin cuadro y sin emitir', async (_what, item, codigo, error) => {
    await seedItems();
    await connect(YES);

    for (const name of ['previsualizar_comprobante', 'emitir_comprobante']) {
      const answer = await ask(name, input({ ...SALE, items: [item] }));

      expect(answer).toMatchObject({ data: { codigo }, isError: true });
      if (error) expect(answer.data.error).toContain(error);
    }

    expect(shownForms()).toEqual([]);
    expect(sentToArca()).toBe(0);
  });

  it('uno en otra moneda va con el precio escrito en la del comprobante', async () => {
    await seedItems();
    await connect(YES);

    const items = [{ cantidad: 2, item: 'consultoría', precioUnitario: 90_000 }];

    expect((await emit({ ...SALE, items })).data).toMatchObject({ emitido: 'si', solicitud: { ImpTotal: 180_000 } });
    expect(shownMessages()[0]).toContain('Consultoría, 2 horas x $ 90.000 = $ 180.000');
  });

  it('el comando para correrlo a mano nombra el ítem y da el mismo comprobante', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    await seedItems();
    await connect(undefined);

    const { data } = await emit();
    const { data: preview } = await ask('previsualizar_comprobante', input(SALE));

    expect(data.comando).toContain("--item '@remera|2' --item '@Yerba suelta|0,50|5000' --item 'Envío|1|3500'");

    const byHand = await run(...argsOf(data.comando), '--previsualizar', '--json');

    expect(JSON.parse(byHand.stdout), byHand.stderr).toMatchObject({ solicitud: preview.solicitud });
  });
});
