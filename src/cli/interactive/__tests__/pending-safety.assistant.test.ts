import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as realSetTimeout } from 'node:timers';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { pendingDatabaseFile } from '../../../testing/pending-database';
import { arca, location, savedVoucher, writeConfig } from '../../commands/__tests__/pendientes.fixture';
import {
  arcaLedger,
  DAY,
  doubtful,
  emissions,
  FC,
  FC_ELSEWHERE,
  NEXT,
  savedState,
  TOO_OLD,
  unconfirmed,
  unsent,
} from '../../commands/__tests__/pendientes.reintentar.fixture';
import { REPEATED_SIGNAL_MS } from '../../interruption';
import { createPendingWatch } from '../pending-watch';

import { ended, ENTER, openScreen, pause, press, running } from './assistant-screen';
import {
  aboveMenu,
  asked,
  backToMenu,
  BUTTON,
  button,
  buttonShown,
  choose,
  holdEmissions,
  holdLogin,
  holdLooks,
  leave,
  looks,
  openAssistant,
  openPendings,
  otherInArca,
  seenText,
  sentByAssistant,
  shownText,
  until,
  usePendingAssistant,
  verified,
  verifying,
} from './pending-menu.fixture';

/**
 * Lo que no puede salir mal con los pendientes en el asistente: que se emita sin que se haya visto qué se emite, o en otro
 * entorno; que se pierda el ticket de ARCA o el aviso de uno que resultó emitido; y que Ctrl+C cierre ARCLI.
 */
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn() }));

/** El plazo de la verificación, para no esperar 30 s. */
const limit = vi.hoisted(() => ({ ms: undefined as number | undefined }));

vi.mock('../../../lib/time/times', async (original) => {
  const times = await original<typeof import('../../../lib/time/times')>();

  return {
    ...times,
    get VERIFY_LIMIT_MS() {
      return limit.ms ?? times.VERIFY_LIMIT_MS;
    },
  };
});

usePendingAssistant();

const EMIT_ALL = /Emitir todos/i;
const EMIT_IT = /^\W*Emitirlo/i;
const DISCARD = /Descartarlo/i;
const CONFIRMATION = /¿Emitimos .*\?/;
const LOGIN_TIMEOUT = 15_000;

let kill: MockInstance<typeof process.kill>;

beforeEach(() => {
  limit.ms = undefined;
  kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
});

afterEach(() => {
  kill.mockRestore();
});

const caeOf = () => arcaLedger().authorizations[0]?.cae ?? 'ninguno';
const confirmation = () => until(() => expect(shownText()).toMatch(CONFIRMATION));
const logins = () => arca().requests.filter(({ operation }) => operation === 'loginCms').length;

/** Los tickets de ARCA guardados, por nombre. */
const tickets = () =>
  readdirSync(location().dataDirectory, { recursive: true })
    .map(String)
    .filter((name) => /(^|[\\/])TA-[^\\/]*\.json$/.test(name));

/** Sin ticket guardado, la próxima consulta pide uno. */
function forgetTickets(): void {
  const saved = tickets();

  expect(saved.length).toBeGreaterThan(0);
  saved.forEach((name) => rmSync(join(location().dataDirectory, name)));
}

