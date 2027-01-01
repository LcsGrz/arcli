import { beforeEach, describe, expect, it, vi } from 'vitest';

import { arca, run, writeConfig } from '../../commands/__tests__/pendientes.fixture';
import { FC, unsent } from '../../commands/__tests__/pendientes.reintentar.fixture';
import { hasScheduled } from '../scheduled.flow';

import { DOWN, lines, press, text, UP } from './assistant-screen';
import {
  aboveMenu,
  asked,
  backToMenu,
  choose,
  newVersion,
  openAssistant,
  shownText,
  until,
  usePendingAssistant,
} from './pending-menu.fixture';

/** El aviso de la cuota y la recategorización en Inicio, en la pantalla de verdad. ARCA y npm no contestan. */

vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn() }));

vi.mock('../scheduled.flow', async (original) => ({
  ...(await original<typeof import('../scheduled.flow')>()),
  hasScheduled: vi.fn(async () => false),
}));

usePendingAssistant();

const MONOTRIBUTO = { emisor: { condicionIva: 'responsable-monotributo' }, entornoPorDefecto: 'produccion' } as const;
const QUOTA = '   La cuota del monotributo vence el 20/11.';
const ANY = /monotributo vence|recategorizarte/;

const on = (day: string) => vi.setSystemTime(new Date(`${day}T15:00:00Z`));
const openHome = (rows = 24) => openAssistant({ columns: 80, rows });
/** Las filas de la barra a la pregunta. */
const header = () => {
  const shown = lines();
  const bar = shown.findIndex((line) => line.startsWith('━━'));

  expect(bar, shown.join('\n')).toBeGreaterThanOrEqual(0);

  return shown.slice(
    bar,
    shown.findIndex((line) => line.startsWith('? ')),
  );
};
/** Está todo, una sola vez, de la barra a la ayuda de teclas. */
function expectWholeHome(notice: string): void {
  expect(header()).toEqual([expect.stringContaining('COMPROBANDO ARCA'), notice, '']);

  for (const row of [/^..Emitir factura/, /^..Consultas/, /^..Configuración/, /^..Salir$/, /⏎ elegir/]) {
    expect(
      lines().filter((line) => row.test(line)),
      lines().join('\n'),
    ).toHaveLength(1);
  }
}

beforeEach(() => {
  writeConfig(MONOTRIBUTO);
  arca().respond((operation) => (operation === 'FEDummy' ? 'cuelga' : undefined));
});

describe('en 80x24, sin esperar a ARCA ni a npm', () => {
  it.each([
    ['2026-11-18', QUOTA],
    ['2026-12-21', '   La cuota del monotributo vence el 20/12 y puede pasar al día hábil siguiente.'],
    ['2027-01-25', '   Hasta el 05/02 podés recategorizarte. Mirá cuánto facturaste en Consultas.'],
  ])('el %s: una línea debajo de la barra, con el menú entero', async (day, notice) => {
    on(day);
    await openHome();

    expectWholeHome(notice);
    await press(DOWN, DOWN, UP);
    expectWholeHome(notice);
  });

  it('con varios CUIT también entra', async () => {
    await run('emisores', 'agregar', '30709965812', '--alias', 'estudio');
    await openHome();

    expectWholeHome(QUOTA);
    expect(shownText()).toContain('Cambiar de CUIT');
  });

  it('la versión nueva llega con el menú abierto y nada se corre', async () => {
    await openHome();
    newVersion();
    await until(() => expect(aboveMenu()).toEqual([expect.stringMatching(/^Actualizar a/)]));
    await press(DOWN, UP);

    expectWholeHome(QUOTA);
  });

  // El menú más alto: ocupa las 24 filas.
  it('con "Programados" y la versión nueva también entra', async () => {
    vi.mocked(hasScheduled).mockResolvedValue(true);
    await openHome();

    expectWholeHome(QUOTA);
    newVersion();
    await until(() => expect(aboveMenu()).toEqual([expect.stringMatching(/^Actualizar a/)]));
    await press(...Array.from({ length: 12 }, () => DOWN), UP, UP);

    expectWholeHome(QUOTA);
    expect(shownText()).toContain('Programados');
    expect(text().match(/¿Qué querés hacer\?/g)).toHaveLength(1);
    vi.mocked(hasScheduled).mockResolvedValue(false);
  });

  it('con el de pendientes y la versión nueva, entero', async () => {
    await unsent(FC, { environment: 'produccion' });
    newVersion();
    arca().respond(() => undefined);
    await openHome();
    await until(() => expect(aboveMenu()).toHaveLength(2));

    expect(header()[1]).toBe(QUOTA);
    expect(lines().filter((line) => /Salir$/.test(line))).toHaveLength(1);
  });
});

it('no sale dos veces al volver al menú', async () => {
  await openHome(40);
  await choose(/^Emitir factura/);
  await asked();
  await backToMenu();

  expect(text().match(new RegExp(ANY, 'g'))).toHaveLength(1);
});

it.each([
  ['fuera de fecha', '2026-11-21', MONOTRIBUTO],
  ['apagado', '2026-11-18', { ...MONOTRIBUTO, monotributo: { avisos: false } }],
  ['en testing', '2026-11-18', { ...MONOTRIBUTO, entornoPorDefecto: 'testing' }],
  ['responsable inscripto', '2026-11-18', { ...MONOTRIBUTO, emisor: { condicionIva: 'responsable-inscripto' } }],
  ['sin saberlo', '2026-11-18', { ...MONOTRIBUTO, emisor: {} }],
])('%s, nada', async (_name, day, config) => {
  on(day);
  writeConfig(config);
  await openHome();

  expect(text()).not.toMatch(ANY);
});

it('se apaga desde Configuración y la barra que sigue ya no lo trae', async () => {
  await openHome(40);
  await choose(/^Configuración/, /^Modificar configuración/, /Recordar la cuota y la recategorización/, /^No$/);
  await asked();
  await backToMenu();

  expect(shownText()).not.toMatch(ANY);
});
