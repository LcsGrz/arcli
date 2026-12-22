import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import {
  arcaLedger,
  authorized,
  DAY,
  emissions,
  FC,
  FC_ELSEWHERE,
  FE,
  NEXT,
  savedState,
  unconfirmed,
  unsent,
} from '../../commands/__tests__/pendientes.reintentar.fixture';
import { REPEATED_SIGNAL_MS } from '../../interruption';

import { ended, pause } from './assistant-screen';
import {
  aboveMenu,
  backToMenu,
  BUTTON,
  choose,
  holdEmissions,
  holdLooks,
  leave,
  looks,
  openAssistant,
  openPendings,
  seenText,
  sentByAssistant,
  shownText,
  until,
  usePendingAssistant,
} from './pending-menu.fixture';

/**
 * Ctrl+C sin una pregunta abierta, mientras el asistente emite los pendientes: antes de mandar vuelve sin emitir y, con
 * algo mandado, lo mismo que en `arcli pendientes reintentar`. La señal se simula con `process.emit`, y `process.kill` no
 * hace nada: una señal reenviada no corta al worker.
 */
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn() }));

usePendingAssistant();

/** Nunca de uno que se pudo haber mandado. */
const DENIED = /no se (emitió|envió|mandó) nada/i;

let kill: MockInstance<typeof process.kill>;

beforeEach(() => {
  kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
});

afterEach(() => {
  kill.mockRestore();
});

const interrupt = () => process.emit('SIGINT', 'SIGINT');

async function confirmAll(): Promise<void> {
  await choose(/Emitir todos/i);
  await until(() => expect(shownText()).toMatch(/¿Emitimos .*\?/));
  await choose(/Emitirl[oa]s?\b/i);
}

describe('Ctrl+C mientras se emiten los pendientes', () => {
  it('consultando en ARCA, antes de confirmar: vuelve sin emitir y no se cierra', async () => {
    const pending = await unconfirmed(FC);

    await openAssistant();
    await openPendings({ isVerified: true });

    const before = looks();
    const release = holdLooks();

    await choose(/Emitir todos/i);
    await until(() => expect(looks()).toBeGreaterThan(before));
    interrupt();
    // Sin que ARCA conteste.
    await backToMenu();
    release();

    expect(sentByAssistant()).toEqual([]);
    expect(savedState(pending)).toEqual(['sin-confirmar', NEXT]);
    expect(aboveMenu()).toEqual([expect.stringMatching(BUTTON)]);
    expect(kill).not.toHaveBeenCalled();
    expect(ended()).toBe(false);
    await leave();
  });

  it('consultando, con uno que ya se había guardado al consultarlo: lo dice igual', async () => {
    // Más viejo: se consulta primero.
    const arrived = await unconfirmed(FC, { ago: DAY + 60_000 });
    const other = await unconfirmed(FC_ELSEWHERE);

    await openAssistant();
    await openPendings({ isVerified: true });
    // La solicitud que se había mandado llega tarde: ARCA la autoriza ahora.
    arcaLedger().answer('FECAESolicitar', emissions().at(-2)!.body);

    const before = looks();
    // Solo la consulta del otro, que es del punto de venta 4.
    const release = holdLooks((body) => /PtoVta>4</.test(body));

    await choose(/Emitir todos/i);
    await until(() => expect(looks()).toBeGreaterThan(before + 1));
    await until(() => expect(savedState(arrived)[0]).toBe('emitido'));
    interrupt();
    await backToMenu();
    release();

    expect(savedState(arrived)[0]).toBe('emitido');
    expect(savedState(other)[0]).toBe('sin-confirmar');
    expect(seenText()).toContain(arcaLedger().authorizations[0]?.cae);
    expect(seenText()).not.toMatch(DENIED);
    expect(sentByAssistant()).toEqual([]);
  });

  it('con uno mandado: espera su respuesta, lo dice, y no manda el que sigue', async () => {
    const pendings = [await unconfirmed(FC), await unsent(FE)];
    const states = () => pendings.map((pending) => savedState(pending)[0]);

    await openAssistant();
    await openPendings();

    const release = holdEmissions();

    await confirmAll();
    await until(() => expect(sentByAssistant()).toHaveLength(1));
    interrupt();
    await until(() => expect(seenText()).toMatch(/esperamos a que ARCA conteste/i));
    release();
    await until(() => expect(states()).toContain('emitido'));
    await backToMenu();

    expect(authorized()).toHaveLength(1);
    expect(sentByAssistant()).toHaveLength(1);
    expect(states().filter((state) => state !== 'emitido')).toHaveLength(1);
    expect(seenText()).toContain(arcaLedger().authorizations[0]?.cae);
    expect(seenText()).not.toMatch(DENIED);
    expect(aboveMenu()).toEqual([expect.stringMatching(/^1 comprobante pendiente(?!s)/)]);
  });

  it('dos veces: deja de esperar, dice que puede estar emitido y termina', async () => {
    const pending = await unconfirmed(FC);

    await openAssistant();
    await openPendings();
    holdEmissions();
    await confirmAll();
    await until(() => expect(sentByAssistant()).toHaveLength(1));
    interrupt();
    await pause(REPEATED_SIGNAL_MS + 50);
    interrupt();
    await until(() => expect(kill).toHaveBeenCalledWith(process.pid, 'SIGINT'));

    expect(seenText()).toMatch(/puede estar emitido|no se sabe si se emitió/i);
    expect(seenText()).not.toMatch(DENIED);
    expect(savedState(pending)).toEqual(['sin-confirmar', NEXT]);
  });
});