describe('lo que se emite es lo que se vio', () => {
  it('uno que mientras se elegía quedó dudoso no se emite como otra venta: vuelve a la lista y lo dice', async () => {
    const pending = await unconfirmed(FC);

    otherInArca(pending, { CbteFch: '20261116' });

    const release = holdLooks();

    await openAssistant();
    await openPendings();
    await choose(/Factura C/, EMIT_IT);
    release();
    await until(() => expect(savedState(pending)[0]).toBe('a-revisar (dudoso)'));
    await until(() => expect(shownText()).toMatch(/¿Qué hacemos con los pendientes\?/));

    expect(shownText()).not.toMatch(CONFIRMATION);
    expect(seenText()).toMatch(/ahora está para revisar.*no se mandó/i);
    expect(sentByAssistant()).toEqual([]);
  });

  it.each([
    ['Emitir todos', [EMIT_ALL]],
    ['emitir uno', [/Factura C/, EMIT_IT]],
    ['descartar uno', [/Factura C/, DISCARD]],
  ])('si cambia el entorno con la lista abierta, %s no manda nada y vuelve a la lista', async (_name, steps) => {
    const pending = await unconfirmed(FC);

    await unsent(FC_ELSEWHERE, { environment: 'produccion' });
    await openAssistant();
    await openPendings();
    await asked();
    writeConfig({ entornoPorDefecto: 'produccion' });
    await choose(...steps);
    await until(() => expect(seenText()).toMatch(/cambió el entorno o el CUIT/i));
    await asked();

    expect(shownText()).not.toMatch(/¿Emitimos|¿Lo descartamos/);
    expect(sentByAssistant()).toEqual([]);
    expect(savedState(pending)[0]).toBe('sin-confirmar');
  });

  it('si cambia el CUIT con la lista abierta, tampoco', async () => {
    const pending = await unconfirmed(FC);

    await openAssistant();
    await openPendings();
    await asked();
    writeConfig({ cuit: '20222222223' });
    await choose(EMIT_ALL);
    await until(() => expect(seenText()).toMatch(/cambió el entorno o el CUIT/i));
    await asked();

    expect(shownText()).not.toMatch(CONFIRMATION);
    expect(sentByAssistant()).toEqual([]);
    expect(savedState(pending)[0]).toBe('sin-confirmar');
  });

  it('si el entorno cambia entre que se cuenta y se verifica, no se consulta con el otro', async () => {
    await unconfirmed(FC);

    const before = looks();
    const watch = createPendingWatch({});
    const refreshed = watch.refresh();

    writeConfig({ entornoPorDefecto: 'produccion' });
    await refreshed;
    await watch.settled();
    await watch.close();

    expect(looks()).toBe(before);
    openScreen();
  });
});

describe('el login de ARCA no se corta nunca', () => {
  it('saliendo mientras se verifica: el asistente termina y el ticket queda guardado', async () => {
    await unconfirmed(FC);
    forgetTickets();

    const before = logins();
    const release = holdLogin();

    await openAssistant();
    await verifying();
    await until(() => expect(logins()).toBe(before + 1));
    await choose(/^Salir$/);
    // Sin esperar el login.
    await until(() => expect(ended()).toBe(true));
    expect(seenText()).toContain('¡Hasta la próxima!');

    release();
    await until(() => expect(tickets().length).toBeGreaterThan(0));
  });

  it(
    'vence el plazo de la verificación con un flujo esperando el mismo login: el flujo sigue',
    async () => {
      limit.ms = 6000;
      await unconfirmed(FC);
      forgetTickets();

      const before = logins();
      const release = holdLogin();

      await openAssistant();
      await verifying();
      await until(() => expect(logins()).toBe(before + 1));
      await choose(/^Emitir factura/, /Factura C/, /Consumidor final/, /Servicios/);
      await press(...'1000', ENTER);
      // La verificación se da por vencida con el flujo esperando.
      await pause(limit.ms + 500);
      release();
      await until(() => expect(tickets().length).toBeGreaterThan(0));
      await pause(500);

      expect(logins()).toBe(before + 1);
      expect(seenText()).not.toMatch(/cancel|cortaste/i);
      await asked();
    },
    LOGIN_TIMEOUT * 2,
  );

  it('Ctrl+C en "Consultando los pendientes...": vuelve al menú y el ticket se guarda', async () => {
    const pendings = [await unsent(FC), await unsent(FC_ELSEWHERE)];

    forgetTickets();

    const before = logins();
    const release = holdLogin();

    await openAssistant();
    await openPendings();
    await choose(EMIT_ALL);
    await until(() => expect(logins()).toBe(before + 1));
    process.emit('SIGINT', 'SIGINT');
    // Sin que conteste el login.
    await backToMenu();
    expect(tickets()).toEqual([]);

    release();
    await until(() => expect(tickets().length).toBeGreaterThan(0));
    expect(logins()).toBe(before + 1);
    expect(sentByAssistant()).toEqual([]);
    expect(pendings.map((pending) => savedState(pending)[0])).toEqual(['sin-enviar', 'sin-enviar']);
    expect(kill).not.toHaveBeenCalled();
    await leave();
  });

  /** Lo que se hace con uno sin confirmar, después de que la verificación al abrir ya consultó. */
  it.each<[string, ReadonlyArray<RegExp>]>([
    ['emitiéndolo', [EMIT_ALL]],
    ['descartándolo', [/Factura C/, DISCARD]],
  ])('Ctrl+C con su consulta esperando el login, %s: el ticket se guarda', async (_name, steps) => {
    const pending = await unconfirmed(FC);

    await openAssistant();
    await openPendings({ isVerified: true });
    await asked();
    forgetTickets();

    const before = logins();
    const release = holdLogin();

    await choose(...steps);
    await until(() => expect(logins()).toBe(before + 1));
    process.emit('SIGINT', 'SIGINT');
    await backToMenu();

    release();
    await until(() => expect(tickets().length).toBeGreaterThan(0));
    expect(savedState(pending)).toEqual(['sin-confirmar', NEXT]);
    await leave();
  });
});

