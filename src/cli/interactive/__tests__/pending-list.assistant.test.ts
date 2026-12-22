import { describe, expect, it, vi } from 'vitest';

import type { StoredPending } from '../../../modules/pending/pending-store';
import { arcaIsDown, queue, resend, savedVoucher, writeConfig } from '../../commands/__tests__/pendientes.fixture';
import {
  arcaLedger,
  arcaRejects,
  authorized,
  DAY,
  doubtful,
  emissions,
  FC,
  FC_ELSEWHERE,
  FE,
  NCC,
  NEXT,
  rejected,
  savedState,
  SERVICES,
  TOO_OLD,
  unconfirmed,
  unsent,
} from '../../commands/__tests__/pendientes.reintentar.fixture';

import { CTRL_C, ended, ENTER, ESCAPE, marked, press, text } from './assistant-screen';
import {
  aboveMenu,
  asked,
  backToMenu,
  BUTTON,
  choose,
  goTo,
  holdLooks,
  leave,
  offers,
  openAssistant,
  openPendings,
  seenText,
  sentByAssistant,
  shownText,
  until,
  usePendingAssistant,
} from './pending-menu.fixture';

/**
 * Los pendientes en el asistente: la lista, ver uno, emitirlos, descartarlos y lo que se dice al final. Lo que no puede
 * pasar nunca es que se mande algo que la persona no confirmó: `sentByAssistant` son las emisiones que recibió ARCA. El
 * botón y lo que se verifica al abrir, en pending-menu.assistant.test.ts; las señales, en
 * pending-interruption.assistant.test.ts.
 *
 * Lo que eligieron estos tests y el plan no fija: cada pendiente es una opción de la lista que lo nombra por su
 * comprobante, y las acciones dicen "Emitir todos", "Emitir…", "Es otra venta…" y "Descartar…".
 */
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn() }));

usePendingAssistant();

const RC = ['rc', '-m', '1000', '--cs', '--cfinal'] as const;
/** El CAE que ARCA tiene en el número de `doubtful`. */
const DOUBTFUL_CAE = '76000000000002';

const EMIT_ALL = /Emitir todos/i;
const EMIT_IT = /Emitir(lo)?\b(?! todos)/i;
const OTHER_SALE = /Es otra venta/i;
const DISCARD = /Descartar/i;
/** Las respuestas de la confirmación. */
const YES = /Emitirl[oa]s?\b/i;
const NO = /Volver/i;

const stateOf = (pending: StoredPending) => savedState(pending)[0];
const caes = () => arcaLedger().authorizations.map(({ cae }) => cae);

/** Abre el asistente y entra a los pendientes. */
async function openList(...options: Parameters<typeof openAssistant>): Promise<void> {
  await openAssistant(...options);
  await openPendings();
  await asked();
}

/** Espera la confirmación: la pregunta que muestra todo lo que se va a mandar. */
const confirmation = () => until(() => expect(shownText()).toMatch(/¿Emitimos .*\?/));

/** Lo que se dijo al terminar, con el detalle si hay que pedirlo. */
async function outcome(): Promise<string> {
  await asked();

  if (await offers(/detalle/i)) {
    await choose(/detalle/i);
    await asked();
  }

  return seenText();
}

/** La solicitud que se había mandado llega tarde: ARCA la autoriza ahora. */
const lateArrival = () => arcaLedger().answer('FECAESolicitar', emissions().at(-1)!.body);

