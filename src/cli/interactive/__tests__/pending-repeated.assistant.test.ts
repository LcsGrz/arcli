import { describe, expect, it, vi } from 'vitest';

import type { StoredPending } from '../../../modules/pending/pending-store';
import { arca, arcaIsDown, MINUTE, queue, rows, run, savedVoucher } from '../../commands/__tests__/pendientes.fixture';
import {
  arcaLedger,
  authorized,
  backThen,
  FC,
  NEXT,
  savedState,
  SERVICES,
  unconfirmed,
  unsent,
} from '../../commands/__tests__/pendientes.reintentar.fixture';

import { ENTER, press } from './assistant-screen';
import {
  aboveMenu,
  asked,
  backToMenu,
  buttonShown,
  choose,
  holdLooks,
  offers,
  openAssistant,
  openPendings,
  seenText,
  sentByAssistant,
  shownText,
  until,
  usePendingAssistant,
  verified,
} from './pending-menu.fixture';

/**
 * Un pendiente que ya se cargó de nuevo a mano, en el asistente: no sale solo, se ve por qué y se resuelve ahí, sin
 * comandos ni ids. Lo que decide si se retiene, en src/modules/pending/__tests__/pending-retry.chain.test.ts.
 */
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn() }));

usePendingAssistant();

const EMIT_ALL = /Emitir todos/i;
const OTHER_SALE = /Es otra venta, emitirla/;
const DISCARD = /Descartarlo/;
const stateOf = (pending: StoredPending) => savedState(pending)[0];
/** Con la fecha de la que se cargó después: ARCA la sigue aceptando y no se pregunta otra. */
const TODAY = { ago: 120 * MINUTE };
const HELD = 'a-revisar (dudoso)';
const lastCae = () => arcaLedger().authorizations.at(-1)!.cae;
const optionOf = (name: string) => (name === 'fc' ? /Factura C/ : /Factura (de exportación )?E/);
const confirmation = () => until(() => expect(shownText()).toMatch(/¿Emitimos .*\?/));

/** La misma venta, cargada a mano y emitida. */
async function emitByHand(args: readonly string[]): Promise<string> {
  const { code, stderr } = await run(...args, '--emitir', '--json');

  expect(code, stderr).toBe(0);

  return lastCae();
}

/** ARCA no contestó antes de mandarla y se dejó pendiente. */
async function leave(args: readonly string[]): Promise<StoredPending> {
  arcaIsDown(['FECompConsultar', 'FECompUltimoAutorizado']);

  const known = new Set(rows().map(({ id }) => id));

  await backThen(TODAY.ago, () => run(...args, '--emitir', '--json', '--dejar-pendiente'));
  arca().respond(() => undefined);

  const row = rows().find(({ id }) => !known.has(id));

  expect(row).toMatchObject({ estado: 'sin-enviar', origen: 'cola' });

  return (await queue().find(row!.id))!;
}

/** Lo que se dijo desde que se eligió, sin la leyenda de la lista, que sí nombra los comandos de la terminal. */
const saidAfter = (start: string) => seenText().slice(seenText().lastIndexOf(start));

function expectForAssistant(message: string): void {
  expect(message).toContain('en los pendientes del menú');
  expect(message).not.toMatch(/arcli pendientes|--es-otra-venta/);
}

describe.each(SERVICES)('$name: uno que después se cargó de nuevo y se emitió', ({ args, name }) => {
  /** Lo intenta emitir y queda retenido. */
  async function hold(): Promise<{ readonly cae: string; readonly pending: StoredPending }> {
    const pending = await unsent(args, TODAY);
    const cae = await emitByHand(args);

    await openAssistant();
    await openPendings();
    await choose(EMIT_ALL);
    await until(() => expect(stateOf(pending)).toBe(HELD));
    await until(() => expect(seenText()).toContain('no se mandó. Después de cargarlo se emitió una venta igual'));

    return { cae, pending };
  }

  it('"Emitir todos" no lo manda: dice cuál es la otra y qué elegir, y queda en la lista', async () => {
    const { cae } = await hold();
    const message = saidAfter('no se mandó. Después de cargarlo');

    expect(message).toContain(cae);
    expect(message).toContain('"Descartarlo"');
    expect(message).toContain('"Es otra venta, emitirla"');
    expectForAssistant(message);
    expect(sentByAssistant()).toEqual([]);

    await backToMenu();
    expect(aboveMenu()).toEqual([expect.stringMatching(/^1 comprobante pendiente/)]);
    await openPendings();
    expect(await offers(EMIT_ALL)).toBe(false);
    await choose(optionOf(name));
    await asked();
    expect(shownText()).toContain(cae);
    expect(await offers(OTHER_SALE)).toBe(true);
    expect(await offers(DISCARD)).toBe(true);
    expect(await offers(/^\W*Emitirlo/)).toBe(false);
  });

  it('si es otra venta, lo confirma viendo la emitida y sale una', async () => {
    const { cae, pending } = await hold();

    await backToMenu();
    await openPendings();
    await choose(optionOf(name), OTHER_SALE);
    await confirmation();
    expect(shownText()).toContain(cae);
    expect(shownText()).toContain('Este va como otra venta.');
    expect(sentByAssistant()).toEqual([]);

    await choose(/Emitirlo/);
    await until(() => expect(stateOf(pending)).toBe('emitido'));
    expect(authorized()).toEqual([NEXT, NEXT + 1]);
    await until(() => expect(seenText()).toContain(lastCae()));
  });

  it('si en la confirmación se vuelve, sigue retenido y "Emitir todos" no lo ofrece', async () => {
    const { pending } = await hold();

    await backToMenu();
    await openPendings();
    await choose(optionOf(name), OTHER_SALE);
    await confirmation();
    await choose(/Volver/);
    await asked();

    expect(stateOf(pending)).toBe(HELD);
    expect(await offers(EMIT_ALL)).toBe(false);
    expect(sentByAssistant()).toEqual([]);
  });

  it('si es la misma, se descarta y no sale nada', async () => {
    const { cae, pending } = await hold();

    await backToMenu();
    await openPendings();
    await choose(optionOf(name), DISCARD);
    await until(() => expect(shownText()).toMatch(/descart/i));
    expect(shownText()).toContain(cae);
    await choose(/^\W*Sí/);
    await until(() => expect(stateOf(pending)).toBe('descartado (persona)'));
    await backToMenu();

    expect(aboveMenu()).toEqual([]);
    expect(authorized()).toEqual([NEXT]);
    expect(sentByAssistant()).toEqual([]);
  });
});

