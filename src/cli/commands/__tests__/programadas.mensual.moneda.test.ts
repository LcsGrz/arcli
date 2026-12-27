import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import { readTag } from '../../../testing/arca-soap';
import { stripAnsi } from '../../../ui';
import { argsForKind } from '../../__tests__/voucher-args.fixture';

import { arca, arcaIsDown, queue, rows, run, seen, writeConfig } from './pendientes.fixture';
import { arcaLedger, emissions, FC, FE, person, useRetryCommand } from './pendientes.reintentar.fixture';
import { correr, type Json, jsonOf, lista, outcomes, programar } from './programadas.fixture';

/**
 * `--repetir mensual` en moneda extranjera: el total aprobado es en la moneda, y cada mes va la cotización oficial de ese
 * momento. El ARCA falso rechaza cualquier otra (`ArcaLedger.quote`). Hoy es el miércoles 18/11/2026.
 */
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: () => ({}) }));
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  askText: vi.fn(),
  askTextStep: vi.fn(),
  chooseOne: vi.fn(),
  chooseStep: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));

useRetryCommand();

/** La del día y la del día hábil anterior son distintas todos los meses. El 15/2/2027 es lunes. */
const RATES = {
  20261117: 1450,
  20261118: 1455,
  20270114: 1500,
  20270115: 1510,
  20270212: 1600,
  20270215: 1620,
  20270312: 1700,
  20270315: 1730,
} as const;

const PREVIOUS_DAY = [1500, 1600, 1700];
const SAME_DAY = [1510, 1620, 1730];
const MONTHS = ['15/1/2027', '15/2/2027', '15/3/2027'] as const;
const [FIRST] = MONTHS;

const DOLLARS = ['--moneda', 'DOL'] as const;
/** Una E sin moneda ni cotización: va en dólares. */
const E = FE.slice(0, FE.indexOf('--moneda'));
const CLIENT = '30712345671';
const B = ['fb', '-m', '1000', '--cs', '--cfinal', ...DOLLARS] as const;
const FCE_B = [...argsForKind(VOUCHER_KIND_MAP.fceb, Number(CLIENT)), ...DOLLARS] as const;

const FAMILIES = [
  { args: [...E, '--tipo-expo', '2'], name: 'E de servicios', rates: PREVIOUS_DAY },
  { args: [...E, '--tipo-expo', '1', '--incoterm', 'FOB'], name: 'E de bienes', rates: SAME_DAY },
  { args: [...E, '--tipo-expo', '4', '--misma-moneda'], name: 'E de otros con --misma-moneda', rates: PREVIOUS_DAY },
  { args: B, name: 'B', rates: PREVIOUS_DAY },
  { args: [...B, '--misma-moneda'], name: 'B con --misma-moneda', rates: PREVIOUS_DAY },
  { args: FCE_B, name: 'FCE B', rates: PREVIOUS_DAY },
] as const;

const el = (date: string) => {
  const [day, month, year] = date.split('/').map(Number);

  vi.setSystemTime(new Date(Date.UTC(year!, month! - 1, day, 15)));
};
const mensual = async (args: readonly string[], ...more: readonly string[]): Promise<Json> => {
  const result = await programar(args, FIRST, '--repetir', 'mensual', '--json', ...more);

  expect(result.code, result.stderr).toBe(0);

  return jsonOf(result);
};
const readSent = (...tags: readonly string[]) =>
  emissions().map(({ body }) => tags.map((tag) => readTag(body, tag)).find(Boolean));
/** Lo que recibió ARCA de cada una: la cotización, la moneda y el total en la moneda. */
const sentRates = () => readSent('MonCotiz', 'Moneda_ctz').map(Number);
const sentTotals = () => readSent('ImpTotal', 'Imp_total').map(Number);
const plain = (text: string) => stripAnsi(text).replace(/[│┃╏\s]+/g, ' ');

beforeEach(() => arcaLedger().quote(RATES));

it.each(FAMILIES)('$name en dólares: cada mes sale con su cotización y el mismo total', async ({ args, rates }) => {
  const { total } = await mensual(args);

  for (const date of MONTHS) {
    el(date);

    const { code, json } = await correr();

    expect(json, date).toMatchObject({ emitidos: 1, sinEmitir: 0 });
    expect(code).toBe(0);
  }

  expect(sentRates()).toEqual(rates);
  expect(sentTotals()).toEqual([total, total, total]);
  expect(readSent('MonId', 'Moneda_Id')).toEqual(['DOL', 'DOL', 'DOL']);
  expect(arcaLedger().authorizations).toHaveLength(3);
});

