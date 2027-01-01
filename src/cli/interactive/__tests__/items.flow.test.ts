import { Separator } from '@inquirer/core';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import type { ItemData, StoredItem } from '../../../modules/items/item-store';
import { removeFolder } from '../../../testing/remove-folder';
import { stripAnsi } from '../../../ui';
import { openLocalItems } from '../../local-clients';
import { promptCancellation } from '../../prompt-cancellation';
import { runItemsMenu } from '../items.flow';
import type { Choice } from '../prompts';
import { textQuestion } from '../text-question';

import { damageClientsBase, ISSUER_CUIT, occurrences, removeLocalData } from './saved-clients.fixture';
import { createScript, KEEP, rejecting, type ScriptedAnswer } from './script';

/*
 * El menú "Ítems" del asistente, con un guion estricto y la base de verdad en la carpeta de datos del test: lo que
 * queda guardado se lee como lo haría `arcli items`.
 */

let script = createScript([]);
/** Antes de contestar: para cortar con Ctrl+C o cambiar la base en el medio, como otro ARCLI. */
let beforeAnswer: (message: string) => Promise<void> = async () => undefined;

vi.mock('../../arca-runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../arca-runtime')>()),
  loadLocalRuntime: () => ({ config: { copias: false, cuit: '20111111112' } }),
}));

vi.mock('../prompts', async (importOriginal) => {
  const ask =
    <A extends unknown[], R>(run: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      await beforeAnswer(textQuestion(String(args[0])));

      return run(...args);
    };

  return {
    ...(await importOriginal<typeof import('../prompts')>()),
    askTextStep: ask((...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args)),
    chooseFromFilterList: ask((...args: Parameters<typeof script.chooseFromFilterList>) =>
      script.chooseFromFilterList(...args),
    ),
    chooseManyStep: ask((...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args)),
    chooseOne: ask(<T>(message: string, choices: ReadonlyArray<Choice<T> | Separator>, defaultValue?: T) =>
      script.chooseStep(message, choices, defaultValue),
    ),
    chooseOrTypeStep: ask((...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args)),
    chooseStep: ask((...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args)),
    confirm: ask(
      async (message: string, yes: string, no: string) =>
        (await script.chooseStep(message, [
          { name: yes, value: true },
          { name: no, value: false },
        ])) === true,
    ),
    fitPageSize: (count: number) => count,
  };
});

const MENU = /ítems\?/;
const LIST = /^¿Qué ítem\?/;
const SHEET = /^¿Qué hacemos con /;
const EDIT = /^¿Qué querés modificar\?/;
const PERCENT = /porcentaje/;
const WHICH = /^¿A cuáles\?/;
const ROUND = /redondeamos/;
const CONFIRM = /^¿Cambiamos los precios\?/;
const DESCRIPTION = /^Descripción/;
const PRICE = /^Precio final/;
const UNIT = /^Unidad:/;
const CURRENCY = /^Moneda del precio:/;
const ALIAS = /^Alias/;
const OUT = [MENU, BACK] as const;

const config = { copias: false, cuit: ISSUER_CUIT };
const store = () => openLocalItems(config).store;
const saved = async (): Promise<readonly StoredItem[]> => store().list();
const prices = async () => Object.fromEntries((await saved()).map((item) => [item.descripcion, item.precio]));

const REMERA: ItemData = {
  alias: 'remera',
  descripcion: 'Remera lisa',
  moneda: 'PES',
  precio: 15000,
  unidad: 'unidad',
};
const YERBA: ItemData = { descripcion: 'Yerba suelta', moneda: 'PES', precio: 4500.5, unidad: 'kg' };
const CONSULTA: ItemData = { descripcion: 'Consultoría', moneda: 'DOL', precio: 60, unidad: 'hora' };

async function seed(...items: ItemData[]): Promise<void> {
  for (const item of items) {
    await store().create(item);
  }
}

let output = '';

async function walk(steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>): Promise<string> {
  script = createScript(steps);
  await runItemsMenu({});
  expect(script.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return stripAnsi(output);
}

beforeEach(() => {
  removeLocalData();
  output = '';
  beforeAnswer = async () => undefined;

  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk) => {
      output += String(chunk);

      return true;
    });
  }
});

afterEach(() => vi.restoreAllMocks());