it('con varios iguales, dice que la emitida puede ser cualquiera, también al confirmar que es otra venta', async () => {
  const pendings = [await leave(FC), await leave(FC)];
  const cae = await emitByHand(FC);

  await openAssistant();
  await openPendings();
  await choose(EMIT_ALL);
  await confirmation();
  await choose(/Emitirlo/);
  await until(() => expect(pendings.map(stateOf).sort()).toEqual([HELD, 'emitido']));

  const EVERY = 'Cargaste también otro igual, y la emitida puede ser cualquiera de los 2.';

  await until(() => expect(seenText()).toContain(EVERY));

  const message = saidAfter(EVERY);

  expectForAssistant(message);
  expect(message).toMatch(
    /Elegilo en los pendientes del menú\. Si es alguno.*"Descartarlo".*Si no es ninguno.*"Es otra venta, emitirla"/,
  );

  await backToMenu();
  await openPendings();
  await choose(/Factura C/, OTHER_SALE);
  await confirmation();
  expect(shownText()).toContain(cae);
  expect(shownText()).toContain(`${EVERY} Emitilo solo si no es ninguno.`);
  expect(sentByAssistant()).toHaveLength(1);
  expect(authorized()).toEqual([NEXT, NEXT + 1]);
});

it('si la igual está sin confirmar, no sale y dice que primero se resuelva esa', async () => {
  const pending = await unsent(FC, TODAY);
  // Recién mandada: aunque su número figure libre, todavía puede llegar.
  const later = await unconfirmed(FC, { ago: MINUTE });

  await openAssistant();
  await verified();
  await openPendings();
  // El que no tiene número es el que se cargó antes.
  await choose(/Factura C del punto de venta/, /^\W*Emitirlo/);

  const WAITS = 'Después de cargarlo se cargó una venta igual';

  await until(() => expect(seenText()).toContain(WAITS));
  await asked();
  expect(saidAfter(WAITS)).toContain('Primero resolvé esa: elegila en los pendientes del menú.');
  expectForAssistant(saidAfter(WAITS));
  expect([stateOf(pending), stateOf(later)]).toEqual(['sin-enviar', 'sin-confirmar']);
  expect(sentByAssistant()).toEqual([]);
});

it('cargar de nuevo la que se verificó emitida y todavía no se dijo: no se manda, y se cierra una sola vez', async () => {
  const pending = await unconfirmed(FC, { arrives: true });
  const release = holdLooks();

  await openAssistant();
  await buttonShown();
  await choose(/^Emitir factura/, /Factura C/, /Consumidor final/, /Servicios/);
  await press(...'1000', ENTER);
  await until(() => expect(shownText()).toMatch(/opcional/));
  await press(ENTER);
  release();
  await until(async () => expect(await savedVoucher(lastCae())).toBeTruthy());
  expect(stateOf(pending)).toBe('sin-confirmar');

  await choose(/Sí, emitir ahora/);
  await until(() => expect(shownText()).toContain('¿Es otra venta?'));
  expect(shownText()).toContain(lastCae());
  await choose(/No, ya está emitida/);
  await backToMenu();

  expect(sentByAssistant()).toEqual([]);
  expect(authorized()).toEqual([NEXT]);
  expect(savedState(pending)).toEqual(['emitido', NEXT]);
  expect(aboveMenu()).toEqual([]);
});

it('se cortó una que salió y con ARCA caída se dejó pendiente la misma: "Emitir todos" no manda otra', async () => {
  const cut = await unconfirmed(FC, { ago: 180 * MINUTE, arrives: true });
  const pending = await leave(FC);

  await openAssistant();
  await openPendings();
  await choose(EMIT_ALL);
  await until(() => expect([stateOf(cut), stateOf(pending)]).toEqual(['emitido', HELD]));

  const FOUND = 'Cuando lo cargaste había una venta igual pendiente';

  await until(() => expect(seenText()).toContain(FOUND));
  await asked();
  expect(saidAfter(FOUND)).toContain(lastCae());
  expect(saidAfter(FOUND)).toContain('Comparalo con el tuyo y elegilo en los pendientes del menú. Si es el mismo');
  expectForAssistant(saidAfter(FOUND));
  expect(sentByAssistant()).toEqual([]);
  expect(authorized()).toEqual([NEXT]);
});