it('sin `--repetir` va la escrita: si ya no es la de ese día, el ARCA falso la rechaza', async () => {
  expect((await programar([...B, '--cotizacion-moneda', '1450'], FIRST)).code).toBe(0);
  el(FIRST);

  expect(outcomes((await correr()).json)).toEqual(['sin-emitir: rechazado']);
  expect(sentRates()).toEqual([1450]);
});

it('la cotización de la config no la fija, ni la de antes ni la que se pone después', async () => {
  writeConfig({ cotizacionPorDefecto: 999, monedaPorDefecto: 'DOL' });

  const saved = await mensual(B);

  expect(JSON.stringify(saved)).not.toMatch(/999/);

  for (const [index, date] of MONTHS.entries()) {
    writeConfig({ cotizacionPorDefecto: 900 + index });
    el(date);
    expect((await correr()).json, date).toMatchObject({ emitidos: 1 });
  }

  expect(sentRates()).toEqual(PREVIOUS_DAY);
});

it('un ítem guardado en dólares: el precio y la cotización de cada mes', async () => {
  await run('items', 'agregar', 'Abono', '--precio', '10', '--alias', 'abono', ...DOLLARS);
  await mensual(['fc', '--item', '@abono|1', '--cs', '--cfinal', ...DOLLARS]);
  el(MONTHS[0]);
  await correr();
  await run('items', 'editar', 'abono', '--precio', '12');
  el(MONTHS[1]);
  await correr();

  expect(sentTotals()).toEqual([10, 12]);
  expect(sentRates()).toEqual(PREVIOUS_DAY.slice(0, 2));
});

it.each([
  ['B', B, 'FEParamGetCotizacion', 1650],
  // Con la fecha en que tenía que salir, ARCA pide la del día hábil anterior a esa.
  ['B con --misma-moneda', [...B, '--misma-moneda'], 'FEParamGetCotizacion', 1600],
  ['E de servicios', FAMILIES[0].args, 'FEXGetPARAM_MON_CON_COTIZACION', 1600],
])(
  '%s: si ARCA no contesta la cotización no sale con otra, y la serie sigue',
  async (_name, args, operation, february) => {
    const { id } = await mensual(args);

    el(MONTHS[0]);
    await correr();
    el(MONTHS[1]);
    arcaIsDown([operation]);

    const { code, json } = await correr();

    expect(outcomes(json)).toEqual(['sin-emitir: arca-no-contesta']);
    expect(code).toBe(1);
    expect((json.resultados as readonly Json[])[0]!.mensaje).toMatch(/se sigue repitiendo.*15\/03\/2027/i);
    expect(emissions()).toHaveLength(1);
    expect(rows().map(({ estado }) => estado)).toEqual(['emitido', 'sin-enviar', 'programado']);

    arca().respond(() => undefined);

    // La persona la manda dos días después.
    arcaLedger().quote({ ...RATES, 20270216: 1650 });
    el('17/2/2027');

    const missed = rows().find(({ estado }) => estado === 'sin-enviar')!.id;

    expect(missed).not.toBe(id);

    const retried = await run('pendientes', 'reintentar', missed, '--emitir', '--testing', '--json');

    expect(jsonOf(retried)).toMatchObject({ emitidos: 1 });
    el(MONTHS[2]);
    expect((await correr()).json).toMatchObject({ emitidos: 1 });
    expect(sentRates()).toEqual([1500, february, 1700]);
  },
);

it('si con la cotización de un mes pasa el tope para no identificar al consumidor final, ese mes no sale', async () => {
  // USD 6.000: $ 8.700.000 al programarlo.
  await mensual(['fb', '-m', '6000', '--cs', '--cfinal', ...DOLLARS]);

  for (const date of MONTHS) {
    el(date);
    await correr();
  }

  expect(sentRates()).toEqual([1500, 1600]);
  expect(rows().map(({ estado }) => estado)).toContain('sin-enviar');
  expect(await lista()).toEqual(expect.arrayContaining([expect.objectContaining({ programadaPara: '2027-04-15' })]));
});