describe('Exportar tus ítems', () => {
  const EXPORT = [MENU, 'Exportar tus ítems'] as const;
  const FORMAT = [/^¿En qué formato/, 'CSV'] as const;
  const FOLDER = /^¿En qué carpeta/;

  it('los guarda en la carpeta que se elige, y no pisa el archivo sin preguntar', async () => {
    await seed(REMERA, CONSULTA);

    const folder = mkdtempSync(join(tmpdir(), 'arcli-items-'));

    onTestFinished(() => removeFolder(folder));

    const text = await walk([EXPORT, FORMAT, [FOLDER, folder], OUT]);
    const [name = ''] = readdirSync(folder);
    const file = join(folder, name);

    expect(name).toMatch(/^items-\d{4}-\d\d-\d\d\.csv$/);
    expect(readFileSync(file, 'utf8')).toContain('Remera lisa;15000,00;PES;unidad;remera');
    expect(text).toContain('Se exportaron 2 ítems');
    expect(text).toContain('arcli items --exportar');

    writeFileSync(file, 'no me pises');
    await walk([EXPORT, FORMAT, [FOLDER, folder], [/^¿Lo reemplazamos/, 'No'], OUT]);
    expect(readFileSync(file, 'utf8')).toBe('no me pises');

    expect(await walk([EXPORT, FORMAT, [FOLDER, folder], [/^¿Lo reemplazamos/, 'Sí'], OUT])).toContain('--reemplazar');
    expect(readFileSync(file, 'utf8')).toContain('Remera lisa');
  });

  it('sin ítems, lo dice y no pregunta nada más', async () => {
    expect(await walk([EXPORT, OUT])).toContain('Todavía no guardaste ítems');
  });
});

describe('Agregar un ítem', () => {
  it('guarda lo respondido; Enter en unidad y moneda deja unidad y pesos', async () => {
    const text = await walk([
      [MENU, 'Agregar un ítem'],
      [DESCRIPTION, 'Remera lisa'],
      [PRICE, rejecting('15.000', ['-1', /precio/i])],
      [UNIT, ''],
      [CURRENCY, 'Pesos'],
      [ALIAS, 'Remera'],
      OUT,
    ]);

    expect(await saved()).toMatchObject([REMERA]);
    expect(text).toContain('GUARDADO');
  });

  it('un alias de otro y uno solo de números se rechazan al escribirlos', async () => {
    await seed(REMERA);
    await walk([
      [MENU, 'Agregar un ítem'],
      [DESCRIPTION, 'Otra'],
      [PRICE, '10'],
      [UNIT, 'kg'],
      [CURRENCY, 'USD'],
      [ALIAS, rejecting('', ['remera', /ya hay/i], ['123', /alias/i])],
      OUT,
    ]);

    expect((await saved()).find(({ descripcion }) => descripcion === 'Otra')).toMatchObject({
      moneda: 'DOL',
      unidad: 'kg',
    });
  });

  it('Esc vuelve a la anterior con lo escrito, y desde la primera al menú sin guardar', async () => {
    await walk([
      [MENU, 'Agregar un ítem'],
      [DESCRIPTION, 'Remera'],
      [PRICE, BACK],
      [DESCRIPTION, KEEP],
      [PRICE, BACK],
      [DESCRIPTION, BACK],
      OUT,
    ]);

    expect(await saved()).toEqual([]);
    expect(script.askTextStep.mock.calls[2]?.[1]?.previousAnswer).toBe('Remera');
  });

  it('Ctrl+C en una pregunta sale del menú sin guardar', async () => {
    beforeAnswer = async (message) => {
      if (UNIT.test(message)) {
        throw promptCancellation();
      }
    };
    script = createScript([
      [MENU, 'Agregar un ítem'],
      [DESCRIPTION, 'Remera'],
      [PRICE, '10'],
    ]);

    await expect(runItemsMenu({})).rejects.toMatchObject({ name: 'ExitPromptError' });
    expect(await saved()).toEqual([]);
  });
});