describe('uno que resultó emitido sigue en la cola hasta que se dijo', () => {
  it.each(['SIGINT', 'SIGTERM'] as const)(
    'si %s cierra ARCLI con otra emisión en curso, la próxima vez se dice con su CAE',
    async (signal) => {
      const pending = await unconfirmed(FC, { arrives: true });
      const release = holdLooks();

      await openAssistant();
      await buttonShown();
      await choose(/^Emitir factura/, /Factura C/, /Consumidor final/, /Servicios/);
      // Otra venta: la misma no se manda (pending-repeated.assistant.test.ts).
      await press(...'2000', ENTER);
      // Sin opcionales.
      await until(() => expect(shownText()).toMatch(/opcional/));
      await press(ENTER);
      release();
      // Ya está guardado el comprobante, pero todavía no se dijo.
      await until(async () => expect(await savedVoucher(caeOf())).toBeTruthy());

      const releaseEmission = holdEmissions();

      await choose(/Sí, emitir ahora/);
      await until(() => expect(sentByAssistant()).toHaveLength(1));
      process.emit(signal, signal);

      if (signal === 'SIGINT') {
        await pause(REPEATED_SIGNAL_MS + 50);
        process.emit(signal, signal);
      } else {
        releaseEmission();
      }

      await until(() => expect(kill).toHaveBeenCalledWith(process.pid, signal));
      await until(() => expect(ended()).toBe(true));
      releaseEmission();

      expect(seenText()).not.toContain(caeOf());
      expect(savedState(pending)).toEqual(['sin-confirmar', NEXT]);

      await openAssistant();
      await until(() => expect(seenText()).toContain(caeOf()));
      await until(() => expect(savedState(pending)).toEqual(['emitido', NEXT]));
    },
  );

  it('con la lista abierta, "Emitir todos" lo dice antes y no lo vuelve a mandar', async () => {
    const issued = await unconfirmed(FC, { arrives: true });
    const release = holdLooks();

    await openAssistant();
    await openPendings();
    await asked();
    release();
    await until(async () => expect(await savedVoucher(caeOf())).toBeTruthy());
    expect(savedState(issued)[0]).toBe('sin-confirmar');

    await choose(EMIT_ALL);
    await until(() => expect(savedState(issued)[0]).toBe('emitido'));
    await backToMenu();

    expect(seenText()).toContain(caeOf());
    expect(sentByAssistant()).toEqual([]);
  });

  it('dos iguales con el mismo número y uno solo en ARCA: se dice una vez y el otro sigue pendiente', async () => {
    const pendings = [await unconfirmed(FC), await unconfirmed(FC, { arrives: true })];
    const release = holdLooks();

    expect(arcaLedger().authorizations).toHaveLength(1);
    await openAssistant();
    await verifying();
    await choose(/^Emitir factura/);
    await asked();
    release();
    await until(async () => expect(await savedVoucher(caeOf())).toBeTruthy());
    await pause(300);
    await backToMenu();
    await until(() => expect(seenText()).toContain(caeOf()));
    await verified();

    expect(seenText().split(caeOf())).toHaveLength(2);
    expect(button()).toMatch(/^1 comprobante pendiente(?!s)/);
    expect(pendings.map((pending) => savedState(pending)[0]).toSorted()).toEqual(['emitido', 'sin-confirmar']);
    expect(sentByAssistant()).toEqual([]);
  });

  it('mientras no se dijo, el botón no lo cuenta', async () => {
    await unconfirmed(FC, { arrives: true });
    await unsent(FC_ELSEWHERE);
    await openAssistant();
    await until(() => expect(seenText()).toContain(caeOf()));
    await verified();

    expect(button()).toMatch(/^1 comprobante pendiente(?!s)/);
  });
});

