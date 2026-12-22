import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import type { VoucherRequest } from '../../../modules/billing/voucher-request';
import { wsfeRow } from '../../../modules/pending/__tests__/voucher-match.fixtures';
import type { StoredPending } from '../../../modules/pending/pending-store';
import { pendingDatabaseFile } from '../../../testing/pending-database';
import {
  arcaIsDown,
  location,
  mustRecord,
  neverSent,
  queue,
  savedVoucher,
  writeConfig,
} from '../../commands/__tests__/pendientes.fixture';
import {
  arcaLedger,
  doubtful,
  FC,
  FC_ELSEWHERE,
  FE,
  NEXT,
  rejected,
  savedState,
  SERVICES,
  unconfirmed,
  unsent,
} from '../../commands/__tests__/pendientes.reintentar.fixture';

import { CTRL_C, ended, ENTER, history, lines, marked, pause, press, running, writes } from './assistant-screen';
import {
  aboveMenu,
  asked,
  backToMenu,
  BUTTON,
  button,
  buttonShown,
  choose,
  goTo,
  holdLooks,
  inMenu,
  leave,
  looks,
  newVersion,
  noNewVersion,
  openAssistant,
  openPendings,
  seenText,
  sentByAssistant,
  shownText,
  until,
  usePendingAssistant,
  verified,
  VERIFYING,
  verifying,
} from './pending-menu.fixture';

/**
 * Los pendientes en el menú del asistente: el botón, y lo que se verifica en ARCA al abrir. Lo que no puede pasar nunca es
 * que abrirlo emita algo, ni que uno que resultó emitido desaparezca sin decirlo: eso último lo controla
 * `usePendingAssistant` al terminar cada test. La lista y lo que se hace con ellos, en pending-list.assistant.test.ts.
 */
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn() }));

usePendingAssistant();

const UPDATE = /^Actualizar a la versión 9\.9\.0$/;
const OPTIONS = [
  'Emitir factura',
  'Emitir recibo',
  'Repetir un comprobante anterior',
  'Emitir nota de crédito',
  'Emitir nota de débito',
  'Cargar un archivo',
  'Consultas',
  'Clientes',
  'Configuración',
  'Salir',
];

/** Las opciones del menú que se ven, sin la marca de las nuevas. */
const options = () =>
  lines()
    .slice(lines().findLastIndex((line) => line.startsWith('? ')) + 1)
    .filter((line) => /^(❯ | {2})\S/.test(line))
    .map((line) => line.slice(2).replace(' (nuevo)', ''));

const caeOf = (index = 0) => arcaLedger().authorizations[index]?.cae ?? 'ninguno';

/** En ARCA, su número lo tiene otro comprobante, o uno con esos cambios. */
function otherInArca({ solicitud }: StoredPending, changes: Readonly<Record<string, unknown>>): void {
  const sent = solicitud as VoucherRequest;

  arcaLedger().keep(
    'wsfe',
    { number: sent.CbteDesde, pointOfSale: sent.PtoVta, type: sent.CbteTipo },
    { ...wsfeRow(sent), CodAutorizacion: '76000000000009', ...changes },
  );
}