describe('Buscar un ítem', () => {
  it('sin ítems lo dice y ofrece agregar', async () => {
    const text = await walk([[MENU, 'Buscar un ítem'], [/^¿Agregás un ítem ahora\?/, 'No, volver'], OUT]);

    expect(text).toContain('Todavía no guardaste ítems.');
  });

  it('cada fila dice descripción, precio y unidad; la ficha deja editar', async () => {
    await seed(REMERA, YERBA);
    await walk([
      [MENU, 'Buscar un ítem'],
      [LIST, 'Yerba'],
      [SHEET, 'Editar'],
      [EDIT, 'Precio'],
      [PRICE, '5.000'],
      [EDIT, 'Alias'],
      [ALIAS, 'yerba'],
      [EDIT, 'Listo'],
      [SHEET, BACK],
      [LIST, BACK],
      OUT,
    ]);

    const rows = script.chooseFromFilterList.mock.calls[0]?.[1].map((row) => row.label);

    expect(rows).toContainEqual(expect.stringMatching(/Yerba suelta . \$ 4\.500,50 por kg/));
    expect((await saved()).find(({ alias }) => alias === 'yerba')).toMatchObject({ ...YERBA, precio: 5000 });
  });

  it('vacía el alias; Esc en la lista de datos no guarda', async () => {
    await seed(REMERA);
    await walk([
      [MENU, 'Buscar un ítem'],
      [LIST, 'Remera'],
      [SHEET, 'Editar'],
      [EDIT, 'Precio'],
      [PRICE, '1'],
      [EDIT, BACK],
      [SHEET, 'Editar'],
      [EDIT, 'Alias'],
      [ALIAS, ''],
      [EDIT, 'Listo'],
      [SHEET, BACK],
      [LIST, BACK],
      OUT,
    ]);

    const [item] = await saved();

    expect(item?.precio).toBe(15000);
    expect(item?.alias).toBeUndefined();
  });

  it('si otro ARCLI lo cambió mientras se editaba, lo dice y no pisa lo suyo', async () => {
    await seed(REMERA);
    beforeAnswer = async (message) => {
      if (PRICE.test(message)) {
        const [item] = await saved();

        await store().update([
          { changes: { precio: 999 }, expectedUpdatedAt: item?.updatedAt ?? '', id: item?.id ?? '' },
        ]);
      }
    };

    const text = await walk([
      [MENU, 'Buscar un ítem'],
      [LIST, 'Remera'],
      [SHEET, 'Editar'],
      [EDIT, 'Precio'],
      [PRICE, '1'],
      [EDIT, 'Listo'],
      [SHEET, BACK],
      [LIST, BACK],
      OUT,
    ]);

    expect(text).toMatch(/Otro ARCLI cambió este ítem/);
    expect(await prices()).toEqual({ 'Remera lisa': 999 });
  });

  it('eliminar pregunta, con "No" no toca nada y con "Sí" lo saca', async () => {
    await seed(REMERA, YERBA);
    await walk([
      [MENU, 'Buscar un ítem'],
      [LIST, 'Remera'],
      [SHEET, 'Eliminar'],
      [/^¿Lo eliminamos\?/, 'No, dejarlo'],
      [SHEET, 'Eliminar'],
      [/^¿Lo eliminamos\?/, 'Sí, eliminar'],
      [LIST, BACK],
      OUT,
    ]);

    expect((await saved()).map(({ descripcion }) => descripcion)).toEqual(['Yerba suelta']);
  });
});

describe('Editar › Moneda en un ítem en otra moneda', () => {
  it('arranca en su moneda, no en pesos, y elegir la misma no cuenta como cambio', async () => {
    await seed(CONSULTA);

    const text = await walk([
      [MENU, 'Buscar un ítem'],
      [LIST, 'Consultoría'],
      [SHEET, 'Editar'],
      [EDIT, 'Moneda'],
      [CURRENCY, '(USD)'],
      [EDIT, 'Listo'],
      [SHEET, BACK],
      [LIST, BACK],
      OUT,
    ]);
    const marked = script.chooseStep.mock.calls.find(([message]) => CURRENCY.test(message))?.[2];

    expect(marked).toBe('USD');
    expect(text).not.toContain('GUARDADO');
    expect(await saved()).toMatchObject([CONSULTA]);
  });

  it('el precio dice en qué moneda va', async () => {
    await seed(CONSULTA);
    await walk([
      [MENU, 'Buscar un ítem'],
      [LIST, 'Consultoría'],
      [SHEET, 'Editar'],
      [EDIT, 'Precio'],
      [/^Precio final en USD, con IVA incluido:/, BACK],
      [EDIT, BACK],
      [SHEET, BACK],
      [LIST, BACK],
      OUT,
    ]);
  });

  it('una moneda que no está en la lista tiene su fila y arranca marcada', async () => {
    await seed({ ...CONSULTA, moneda: '002' });
    await walk([
      [MENU, 'Buscar un ítem'],
      [LIST, 'Consultoría'],
      [SHEET, 'Editar'],
      [EDIT, 'Moneda'],
      [CURRENCY, '002'],
      [EDIT, 'Listo'],
      [SHEET, BACK],
      [LIST, BACK],
      OUT,
    ]);

    expect(script.chooseStep.mock.calls.find(([message]) => CURRENCY.test(message))?.[2]).toBe('002');
    expect(await saved()).toMatchObject([{ moneda: '002' }]);
  });
});