describe('descartar', () => {
  it('Ctrl+C entre las dos consultas vuelve al menú y no descarta', async () => {
    const pending = await unconfirmed(FC);

    await openAssistant();
    await openPendings({ isVerified: true });
    await asked();

    const before = looks();

    // Con la espera de verdad entre las dos, que el fixture de los comandos saltea.
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(realSetTimeout as unknown as typeof setTimeout);
    await choose(/Factura C/, DISCARD);
    // ARCA contestó que el número está libre: se espera para volver a mirar.
    await until(() => expect(looks()).toBe(before + 1));
    await pause(300);
    expect(process.listenerCount('SIGINT')).toBeGreaterThan(0);
    process.emit('SIGINT', 'SIGINT');
    await backToMenu();
    await pause(100);

    expect(seenText()).not.toMatch(/¿Lo descartamos\?/);
    expect(savedState(pending)).toEqual(['sin-confirmar', NEXT]);
    expect(looks()).toBe(before + 1);
    expect(kill).not.toHaveBeenCalled();
    expect(ended()).toBe(false);
    await leave();
  });
});

describe('adentro del asistente no se mandan comandos para lo que se hace acá', () => {
  const COMMAND_ADVICE = /nombrá su id|--fecha\b|--es-otra-venta|pendientes (descartar|reintentar) [0-9a-f]{8}/;

  it('los que quedan afuera de "Emitir todos"', async () => {
    await unsent(FC);
    await doubtful(FC_ELSEWHERE);
    await openAssistant();
    await openPendings();
    await choose(EMIT_ALL);
    await confirmation();
    await choose(/^\W*Emitirlo$/);
    await backToMenu();

    expect(seenText()).toMatch(/quedó 1 afuera/i);
    expect(seenText()).not.toMatch(COMMAND_ADVICE);
  });

  it('el que se deja por la fecha', async () => {
    await unconfirmed(FC, { ago: TOO_OLD });
    await openAssistant();
    await openPendings();
    await choose(EMIT_ALL);
    await until(() => expect(shownText()).toMatch(/ARCA ya no acepta la fecha/));
    await choose(/Dejarlo pendiente/i);
    await until(() => expect(seenText()).toMatch(/ARCA no acepta su fecha/));
    await backToMenu();

    expect(seenText()).not.toMatch(COMMAND_ADVICE);
  });

  it('el que al consultarlo resulta dudoso', async () => {
    const pending = await unconfirmed(FC);

    await openAssistant();
    await openPendings({ isVerified: true });
    await asked();
    otherInArca(pending, { CbteFch: '20261116' });
    await choose(EMIT_ALL);
    await until(() => expect(savedState(pending)[0]).toBe('a-revisar (dudoso)'));
    await backToMenu();

    expect(seenText()).toMatch(/Es otra venta, emitirla/);
    expect(seenText()).not.toMatch(COMMAND_ADVICE);
  });

  it('el dudoso que se descubre al descartarlo', async () => {
    const pending = await unconfirmed(FC);

    await openAssistant();
    await openPendings({ isVerified: true });
    await asked();
    otherInArca(pending, { CbteFch: '20261116' });
    await choose(/Factura C/, DISCARD);
    await until(() => expect(shownText()).toMatch(/¿Lo descartamos\?/));
    await choose(/^\W*No/);
    await backToMenu();

    expect(seenText()).not.toMatch(COMMAND_ADVICE);
  });
});

describe('la base que no se puede leer, con su texto', () => {
  function breakDatabase(): void {
    const file = pendingDatabaseFile(location());

    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });
    writeFileSync(file, 'esto no es una base de datos');
  }

  const DAMAGED = 'La base de pendientes de testing está dañada.';

  it('al entrar', async () => {
    await unsent(FC, { ago: DAY });
    await openAssistant();
    await buttonShown();
    breakDatabase();
    await choose(BUTTON);
    await until(() => expect(seenText()).toContain(DAMAGED));
    await backToMenu();

    expect(seenText()).toContain('arcli ultimos');
    expect(aboveMenu()).toEqual([]);
  });

  it('al elegir qué hacer con uno', async () => {
    await unsent(FC);
    await openAssistant();
    await openPendings();
    await choose(/Factura C/);
    await asked();
    breakDatabase();
    await choose(EMIT_IT);
    await until(() => expect(seenText()).toContain(DAMAGED));
    await backToMenu();

    expect(seenText()).toContain('arcli ultimos');
    expect(sentByAssistant()).toEqual([]);
    expect(emissions().length).toBeGreaterThan(0);
  });

  afterEach(async () => {
    if (!ended()) {
      await backToMenu();
      await choose(/^Salir$/);
      await running();
    }
  });
});