describe('el botón', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('con uno: "1 comprobante pendiente", arriba de las opciones de siempre', async () => {
    await unsent(FC);
    await openAssistant();
    await buttonShown();

    expect(aboveMenu()).toEqual([expect.stringMatching(/^1 comprobante pendiente(?!s)/)]);
    expect(options().slice(1)).toEqual(OPTIONS);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con varios los cuenta a todos: sin enviar, dudosos y rechazados', async () => {
    await unsent(FC);
    await doubtful(FC_ELSEWHERE);
    await rejected(['rc', '-m', '1000', '--cs', '--cfinal']);
    await openAssistant();
    await buttonShown();

    expect(aboveMenu()).toEqual([expect.stringMatching(/^3 comprobantes pendientes/)]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('al volver al menú se cuenta de nuevo', async () => {
    const first = await unsent(FC);

    await openAssistant();
    await buttonShown();
    await choose(/^Emitir factura/);
    // Otro ARCLI deja uno.
    await neverSent();
    await backToMenu();
    await until(() => expect(button()).toMatch(/^2 comprobantes pendientes/));

    await choose(/^Emitir factura/);
    // Y los descarta.
    for (const { estado, hallazgo, id, motivo } of await queue().list()) {
      await mustRecord(queue(), (await queue().find(id))!, {
        hecho: 'descartado',
        visto: { estado, hallazgo, motivo },
      });
    }
    await backToMenu();

    expect(savedState(first)[0]).toBe('descartado (persona)');
    await until(() => expect(aboveMenu()).toEqual([]));
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('cuenta los del entorno activo, también si cambia en Configuración', async () => {
    await unsent(FC);
    await unsent(FC, { environment: 'produccion' });
    await unsent(FC_ELSEWHERE, { environment: 'produccion' });
    await openAssistant();
    await buttonShown();

    expect(aboveMenu()).toEqual([expect.stringMatching(/^1 comprobante pendiente(?!s)/)]);
    // Los del otro se dicen adentro de la lista.
    expect(shownText()).not.toMatch(/producción/i);

    await choose(/^Configuración/);
    await asked();
    writeConfig({ entornoPorDefecto: 'produccion' });
    await backToMenu();
    await until(() => expect(button()).toMatch(/^2 comprobantes pendientes/));
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con --produccion, los de producción', async () => {
    await unsent(FC);
    await unsent(FC, { environment: 'produccion' });
    await unsent(FC_ELSEWHERE, { environment: 'produccion' });
    await openAssistant({ produccion: true });
    await buttonShown();

    expect(aboveMenu()).toEqual([expect.stringMatching(/^2 comprobantes pendientes/)]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si lleva la marca de las nuevas, no queda en la respuesta', async () => {
    await unsent(FC);
    await openAssistant();
    await openPendings();

    const answer = history().findLast((line) => line.startsWith('✔ ¿Qué querés hacer?'));

    expect(answer).toMatch(BUTTON);
    expect(answer).not.toContain('(nuevo)');
  });
});

describe('en una terminal de 80x24', () => {
  /** Todo a la vez, una sola vez, y nada que haya quedado de otro dibujo. */
  function expectWholeMenu(): void {
    const shown = lines();
    const times = (pattern: RegExp) => shown.filter((line) => pattern.test(line)).length;

    expect(aboveMenu(), shown.join('\n')).toHaveLength(2);
    expect(aboveMenu().filter((line) => UPDATE.test(line))).toHaveLength(1);
    expect(aboveMenu().filter((line) => BUTTON.test(line))).toHaveLength(1);
    expect(options().slice(2), shown.join('\n')).toEqual(OPTIONS);
    expect([times(/ TESTING /), times(BUTTON), times(/Actualizar a/)]).toEqual([1, 1, 1]);
    expect(times(/elegir.*salir/)).toBe(1);
  }

  // Tests primero: pasa a it() al implementarlo.
  it.fails('entran la barra, el de actualizar, el de pendientes y todas las opciones', async () => {
    await unsent(FC);
    newVersion();
    await openAssistant({ columns: 80, rows: 24 });
    await buttonShown();
    await until(expectWholeMenu);

    // De una punta a la otra, la pantalla no se desplaza.
    await choose(/^Emitir factura/);
    await backToMenu();
    await until(() => expect(aboveMenu()).toHaveLength(2));
    expect(options().slice(2)).toEqual(OPTIONS);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('también si la versión nueva llega con el menú abierto', async () => {
    await unsent(FC);
    await openAssistant({ columns: 80, rows: 24 });
    await buttonShown();
    newVersion();
    await until(expectWholeMenu);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('verificando y con dos cifras, el botón ocupa una sola línea', async () => {
    await unconfirmed(FC);
    for (let count = 1; count < 12; count += 1) {
      await neverSent();
    }

    holdLooks();
    newVersion();
    await openAssistant({ columns: 80, rows: 24 });
    await verifying();

    expect(button()).toMatch(/^12 comprobantes pendientes/);
    await until(expectWholeMenu);
  });
});

describe('al abrir se verifican los que están sin confirmar', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('no demora el menú, y mientras dura el botón lo dice', async () => {
    const pending = await unconfirmed(FC);
    const before = looks();
    const release = holdLooks();

    await openAssistant();
    await verifying();
    await until(() => expect(looks()).toBe(before + 1));
    expect(button()).toMatch(/^1 comprobante pendiente(?!s)/);

    // Se puede usar igual.
    await choose(/^Emitir factura/);
    await asked();
    expect(shownText()).toContain('Factura C');
    await backToMenu();

    release();
    await verified();
    expect(button()).toMatch(/^1 comprobante pendiente(?!s)/);
    expect(savedState(pending)).toEqual(['sin-confirmar', NEXT]);
    expect(sentByAssistant()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each<[string, (pending: StoredPending) => void, string]>([
    ['ARCA no lo tiene', () => undefined, 'sin-confirmar'],
    ['su número es de otro', (pending) => otherInArca(pending, { ImpTotal: 5000 }), 'sin-enviar'],
    ['puede ser ese', (pending) => otherInArca(pending, { CbteFch: '20261116' }), 'a-revisar (dudoso)'],
  ])('%s: sigue pendiente, y no se manda', async (_name, prepare, state) => {
    const pending = await unconfirmed(FC);

    prepare(pending);

    const before = looks();

    await openAssistant();
    await buttonShown();
    await until(() => expect(looks()).toBeGreaterThan(before));
    await until(() => expect(savedState(pending)[0]).toBe(state));
    await verified();

    expect(button()).toMatch(/^1 comprobante pendiente(?!s)/);
    expect(seenText()).not.toMatch(/ya (está|estaba) emitido/i);
    expect(sentByAssistant()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('ARCA no contesta: queda como estaba, y el menú también', async () => {
    const pending = await unconfirmed(FC);
    const before = looks();

    arcaIsDown();
    await openAssistant();
    await buttonShown();
    await until(() => expect(looks()).toBeGreaterThan(before));
    await verified();

    expect(savedState(pending)).toEqual(['sin-confirmar', NEXT]);
    expect(aboveMenu()).toEqual([expect.stringMatching(/^1 comprobante pendiente(?!s)/)]);
    expect(sentByAssistant()).toEqual([]);
    await leave();
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('una sola vez por sesión', async () => {
    await unconfirmed(FC);
    await openAssistant();
    await buttonShown();
    await verified();

    const before = looks();

    for (const option of [/^Emitir factura/, /^Clientes/]) {
      await choose(option);
      await backToMenu();
      await buttonShown();
    }
    await pause(100);

    expect(looks()).toBe(before);
    expect(button()).not.toMatch(VERIFYING);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('los que no están sin confirmar no se consultan', async () => {
    await unsent(FE);
    await doubtful(FC_ELSEWHERE);
    await rejected(FC);

    const before = looks();

    await openAssistant();
    await buttonShown();
    await pause(100);

    expect(looks()).toBe(before);
    expect(button()).toMatch(/^3 comprobantes pendientes/);
    expect(button()).not.toMatch(VERIFYING);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si no se puede consultar (falta el certificado), el menú y el botón salen igual', async () => {
    const pending = await unconfirmed(FC);
    const missing = `${location().dataDirectory}-no-existe.pem`;

    writeConfig({ cert: { testing: missing } });
    await openAssistant();
    await buttonShown();
    await verified();

    expect(savedState(pending)[0]).toBe('sin-confirmar');
    await leave();
    expect(seenText()).toContain('¡Hasta la próxima!');
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['sigue pendiente', false],
    ['resultó emitido', true],
  ])('al terminar, la opción marcada no cambia (%s)', async (_name, arrives) => {
    await unconfirmed(FC, { arrives });
    const release = holdLooks();

    await openAssistant();
    await verifying();
    await goTo(/^Clientes/);
    release();
    await until(() => expect(button() ?? '').not.toMatch(VERIFYING));
    await inMenu();

    // Un Enter apretado justo ahí elige lo que se estaba por elegir.
    expect(marked()).toEqual([expect.stringMatching(/^Clientes/)]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('salir no la espera', async () => {
    const pending = await unconfirmed(FC);

    holdLooks();
    await openAssistant();
    await verifying();
    await choose(/^Salir$/);
    // Sin soltar la consulta, y mucho antes de que venza sola.
    await until(() => expect(ended()).toBe(true));

    expect(savedState(pending)[0]).toBe('sin-confirmar');
    expect(seenText()).toContain('¡Hasta la próxima!');
  });
});

describe('uno resultó emitido: se guarda y se dice siempre', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    { ...SERVICES[0], says: ['Factura C', '00003-00000042', 'Consumidor final', /\$ ?1\.000/] },
    { ...SERVICES[1], says: ['Factura', '00003-00000042', 'ACME LLC', /1\.500(,00)? USD|USD 1\.500/] },
  ])('$name: con el menú abierto y sin tocar nada, y era el único', async ({ args, says }) => {
    const pending = await unconfirmed(args, { arrives: true });

    await openAssistant();
    await until(() => expect(seenText()).toContain(caeOf()));
    await inMenu();

    for (const text of says) {
      expect(seenText()).toMatch(text);
    }
    expect(savedState(pending)).toEqual(['emitido', NEXT]);
    expect(await savedVoucher(caeOf())).toMatchObject({ cae: caeOf(), numero: NEXT });
    await until(() => expect(aboveMenu()).toEqual([]));
    expect(sentByAssistant()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([/^Emitir factura/, /^Repetir/, /^Consultas/, /^Clientes/, /^Configuración/])(
    'si antes elige %s, al volver al menú lo dice',
    async (option) => {
      const pending = await unconfirmed(FC, { arrives: true });
      const release = holdLooks();

      await openAssistant();
      await buttonShown();
      await choose(option);
      await asked();

      const before = writes();

      release();
      await until(() => expect(savedState(pending)[0]).toBe('emitido'));
      await pause(50);
      // Con otra pregunta abierta no se escribe nada: la rompería.
      expect(writes()).toBe(before);

      await backToMenu();
      await until(() => expect(seenText()).toContain(caeOf()));
      expect(seenText()).toContain('00003-00000042');
      expect(aboveMenu()).toEqual([]);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si lo que eligió lo corta con Ctrl+C, también', async () => {
    const pending = await unconfirmed(FC, { arrives: true });
    const release = holdLooks();

    await openAssistant();
    await buttonShown();
    await choose(/^Emitir factura/);
    release();
    await until(() => expect(savedState(pending)[0]).toBe('emitido'));
    await press(CTRL_C);
    await inMenu();
    await until(() => expect(seenText()).toContain(caeOf()));
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si cambia de entorno mientras se verifica, también', async () => {
    const pending = await unconfirmed(FC, { arrives: true });
    const release = holdLooks();

    await openAssistant();
    await buttonShown();
    await choose(/^Configuración/);
    await asked();
    writeConfig({ entornoPorDefecto: 'produccion' });
    release();
    await until(() => expect(savedState(pending)[0]).toBe('emitido'));
    await backToMenu();
    await until(() => expect(seenText()).toContain(caeOf()));
    await leave();
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si entra a los pendientes mientras se verifica el único, también, y no se manda', async () => {
    const pending = await unconfirmed(FC, { arrives: true });
    const release = holdLooks();

    await openAssistant();
    await openPendings();
    release();
    await until(() => expect(savedState(pending)[0]).toBe('emitido'));
    await backToMenu();
    await until(() => expect(seenText()).toContain(caeOf()));

    expect(aboveMenu()).toEqual([]);
    expect(sentByAssistant()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si sale con otra consulta en curso, el que ya se guardó se dijo', async () => {
    const pendings = [await unconfirmed(FC, { arrives: true }), await unconfirmed(FC_ELSEWHERE, { arrives: true })];
    const states = () => pendings.map((pending) => savedState(pending)[0]);
    let asks = 0;

    // Contesta por el primero que se consulte, sea cual sea.
    holdLooks(() => (asks += 1) > 1);
    await openAssistant();
    await buttonShown();
    await until(() => expect(states()).toContain('emitido'));
    await inMenu();
    await choose(/^Salir$/);
    await running();

    expect(states().toSorted()).toEqual(['emitido', 'sin-confirmar']);
    expect(seenText()).toContain(caeOf(states().indexOf('emitido')));
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([0, 5, 20, 60])(
    'si sale justo cuando ARCA contesta (%i ms), o sigue pendiente o se dijo',
    async (wait) => {
      const pending = await unconfirmed(FC, { arrives: true });
      const release = holdLooks();

      await openAssistant();
      await verifying();
      await goTo(/^Salir$/);
      release();
      await pause(wait);
      await press(ENTER);
      await until(() => expect(ended()).toBe(true));

      expect([savedState(pending)[0], seenText().includes(caeOf())]).toBeOneOf([
        ['sin-confirmar', false],
        ['emitido', true],
      ]);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con otro que sigue pendiente: lo dice y el botón cuenta el que queda', async () => {
    await unconfirmed(FC, { arrives: true });
    const left = await unconfirmed(FE);

    await openAssistant();
    await until(() => expect(seenText()).toContain(caeOf()));
    await until(() => expect(button()).toMatch(/^1 comprobante pendiente(?!s)/));
    await verified();

    expect(savedState(left)[0]).toBe('sin-confirmar');
    expect(sentByAssistant()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('dos: dice los dos, una vez cada uno', async () => {
    await unconfirmed(FC, { arrives: true });
    await unconfirmed(FE, { arrives: true });
    await openAssistant();
    await until(() => expect(seenText()).toContain(caeOf(1)));
    await until(() => expect(aboveMenu()).toEqual([]));
    await choose(/^Emitir factura/);
    await leave();

    for (const index of [0, 1]) {
      expect(seenText().split(caeOf(index))).toHaveLength(2);
    }
  });
});

describe('sin nada que mostrar, el menú es el de siempre', () => {
  /** Sin botón, con las opciones de siempre y la primera marcada. */
  async function expectUsualMenu(): Promise<void> {
    noNewVersion();
    await openAssistant();
    await pause(200);

    expect(aboveMenu()).toEqual([]);
    expect(options()).toEqual(OPTIONS);
    expect(marked()).toEqual(['Emitir factura']);
    await press(ENTER);
    await asked();
    expect(shownText()).toContain('¿Qué comprobante querés emitir?');
    await leave();
    expect(sentByAssistant()).toEqual([]);
  }

  it('sin pendientes, y no se crea la base ni se consulta nada', async () => {
    const before = looks();

    await expectUsualMenu();

    expect(looks()).toBe(before);
    expect(existsSync(pendingDatabaseFile(location()))).toBe(false);
    expect(seenText()).not.toMatch(/pendiente/i);
  });

  it('con pendientes solo en el otro entorno', async () => {
    await unsent(FC, { environment: 'produccion' });
    await expectUsualMenu();
    expect(seenText()).not.toMatch(/pendiente/i);
  });

  it.each<[string, (file: string) => void]>([
    ['está dañada', (file) => writeFileSync(file, 'esto no es una base de datos')],
    ['no se puede abrir', (file) => mkdirSync(file)],
  ])('con la cola ilegible: %s', async (_name, breakFile) => {
    const file = pendingDatabaseFile(location());

    mkdirSync(dirname(file), { recursive: true });
    breakFile(file);
    await expectUsualMenu();
  });
});