describe('la lista', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each<[string, () => Promise<StoredPending>, readonly RegExp[]]>([
    [
      'sin confirmar',
      () => unconfirmed(FC),
      [/Factura C/, /Consumidor final/, /\$ ?1\.000/, /sin confirmar|no se sabe/i],
    ],
    [
      'sin enviar',
      () => unsent(FC_ELSEWHERE),
      [/Factura C/, /Consumidor final/, /\$ ?2\.000/, /sin enviar|no se (mandó|envió)|otro comprobante/i],
    ],
    ['rechazado', () => rejected(FC), [/Factura C/, /\$ ?1\.000/, /rechaz/i]],
    ['dudoso', () => doubtful(FC), [/Factura C/, /\$ ?1\.000/, /revis|puede ser/i]],
    [
      'uno de exportación',
      () => unconfirmed(FE),
      [/ACME LLC/, /1\.500(,00)? USD|USD 1\.500/, /sin confirmar|no se sabe/i],
    ],
  ])('%s: tipo, receptor, total, fecha y qué pasó', async (_name, leavePending, says) => {
    await leavePending();
    await openList();
    await goTo(/Factura/);

    for (const pattern of [...says, /17\/11\/2026/]) {
      expect(shownText()).toMatch(pattern);
    }
    expect(sentByAssistant()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('están todos, con "Emitir todos" y volver', async () => {
    await unconfirmed(FC);
    await unsent(FE);
    await doubtful(RC);
    await openList();

    for (const option of [EMIT_ALL, /Factura C/, /Factura (de exportación )?E/, /Recibo C/, /Volver/]) {
      expect(await offers(option), String(option)).toBe(true);
    }
    await choose(/Volver/);
    await backToMenu();
    expect(aboveMenu()).toEqual([expect.stringMatching(/^3 comprobantes pendientes/)]);
    expect(sentByAssistant()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('los del otro entorno: una línea que los nombra, y no se tocan', async () => {
    const other = [
      await unconfirmed(FC, { environment: 'produccion' }),
      await unsent(FC_ELSEWHERE, { environment: 'produccion' }),
    ];
    const states = () => other.map((pending) => savedState(pending, 'produccion'));
    const before = states();

    await unconfirmed(FC);
    await openAssistant();
    expect(shownText()).not.toMatch(/producción/i);
    await openPendings();
    await asked();

    expect(shownText()).toMatch(/2 comprobantes pendientes en producción/i);
    await choose(EMIT_ALL);
    await confirmation();
    await choose(YES);
    await until(() => expect(authorized()).toEqual([NEXT]));
    await backToMenu();
    expect(states()).toEqual(before);
  });
});

describe('ver uno', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)(
    '$name: se emite ese solo, después de confirmarlo, y se dice con su CAE',
    async ({ args, name }) => {
      const pending = await unconfirmed(args);
      const other = await unsent(RC);

      await openList();
      await choose(name === 'fc' ? /Factura C/ : /Factura (de exportación )?E/);
      await choose(EMIT_IT);
      await confirmation();
      expect(sentByAssistant()).toEqual([]);

      await choose(YES);
      await until(() => expect(stateOf(pending)).toBe('emitido'));

      const said = await outcome();
      const [cae = 'ninguno'] = caes();

      expect(said).toContain(cae);
      expect(authorized()).toEqual([NEXT]);
      expect(await savedVoucher(cae)).toMatchObject({ cae, numero: NEXT });
      expect(stateOf(other)).toBe('sin-enviar');
      await backToMenu();
      expect(aboveMenu()).toEqual([expect.stringMatching(/^1 comprobante pendiente(?!s)/)]);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno rechazado, que "Emitir todos" deja afuera, se vuelve a mandar desde acá', async () => {
    const pending = await rejected(FC);

    await openList();
    await choose(/Factura C/, EMIT_IT);
    await confirmation();
    await choose(YES);
    await until(() => expect(savedState(pending)).toEqual(['emitido', NEXT]));
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    [/^\W*Sí/, 'descartado (persona)', 0],
    [/^\W*No/, 'sin-enviar', 1],
  ])('descartarlo pregunta: %s', async (answer, state, left) => {
    const pending = await unsent(FC);

    await openList();
    await choose(/Factura C/, DISCARD);
    await until(() => expect(shownText()).toMatch(/descart/i));
    expect(stateOf(pending)).toBe('sin-enviar');

    await choose(answer);
    await until(() => expect(stateOf(pending)).toBe(state));
    await backToMenu();
    expect(aboveMenu()).toHaveLength(left);
    expect(sentByAssistant()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('descartar uno que mientras tanto quedó en ARCA no lo descarta: lo guarda y lo dice', async () => {
    const pending = await unconfirmed(FC);

    await openAssistant();
    await openPendings({ isVerified: true });
    await asked();
    lateArrival();
    await choose(/Factura C/, DISCARD);
    await until(() => expect(stateOf(pending)).toBe('emitido'));
    await backToMenu();

    expect(seenText()).toContain(caes()[0]);
    expect(sentByAssistant()).toEqual([]);
  });
});

describe('uno dudoso', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('muestra lo que ARCA tiene en su número, y solo ofrece emitirlo como otra venta o descartarlo', async () => {
    await doubtful(FC);
    await openList();
    await choose(/Factura C/);
    await asked();

    expect(shownText()).toContain(DOUBTFUL_CAE);
    expect(shownText()).toContain('16/11/2026');
    expect(await offers(OTHER_SALE)).toBe(true);
    expect(await offers(DISCARD)).toBe(true);
    expect(await offers(/^\W*Emitir/i)).toBe(false);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: "Es otra venta" lo confirma y sale con un número nuevo', async ({ args, name }) => {
    const pending = await doubtful(args);

    await openList();
    await choose(name === 'fc' ? /Factura C/ : /Factura (de exportación )?E/, OTHER_SALE);
    await confirmation();
    // Lo que hay que comparar, a la vista también acá.
    expect(shownText()).toContain(DOUBTFUL_CAE);
    expect(sentByAssistant()).toEqual([]);

    await choose(YES);
    await until(() => expect(savedState(pending)).toEqual(['emitido', NEXT + 1]));
    expect(authorized()).toEqual([NEXT + 1]);
    expect(await outcome()).toContain(caes()[0]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si en la confirmación vuelve, sigue dudoso', async () => {
    const pending = await doubtful(FC);

    await openList();
    await choose(/Factura C/, OTHER_SALE);
    await confirmation();
    await choose(NO);
    await backToMenu();

    expect(stateOf(pending)).toBe('a-revisar (dudoso)');
    expect(sentByAssistant()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('descartarlo muestra lo que tiene ARCA y pregunta', async () => {
    const pending = await doubtful(FC);

    await openList();
    await choose(/Factura C/, DISCARD);
    await until(() => expect(shownText()).toMatch(/¿Lo descartamos\?/));
    expect(shownText()).toContain(DOUBTFUL_CAE);
    await choose(/^\W*Sí/);
    await until(() => expect(stateOf(pending)).toBe('descartado (persona)'));
    expect(sentByAssistant()).toEqual([]);
  });
});

describe('"Emitir todos": una sola confirmación', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('con cuántos son, el total de cada moneda, las notas de crédito aparte y la cotización', async () => {
    const pendings = [await unconfirmed(FC), await unsent(FC_ELSEWHERE), await unconfirmed(NCC), await unconfirmed(FE)];

    await openList();
    await choose(EMIT_ALL);
    await confirmation();

    const shown = seenText();

    expect(shown).toContain('4 comprobantes');
    expect(shown).toMatch(/\$ ?3\.000(,00)?(?![\d.,]*\d)/);
    expect(shown).toMatch(/1\.500(,00)? USD|USD 1\.500(,00)?/);
    expect(shown).toMatch(/notas de crédito por \$ ?1\.000/);
    expect(shown).toMatch(/cotización \$? ?1\.450/);
    expect(shown).toMatch(/otro lado|otra parte|otro programa|web de ARCA/i);
    expect(sentByAssistant()).toEqual([]);

    // Una respuesta, y salen los cuatro.
    await choose(YES);
    await until(() => expect(pendings.map(stateOf)).toEqual(['emitido', 'emitido', 'emitido', 'emitido']));
    expect(authorized()).toHaveLength(4);
    expect(sentByAssistant()).toHaveLength(4);
    await backToMenu();
    expect(aboveMenu()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('arranca en "Volver": un Enter de más no manda nada', async () => {
    const pendings = [await unconfirmed(FC), await unsent(FE)];
    const before = pendings.map((pending) => savedState(pending));

    await openList();
    await choose(EMIT_ALL);
    await confirmation();
    expect(marked()).toEqual([expect.stringMatching(NO)]);
    await press(ENTER);
    await backToMenu();

    expect(sentByAssistant()).toEqual([]);
    expect(pendings.map((pending) => savedState(pending))).toEqual(before);
    expect(aboveMenu()).toEqual([expect.stringMatching(/^2 comprobantes pendientes/)]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('`emitir true` en la config no la saltea', async () => {
    await unconfirmed(FC);
    writeConfig({ output: { emitirPorDefecto: true } });
    await openList();
    await choose(EMIT_ALL);
    await confirmation();
    expect(sentByAssistant()).toEqual([]);
    await choose(NO);
    await backToMenu();
    expect(sentByAssistant()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('deja afuera los que hay que revisar, y lo dice', async () => {
    const pending = await unconfirmed(FC);
    const left = [await doubtful(FC_ELSEWHERE), await rejected(RC)];

    await openList();
    await choose(EMIT_ALL);
    await confirmation();
    expect(shownText()).toMatch(/1 comprobante\b|el comprobante/);
    await choose(YES);
    await until(() => expect(stateOf(pending)).toBe('emitido'));

    expect(await outcome()).toMatch(/\b2\b[^.]*(afuera|revis)/i);
    expect(sentByAssistant()).toHaveLength(1);
    expect(left.map(stateOf)).toEqual(['a-revisar (dudoso)', 'a-revisar (rechazado)']);
    await backToMenu();
    expect(aboveMenu()).toEqual([expect.stringMatching(/^2 comprobantes pendientes/)]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('en producción lo dice, y manda a producción', async () => {
    const pending = await unconfirmed(FC, { environment: 'produccion' });

    await openList({ produccion: true });
    await choose(EMIT_ALL);
    await confirmation();
    expect(shownText()).toContain('¿Emitimos el comprobante en PRODUCCIÓN?');
    await choose(YES);
    await until(() => expect(savedState(pending, 'produccion')[0]).toBe('emitido'));
    expect(sentByAssistant().map(({ host }) => host)).toEqual(['servicios1.afip.gov.ar']);
  });
});

describe('la fecha que ARCA ya no acepta', () => {
  /** La pregunta por la fecha, antes que la confirmación. */
  const dateQuestion = () => until(() => expect(shownText()).toMatch(/ARCA ya no acepta la fecha/));

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con la de hoy: la pregunta, después la confirmación, y va con esa', async () => {
    const pending = await unconfirmed(FC, { ago: TOO_OLD });

    await openList();
    await choose(EMIT_ALL);
    await dateQuestion();
    expect(shownText()).toContain('06/11/2026');
    await choose(/fecha de hoy/i);
    await confirmation();
    expect(shownText()).toContain('18/11/2026');
    expect(sentByAssistant()).toEqual([]);
    await choose(YES);
    await until(() => expect(savedState(pending)).toEqual(['emitido', NEXT]));
    expect(arcaLedger().authorizations).toMatchObject([{ date: '20261118' }]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con otra: la que se escribe, y una que no sirve no la acepta', async () => {
    await unconfirmed(FC, { ago: TOO_OLD });
    await openList();
    await choose(EMIT_ALL);
    await dateQuestion();
    await choose(/otra fecha/i);
    await until(() => expect(shownText()).toMatch(/¿Con qué fecha\?/));
    await press(...'07/11/2026', ENTER);
    await until(() => expect(shownText()).toMatch(/ARCA acepta del/));
    await press(...Array.from({ length: 10 }, () => '\u007F'), ...'16/11/2026', ENTER);
    await confirmation();
    await choose(YES);
    await until(() => expect(arcaLedger().authorizations).toMatchObject([{ date: '20261116' }]));
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('dejarlo pendiente: ese no se manda y los demás sí', async () => {
    const old = await unconfirmed(FC, { ago: TOO_OLD });
    const good = await unconfirmed(FE);

    await openList();
    await choose(EMIT_ALL);
    await dateQuestion();
    await choose(/Dejarlo pendiente/i);
    await confirmation();
    await choose(YES);
    await until(() => expect(stateOf(good)).toBe('emitido'));

    expect(await outcome()).toMatch(/fecha/i);
    expect(stateOf(old)).toBe('sin-confirmar');
    expect(sentByAssistant()).toHaveLength(1);
  });
});

describe('al final', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('cuántos se emitieron y cuántos no, con su CAE o el motivo, y se ve el detalle', async () => {
    const emitted = [await unconfirmed(FC), await unconfirmed(FC_ELSEWHERE)];
    const refused = await unconfirmed(FE);

    arcaRejects(1500, 'FEXAuthorize');
    await openList();
    await choose(EMIT_ALL);
    await confirmation();
    await choose(YES);
    await until(() => expect(stateOf(refused)).toBe('a-revisar (rechazado)'));

    const said = await outcome();

    expect(emitted.map(stateOf)).toEqual(['emitido', 'emitido']);
    for (const cae of caes()) {
      expect(said).toContain(cae);
    }
    expect(said).toMatch(/emitieron 2\b|\b2 (de 3|emitidos)/i);
    expect(said).toMatch(/\b1\b[^.]*(sin resolver|no se|pendiente|rechaz)/i);
    expect(said).toContain('1500');
    expect(said).toContain('Rechazo de prueba');
    await backToMenu();
    expect(aboveMenu()).toEqual([expect.stringMatching(/^1 comprobante pendiente(?!s)/)]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si ARCA no contesta, no se manda, lo dice y siguen pendientes', async () => {
    const pendings = [await unconfirmed(FC), await unconfirmed(FE)];

    arcaIsDown();
    await openList();
    await choose(EMIT_ALL);
    await until(() => expect(seenText()).toMatch(/no (pudimos|se pudo|contest|respond)/i));

    expect(await outcome()).toMatch(/pendiente/i);
    expect(sentByAssistant()).toEqual([]);
    expect(pendings.map(stateOf)).toEqual(['sin-confirmar', 'sin-confirmar']);
    await backToMenu();
    expect(aboveMenu()).toEqual([expect.stringMatching(/^2 comprobantes pendientes/)]);
  });
});

describe('Esc y Ctrl+C vuelven sin emitir', () => {
  /** Hasta dónde se llega antes de cortar. */
  const PLACES: ReadonlyArray<readonly [string, () => Promise<void>]> = [
    ['en la lista', async () => undefined],
    ['viendo uno', () => choose(/Factura C/)],
    [
      'en la confirmación',
      async () => {
        await choose(EMIT_ALL, /Dejarlo pendiente/i);
        await confirmation();
      },
    ],
    [
      'en la pregunta por la fecha',
      async () => {
        await choose(EMIT_ALL);
        await until(() => expect(shownText()).toMatch(/ARCA ya no acepta la fecha/));
      },
    ],
  ];

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(
    PLACES.flatMap(([place, reach]) => [
      { key: ESCAPE, name: 'Esc', place, reach },
      { key: CTRL_C, name: 'Ctrl+C', place, reach },
    ]),
  )('$name $place', async ({ key, reach }) => {
    const pendings = [await unsent(FE), await unsent(FC, { ago: TOO_OLD })];
    const before = pendings.map((pending) => savedState(pending));

    await openList();
    await reach();
    await asked();
    await press(key);

    // Vuelve: no se cierra el asistente.
    await asked();
    expect(ended()).toBe(false);
    await backToMenu();
    expect(sentByAssistant()).toEqual([]);
    expect(pendings.map((pending) => savedState(pending))).toEqual(before);
    expect(aboveMenu()).toEqual([expect.stringMatching(BUTTON)]);
    await leave();
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('después de emitir, cortar lo que sigue no dice que no se emitió nada', async () => {
    const pending = await unconfirmed(FC);

    await unsent(FE, { ago: DAY });
    await openList();
    await choose(/Factura C/, EMIT_IT);
    await confirmation();
    await choose(YES);
    await until(() => expect(stateOf(pending)).toBe('emitido'));
    await asked();
    await press(CTRL_C);

    expect(text()).not.toMatch(/no se emitió nada/i);
  });
});

describe('con otro ARCLI abierto', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno que otro tomó mientras se confirmaba no se manda, y lo dice; los demás sí', async () => {
    const taken = await unconfirmed(FC);
    const mine = await unconfirmed(FE);

    await openList();
    await choose(EMIT_ALL);
    await confirmation();
    await resend((await queue().find(taken.id))!);
    await choose(YES);
    await until(() => expect(stateOf(mine)).toBe('emitido'));

    expect(await outcome()).toMatch(/otro ARCLI/i);
    expect(sentByAssistant().map(({ operation }) => operation)).toEqual(['FEXAuthorize']);
    expect(stateOf(taken)).toBe('enviando');
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno que se emitió con la lista abierta no se manda otra vez', async () => {
    const pending = await unconfirmed(FC);

    await openAssistant();
    await openPendings({ isVerified: true });
    await asked();
    lateArrival();
    await choose(EMIT_ALL);
    await until(() => expect(stateOf(pending)).toBe('emitido'));
    await backToMenu();

    expect(authorized()).toEqual([NEXT]);
    expect(sentByAssistant()).toEqual([]);
    expect(seenText()).toContain(caes()[0]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('emitir mientras todavía se verifica al abrir manda uno solo', async () => {
    const pending = await unconfirmed(FC);
    const release = holdLooks();

    await openList();
    await choose(EMIT_ALL);
    release();
    await confirmation();
    await choose(YES);
    await until(() => expect(stateOf(pending)).toBe('emitido'));
    await backToMenu();

    expect(authorized()).toEqual([NEXT]);
    expect(sentByAssistant()).toHaveLength(1);
  });
});