describe('Aumentar y reducir', () => {
  it('muestra antes y después y, con "No", no cambia ninguno', async () => {
    await seed(REMERA, CONSULTA);

    const text = await walk([
      [MENU, 'Aumentar precios'],
      [PERCENT, rejecting('10', ['0', /porcentaje/i])],
      [WHICH, 'Todos los que están en pesos (1)'],
      [ROUND, 'Sin redondear'],
      [CONFIRM, 'No, dejarlos como están'],
      OUT,
    ]);

    expect(text).toContain('$ 16.500');
    expect(text).toContain('No cambia 1 ítem de otra moneda (1 en USD).');
    expect(text).not.toContain('--moneda');
    expect(await prices()).toEqual({ Consultoría: 60, 'Remera lisa': 15000 });
  });

  it('con "Sí" guarda los de la moneda elegida, con el redondeo escrito', async () => {
    await seed(REMERA, CONSULTA);
    await walk([
      [MENU, 'Aumentar precios'],
      [PERCENT, '8,3'],
      [WHICH, 'Todos los que están en USD (1)'],
      [ROUND, rejecting('5', ['cero', /redondeo/i])],
      [CONFIRM, 'Sí, cambiarlos'],
      OUT,
    ]);

    expect(await prices()).toEqual({ Consultoría: 65, 'Remera lisa': 15000 });
  });

  it('elegir algunos: sin marcar vuelve a preguntar, y Esc vuelve a "¿A cuáles?"', async () => {
    await seed(REMERA, YERBA);
    await walk([
      [MENU, 'Reducir precios'],
      [PERCENT, '10'],
      [WHICH, 'Elegir algunos'],
      [/^¿Cuáles/, []],
      [/^¿Cuáles/, BACK],
      [WHICH, 'Elegir algunos'],
      [/^¿Cuáles/, ['Remera']],
      [ROUND, BACK],
      [/^¿Cuáles/, ['Remera']],
      [ROUND, '100'],
      [CONFIRM, 'Sí, cambiarlos'],
      OUT,
    ]);

    expect(await prices()).toEqual({ 'Remera lisa': 13500, 'Yerba suelta': 4500.5 });
  });

  it('un precio que quedaría en 0 se avisa y vuelve al redondeo, sin guardar', async () => {
    await seed(REMERA);

    const text = await walk([
      [MENU, 'Reducir precios'],
      [PERCENT, '99'],
      [WHICH, 'Todos'],
      [ROUND, '1.000'],
      [ROUND, BACK],
      [WHICH, BACK],
      [PERCENT, BACK],
      OUT,
    ]);

    expect(text).toContain('Quedaría en 0');
    expect(await prices()).toEqual({ 'Remera lisa': 15000 });
  });

  it('si otro ARCLI cambió uno mientras se miraba la tabla, no se guarda ninguno', async () => {
    await seed(REMERA, YERBA);
    beforeAnswer = async (message) => {
      if (CONFIRM.test(message)) {
        const item = (await saved()).find(({ alias }) => alias === 'remera');

        await store().update([
          { changes: { precio: 1 }, expectedUpdatedAt: item?.updatedAt ?? '', id: item?.id ?? '' },
        ]);
      }
    };

    const text = await walk([
      [MENU, 'Aumentar precios'],
      [PERCENT, '10'],
      [WHICH, 'Todos'],
      [ROUND, 'Sin redondear'],
      [CONFIRM, 'Sí, cambiarlos'],
      OUT,
    ]);

    expect(occurrences(text, 'no se guardó ninguno')).toBe(1);
    expect(await prices()).toEqual({ 'Remera lisa': 1, 'Yerba suelta': 4500.5 });
  });
});

it.each<[string, RegExp]>([
  ['en la confirmación de precios', CONFIRM],
  ['en el redondeo', ROUND],
])('Ctrl+C %s no cambia ningún precio', async (_where, question) => {
  await seed(REMERA);
  beforeAnswer = async (message) => {
    if (question.test(message)) {
      throw promptCancellation();
    }
  };
  script = createScript([
    [MENU, 'Aumentar precios'],
    [PERCENT, '10'],
    [WHICH, 'Todos'],
    ...(question === CONFIRM ? ([[ROUND, 'Sin redondear']] as const) : []),
  ]);

  await expect(runItemsMenu({})).rejects.toMatchObject({ name: 'ExitPromptError' });
  expect(await prices()).toEqual({ 'Remera lisa': 15000 });
});

describe('la base que no se puede leer', () => {
  it.each(['Buscar un ítem', 'Agregar un ítem', 'Aumentar precios', 'Reducir precios'])(
    '%s: lo avisa y sigue en el menú',
    async (option) => {
      damageClientsBase();

      const text = await walk([[MENU, option], OUT]);

      expect(text).toContain('No se pudo leer la base de clientes e ítems');
      expect(text).toContain('no se pueden ver ni guardar');
    },
  );
});