it.each([
  ['la moneda', B, { codigoMoneda: 'PES' }],
  ['el total', B, { montoTotal: 1001 }],
  ['la forma de pago', B, { mismaMoneda: true }],
  ['la moneda de una E', FAMILIES[0].args, { codigoMoneda: 'PES' }],
])('con %s distinto en lo guardado no sale', async (_name, args, change) => {
  const { id } = await mensual(args);
  const pending = (await queue().find(id as string))!;

  el(FIRST);
  await queue().record(pending, { entrada: { ...pending.entrada, ...change }, fecha: '2027-01-15', hecho: 'toca' });

  const result = await run('pendientes', 'reintentar', pending.id, '--emitir', '--testing', '--json');

  expect(result.stdout).toMatch(/ya no quedaría igual a lo que viste al programarlo/);
  expect(emissions()).toEqual([]);
});

describe('lo que se ve', () => {
  const EACH_MONTH = /El total es en dólares .*: cada mes va la cotización oficial de ARCA de ese momento/;

  it.each([
    ['B', [...B], '1.450'],
    ['E de servicios', [...FAMILIES[0].args], '1.450'],
    ['E de bienes', [...FAMILIES[1].args], '1.455'],
  ])('%s: antes de confirmar, la de hoy es solo de referencia', async (_name, args, today) => {
    const questions = person({ emit: true });
    const { stderr, stdout } = await run(...args, '--programar', FIRST, '--repetir', 'mensual', '--testing');
    const shown = plain(`${stdout}${stderr}`);

    expect(plain(questions[0]!.shown)).toMatch(EACH_MONTH);
    expect(shown).toContain(`La cotización de la vista previa (${today}) es la de hoy, de referencia`);
    // Lo que manda a escribirla.
    expect(shown).not.toMatch(/--cm\b|--cotizacion-moneda/);
    // El total, en su moneda y nunca pasado a pesos.
    expect(shown).not.toMatch(/en pesos/);
  });

  it('la lista, `ver` y el --json', async () => {
    const saved = await mensual(B);

    expect((saved.avisos as readonly string[]).join(' ')).toMatch(/es la de hoy, de referencia/);
    expect(saved).toMatchObject({ moneda: 'DOL', repetir: 'mensual' });
    expect(plain(seen(await run('programadas')))).toMatch(EACH_MONTH);
    expect(plain(seen(await run('programadas', 'ver', saved.id as string)))).toMatch(EACH_MONTH);
    expect(await lista()).toMatchObject([{ moneda: 'DOL', total: saved.total as number }]);
  });

  it('al salir, los avisos no mandan a escribir la cotización', async () => {
    await mensual(B);
    el(FIRST);

    const { stdout } = await correr();

    expect(stdout).not.toMatch(/--cm\b|--cotizacion-moneda/);
  });

  it('en pesos no se habla de la cotización', async () => {
    const questions = person({ emit: true });

    await run(...FC, '--programar', FIRST, '--repetir', 'mensual', '--testing');
    expect(questions[0]!.shown).not.toMatch(/cotización/);
  });
});

describe('la cotización escrita', () => {
  const NOT_WRITTEN = /`--repetir` no va con `--cotizacion-moneda`.*cada mes va la oficial/;

  afterEach(() => expect(rows()).toEqual([]));

  it.each([
    ['B', [...B, '--cotizacion-moneda', '1450']],
    ['B con --cm', [...B, '--cm', '1450']],
    ['E', [...E, '--cotizacion-moneda', '1450']],
    ['un ítem guardado', ['fc', '--item', '@abono|1', '--cs', '--cfinal', ...DOLLARS, '--cm', '1450']],
  ])('%s: con `--repetir` es un error', async (_name, args) => {
    await run('items', 'agregar', 'Abono', '--precio', '10', '--alias', 'abono', ...DOLLARS);

    const result = await programar(args, FIRST, '--repetir', 'mensual');

    expect(result.code).toBe(1);
    expect(plain(seen(result))).toMatch(NOT_WRITTEN);
  });

  it('sin `--repetir` se sigue pidiendo', async () => {
    for (const args of [B, [...E], [...E, '--misma-moneda']]) {
      const result = await programar(args, FIRST);

      expect(result.code).toBe(1);
      expect(plain(seen(result))).toMatch(/Para programar en moneda extranjera hay que escribir la cotización/);
    }
  });
});
