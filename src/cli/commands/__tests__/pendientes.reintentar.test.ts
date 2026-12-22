import { existsSync, readdirSync, truncateSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import type { NotRetriedReason, RetryResult } from '../../../modules/pending/pending-retry.types';
import type { StoredPending } from '../../../modules/pending/pending-store';
import { pendingDatabaseFile } from '../../../testing/pending-database';

import {
  arca,
  arcaIsDown,
  location,
  plain,
  queue,
  rows,
  run,
  savedVoucher,
  seen,
  writeConfig,
} from './pendientes.fixture';
import {
  type Answers,
  arcaLedger,
  arcaRejects,
  authorized,
  backThen,
  CTRL_C,
  DAY,
  doubtful,
  emissions,
  FC,
  FC_ELSEWHERE,
  FE,
  jsonOf,
  NEXT,
  outcomesOf,
  person,
  reintentar,
  rejected,
  retryJson,
  savedState,
  SERVICES,
  TOO_OLD,
  unconfirmed,
  unsent,
  useRetryCommand,
} from './pendientes.reintentar.fixture';

/**
 * `arcli pendientes reintentar [id…]`: emitir lo que quedó pendiente. Lo que no puede pasar nunca es que se emita sin que
 * alguien lo haya decidido, ni que una venta quede dos veces en ARCA. El motor tiene sus tests en
 * src/modules/pending/__tests__/pending-retry*.test.ts: acá, lo que decide el comando. Con procesos de verdad, en
 * src/cli/__tests__/e2e/pending-retry.e2e.ts.
 *
 * Lo que eligieron estos tests y el plan no fija:
 *
 * - `resultado` es `emitido`, `ya-emitido` o `sin-emitir`, como en `descartar`, y `motivo` es el del motor
 *   (`NotRetriedReason`), `no-existe` o `ambiguo`; `null` si se emitió.
 * - Con `--json` no se pregunta nunca, tampoco en una terminal.
 * - Un id vacío no es "todos": `reintentar "$ID" --emitir` con la variable vacía no emite nada.
 * - `--es-otra-venta` sin emitir (sin `--emitir`, o contestando que no) deja al pendiente dudoso: si no, el próximo
 *   `reintentar --emitir` lo emitiría sin que nadie lo nombre.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  askText: vi.fn(),
  askTextStep: vi.fn(),
  chooseOne: vi.fn(),
  chooseStep: vi.fn(),
  confirm: vi.fn(),
}));

/** Si está, el motor contesta esto en lugar de reintentar: para los motivos que cuesta provocar. */
const engine = vi.hoisted(() => ({
  reply: undefined as ((pending: StoredPending) => RetryResult) | undefined,
}));

vi.mock('../../../modules/pending/pending-retry', async (original) => {
  const actual = await original<typeof import('../../../modules/pending/pending-retry')>();

  return {
    ...actual,
    retryPendings: async (...args: Parameters<typeof actual.retryPendings>) =>
      engine.reply ? args[0].map(engine.reply) : actual.retryPendings(...args),
  };
});

useRetryCommand();

const MISSING = '00000000-0000-4000-8000-000000000000';
const EMIT = ['--emitir'] as const;
/** La suma de `FC` y `FC_ELSEWHERE`. */
const IN_PESOS = /\$ ?3\.000(,00)?(?![\d.,]*\d)/;
const emitDecisions = (questions: ReturnType<typeof person>) => questions.filter(({ about }) => about === 'emitir');
const dateQuestions = (questions: ReturnType<typeof person>) => questions.filter(({ about }) => about === 'fecha');

describe('en una terminal', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: pregunta, lo emite con su número y lo dice con su CAE', async ({ args }) => {
    const pending = await unconfirmed(args);
    const questions = person();
    const result = await reintentar();
    const [{ cae } = { cae: 'ninguno' }] = arcaLedger().authorizations;

    expect(questions.map(({ about }) => about)).toEqual(['emitir']);
    expect(authorized()).toEqual([NEXT]);
    expect(savedState(pending)).toEqual(['emitido', NEXT]);
    expect(seen(result)).toContain(cae);
    expect(result.code).toBe(0);
    // Lo mismo que una emisión común: queda guardado en esta computadora.
    expect(await savedVoucher(cae)).toMatchObject({ cae, numero: NEXT });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('varios: una sola pregunta, con cuántos son y el total de cada moneda', async () => {
    const pendings = [await unconfirmed(FC), await unsent(FC_ELSEWHERE), await unconfirmed(FE)];
    const questions = person();
    const result = await reintentar();
    const shown = plain(questions[0]?.shown ?? '');

    expect(questions).toHaveLength(1);
    expect(shown).toMatch(/\b3\b/);
    expect(shown).toMatch(IN_PESOS);
    expect(shown).toMatch(/1\.500(,00)? USD|USD 1\.500(,00)?/);
    // Entre el corte y ahora la persona pudo facturarlos de otra forma.
    expect(shown).toMatch(/otro lado|otra parte|otro programa|web de ARCA/i);
    expect(authorized()).toEqual([NEXT, NEXT, NEXT]);
    expect(pendings.map((pending) => savedState(pending)[0])).toEqual(['emitido', 'emitido', 'emitido']);
    expect(result.code).toBe(0);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each<[string, NonNullable<Answers['emit']>]>([
    ['No', false],
    ['Ctrl+C', CTRL_C],
  ])('con %s no se manda ninguno y siguen pendientes', async (_name, emit) => {
    const pendings = [await unconfirmed(FC), await unsent(FE)];
    const before = pendings.map((pending) => savedState(pending));
    const sentBefore = emissions().length;

    const questions = person({ emit });
    const { code } = await reintentar();

    expect(emitDecisions(questions)).toHaveLength(1);
    expect(emissions()).toHaveLength(sentBefore);
    expect(authorized()).toEqual([]);
    expect(pendings.map((pending) => savedState(pending))).toEqual(before);
    expect(code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('`emitir true` en la config no saltea la pregunta', async () => {
    await unconfirmed(FC);
    writeConfig({ output: { emitirPorDefecto: true } });

    const questions = person({ emit: false });

    await reintentar();

    expect(emitDecisions(questions)).toHaveLength(1);
    expect(authorized()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con --emitir no pregunta nada, tampoco por una fecha vencida', async () => {
    const good = await unconfirmed(FC);
    const old = await unconfirmed(FC_ELSEWHERE, { ago: TOO_OLD });
    const questions = person();
    const { code } = await reintentar(...EMIT);

    expect(questions).toEqual([]);
    expect([savedState(good)[0], savedState(old)[0]]).toEqual(['emitido', 'sin-confirmar']);
    expect(authorized()).toEqual([NEXT]);
    expect(code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con --json no pregunta ni emite', async () => {
    await unconfirmed(FC);

    const questions = person();
    const { json } = await retryJson();

    expect(questions).toEqual([]);
    expect(authorized()).toEqual([]);
    expect(json).toMatchObject({ emitidos: 0, sinEmitir: 1 });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno que ya estaba en ARCA: no hay nada que emitir, así que no pregunta', async () => {
    const pending = await unconfirmed(FC, { arrives: true });
    const questions = person();
    const result = await reintentar();

    expect(questions).toEqual([]);
    expect(authorized()).toEqual([NEXT]);
    expect(savedState(pending)).toEqual(['emitido', NEXT]);
    expect(seen(result)).toMatch(/ya (está|estaba|se había)/i);
    expect(seen(result)).toContain(arcaLedger().authorizations[0]?.cae);
    expect(result.code).toBe(0);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('en producción, la pregunta lo dice', async () => {
    await unconfirmed(FC, { environment: 'produccion' });

    const questions = person({ emit: false });

    await reintentar('--produccion');

    expect(questions[0]?.shown).toMatch(/producción/i);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('al final: cuántos se emitieron, cuántos ya estaban y cuántos no, con su CAE o por qué', async () => {
    const already = await unconfirmed(FC, { arrives: true });
    const emitted = [await unconfirmed(FC_ELSEWHERE), await unsent([...FC, '--pv', '5'])];
    const failed = await unconfirmed(FE);

    person();
    arcaIsDown(['FEXGetCMP']);

    const result = await reintentar();
    const text = seen(result);

    expect(arcaLedger().authorizations).toHaveLength(3);
    for (const { cae } of arcaLedger().authorizations) {
      expect(text).toContain(cae);
    }
    expect([already, ...emitted].map((pending) => savedState(pending)[0])).toEqual(['emitido', 'emitido', 'emitido']);
    expect(savedState(failed)[0]).toBe('sin-confirmar');
    expect(text).toMatch(/\b2\b[^.]*emiti|emiti[^.]*\b2\b/i);
    expect(text).toMatch(/ya (está|estaba|se había)/i);
    expect(text).toMatch(/no (contest|respond|se pudo|pudimos)/i);
    expect(result.code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('sin pendientes lo dice, no va a ARCA y sale 0', async () => {
    const result = await reintentar();

    expect(result.code).toBe(0);
    expect(seen(result)).toMatch(/no (hay|tenés|quedó|quedan?) .*pendiente/i);
    expect(arca().requests).toEqual([]);
  });
});

describe('sin terminal y sin --emitir: consulta y dice qué emitiría', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['', {}],
    [', ni con `emitir true` en la config', { output: { emitirPorDefecto: true } }],
  ])('no se manda nada%s', async (_name, config) => {
    const pendings = [await unconfirmed(FC), await unsent(FC_ELSEWHERE)];
    const before = pendings.map((pending) => savedState(pending));
    const sentBefore = emissions().length;
    const looksBefore = arca().count('FECompConsultar');

    writeConfig(config);

    const result = await reintentar();
    const text = seen(result);

    expect(emissions()).toHaveLength(sentBefore);
    expect(authorized()).toEqual([]);
    expect(arca().count('FECompConsultar')).toBeGreaterThan(looksBefore);
    expect(pendings.map((pending) => savedState(pending))).toEqual(before);
    expect(text).toContain('--emitir');
    expect(text).toMatch(/\b2\b/);
    expect(text).toMatch(IN_PESOS);
    expect(result.code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con --json, cada uno queda sin emitir con un motivo y el error nombra --emitir', async () => {
    const pending = await unconfirmed(FC);
    const { code, json, stderr } = await retryJson();

    expect(json).toMatchObject({
      emitidos: 0,
      resultados: [
        { comprobante: null, id: pending.id, motivo: expect.stringMatching(/\S/) as string, resultado: 'sin-emitir' },
      ],
      sinEmitir: 1,
      yaEmitidos: 0,
    });
    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'PENDING_NOT_EMITTED' });
    expect(`${JSON.stringify(json)}${stderr}`).toContain('--emitir');
    expect(authorized()).toEqual([]);
    expect(code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno que ya estaba en ARCA se cierra igual: consultarlo no emite', async () => {
    const pending = await unconfirmed(FC, { arrives: true });
    const { code, json } = await retryJson();

    expect(outcomesOf(json)).toEqual(['ya-emitido']);
    expect(savedState(pending)).toEqual(['emitido', NEXT]);
    expect(authorized()).toEqual([NEXT]);
    expect(code).toBe(0);
  });
});

describe('--json con --emitir', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: `comprobante` es el mismo que da emitirlo con su comando', async ({ args }) => {
    // El mismo día y en otro punto de venta, que ARCA numera aparte.
    const common = await backThen(DAY, () => run(...args, '--pv', '4', '--emitir', '--json'));
    const pending = await unconfirmed(args);
    const { code, json, stderr } = await retryJson(...EMIT);

    /** Sin lo que cambia de uno a otro: el punto de venta, el CAE y el `Id` de la E. */
    const comparable = (voucher: unknown) =>
      JSON.parse(
        JSON.stringify(voucher)
          .replace(/"(puntoVenta|PtoVta|Punto_vta|Id)":\d+/g, '"$1":0')
          .replace(/75\d{12}/g, '<cae>'),
      ) as unknown;

    expect(json).toMatchObject({
      emitidos: 1,
      resultados: [{ comprobante: { numero: NEXT }, id: pending.id, motivo: null, resultado: 'emitido' }],
      sinEmitir: 0,
      yaEmitidos: 0,
    });
    expect(comparable(json.resultados[0]?.comprobante)).toEqual(comparable(JSON.parse(common.stdout)));
    expect([code, stderr]).toEqual([0, '']);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno de cada resultado, en el orden en que se pidieron, y el resultado sale aunque falle', async () => {
    const already = await unconfirmed(FC, { arrives: true });
    const old = await unconfirmed(FC_ELSEWHERE, { ago: TOO_OLD });
    const good = await unconfirmed(FE);
    const { code, json, stderr } = await retryJson(MISSING, old.id, already.id, good.id, ...EMIT);

    expect(json).toMatchObject({ emitidos: 1, sinEmitir: 2, yaEmitidos: 1 });
    expect(json.resultados).toMatchObject([
      { comprobante: null, id: MISSING, motivo: 'no-existe', resultado: 'sin-emitir' },
      { comprobante: null, id: old.id, motivo: 'fecha', resultado: 'sin-emitir' },
      { comprobante: { numero: NEXT }, id: already.id, motivo: null, resultado: 'ya-emitido' },
      { comprobante: { numero: NEXT }, id: good.id, motivo: null, resultado: 'emitido' },
    ]);
    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'PENDING_NOT_EMITTED' });
    expect(code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('sin pendientes: todo en cero, 0 y sin ir a ARCA', async () => {
    const { code, json, stderr } = await retryJson(...EMIT);

    expect(json).toMatchObject({ emitidos: 0, resultados: [], sinEmitir: 0, yaEmitidos: 0 });
    expect([code, stderr]).toEqual([0, '']);
    expect(arca().requests).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno que ya se había emitido lo dice con su CAE, sin mandarlo', async () => {
    const { id } = await unconfirmed(FC);

    await reintentar(...EMIT);

    const [{ cae } = { cae: 'ninguno' }] = arcaLedger().authorizations;
    const { code, json, stdout } = await retryJson(id, ...EMIT);

    expect(outcomesOf(json)).toEqual(['ya-emitido']);
    expect(stdout).toContain(cae);
    expect(authorized()).toEqual([NEXT]);
    expect(code).toBe(0);
  });
});

describe('ARCA lo rechaza', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(['en texto', 'con --json'])('%s: el código y el texto de ARCA, y sale 2', async (mode) => {
    const pending = await unconfirmed(FC);

    arcaRejects(10_048);

    const result = await reintentar(...EMIT, ...(mode === 'con --json' ? ['--json'] : []));

    expect(seen(result)).toContain('10048');
    expect(seen(result)).toContain('Rechazo de prueba');
    expect(result.code).toBe(2);
    expect(savedState(pending)).toEqual(['a-revisar (rechazado)', NEXT]);
    expect(authorized()).toEqual([]);

    if (mode === 'con --json') {
      expect(outcomesOf(jsonOf(result))).toEqual(['sin-emitir: rechazado']);
    }
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con otro que sigue pendiente por otra cosa, también 2', async () => {
    await unconfirmed(FC);
    await unconfirmed(FE, { ago: TOO_OLD });
    arcaRejects(10_048);

    const { code, json } = await retryJson(...EMIT);

    expect(outcomesOf(json).toSorted()).toEqual(['sin-emitir: fecha', 'sin-emitir: rechazado']);
    expect(code).toBe(2);
  });
});

describe('la fecha que ARCA ya no acepta', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)(
    '$name: con --emitir y sin --fecha no se manda, y dice qué fechas sirven',
    async ({ args }) => {
      const pending = await unconfirmed(args, { ago: TOO_OLD });
      const before = emissions().length;
      const result = await reintentar(...EMIT);

      expect(emissions()).toHaveLength(before);
      expect(savedState(pending)).toEqual(['sin-confirmar', NEXT]);
      expect(seen(result)).toMatch(/fecha/i);
      expect(seen(result)).toContain('--fecha');
      // La más vieja que acepta: 10 días en servicios, 5 en la E.
      expect(seen(result)).toContain(args[0] === 'fc' ? '08/11/2026' : '13/11/2026');
      expect(result.code).toBe(1);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['hoy', '20261118'],
    ['16/11/2026', '20261116'],
  ])('--fecha %s: va con esa, con el mismo número', async (fecha, sent) => {
    const old = await unconfirmed(FC, { ago: TOO_OLD });
    const { code, json } = await retryJson(...EMIT, '--fecha', fecha);

    expect(outcomesOf(json)).toEqual(['emitido']);
    expect(arcaLedger().authorizations).toMatchObject([{ date: sent, number: NEXT }]);
    expect(savedState(old)).toEqual(['emitido', NEXT]);
    expect(code).toBe(0);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('--fecha es solo para las vencidas: otra que sirve conserva la suya', async () => {
    await unconfirmed(FC, { ago: TOO_OLD });
    await unconfirmed(FE);
    await reintentar(...EMIT, '--fecha', 'hoy');

    expect(arcaLedger().authorizations.map(({ date, type }) => [type, date])).toEqual(
      expect.arrayContaining([
        [11, '20261118'],
        [19, '20261117'],
      ]),
    );
    expect(arcaLedger().authorizations).toHaveLength(2);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['anterior a lo que acepta', '07/11/2026'],
    ['futura de más', '29/11/2026'],
  ])('--fecha %s no se manda, y dice cuáles sirven', async (_name, fecha) => {
    await unconfirmed(FC, { ago: TOO_OLD });

    const before = emissions().length;
    const result = await reintentar(...EMIT, '--fecha', fecha);

    expect(emissions()).toHaveLength(before);
    expect(seen(result)).toContain('08/11/2026');
    expect(seen(result)).toContain('28/11/2026');
    expect(result.code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(['mañana-o-pasado', '31/02/2026', ''])('--fecha "%s" es un error de entrada', async (fecha) => {
    await unconfirmed(FC, { ago: TOO_OLD });

    const before = emissions().length;
    const { code, stderr, stdout } = await reintentar(...EMIT, '--json', '--fecha', fecha);

    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect([code, stdout]).toEqual([1, '']);
    expect(emissions()).toHaveLength(before);
  });

  describe('en una terminal', () => {
    // Tests primero: pasa a it() al implementarlo.
    it.fails('una pregunta por grupo y después una sola para emitir', async () => {
      // Dos del mismo tipo y punto de venta, y una de otro.
      await unsent(FC, { ago: TOO_OLD });
      await unsent(FC, { ago: TOO_OLD - DAY });
      await unsent(FE, { ago: TOO_OLD });

      const questions = person({ fecha: 'hoy' });
      const { code } = await reintentar();

      expect(questions.map(({ about }) => about)).toEqual(['fecha', 'fecha', 'emitir']);
      // Las que ya no sirven, juntas.
      expect(dateQuestions(questions).map(({ shown }) => plain(shown))).toContainEqual(
        expect.stringMatching(/06\/11.*07\/11/),
      );
      expect(arcaLedger().authorizations.map(({ date }) => date)).toEqual(['20261118', '20261118', '20261118']);
      expect(code).toBe(0);
    });

    // Tests primero: pasa a it() al implementarlo.
    it.fails('otra fecha: la que se escribe, y se ve antes de emitir', async () => {
      // De productos: sin vencimiento de pago, que también se correría a esa fecha.
      await unconfirmed(['fc', '-m', '1000', '--cp', '--cfinal'], { ago: TOO_OLD });

      const questions = person({ fecha: ['16/11/2026'] });

      await reintentar();

      expect(plain(emitDecisions(questions)[0]!.shown)).toContain('16/11/2026');
      expect(arcaLedger().authorizations).toMatchObject([{ date: '20261116', number: NEXT }]);
    });

    // Tests primero: pasa a it() al implementarlo.
    it.fails('una que ARCA no acepta no se manda', async () => {
      const pending = await unconfirmed(FC, { ago: TOO_OLD });
      const before = emissions().length;

      person({ fecha: ['07/11/2026'] });

      const { code } = await reintentar();

      expect(emissions()).toHaveLength(before);
      expect(savedState(pending)[0]).toBe('sin-confirmar');
      expect(code).toBe(1);
    });

    // Tests primero: pasa a it() al implementarlo.
    it.fails('dejarlos pendientes: los demás se emiten igual', async () => {
      const old = await unconfirmed(FC, { ago: TOO_OLD });
      const good = await unconfirmed(FE);
      const questions = person({ fecha: 'dejar' });
      const { code } = await reintentar();

      expect(questions.map(({ about }) => about)).toEqual(['fecha', 'emitir']);
      expect([savedState(old)[0], savedState(good)[0]]).toEqual(['sin-confirmar', 'emitido']);
      expect(authorized()).toEqual([NEXT]);
      expect(code).toBe(1);
    });

    // Tests primero: pasa a it() al implementarlo.
    it.fails('con --fecha no pregunta por la fecha, y sí si se emite', async () => {
      await unconfirmed(FC, { ago: TOO_OLD });

      const questions = person();

      await reintentar('--fecha', 'hoy');

      expect(questions.map(({ about }) => about)).toEqual(['emitir']);
      expect(arcaLedger().authorizations).toMatchObject([{ date: '20261118' }]);
    });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('un vencimiento de pago que se corre se ve antes de emitir', async () => {
    const receiver = ['--cuit', '30709965812', '--ir-ri'];

    // Del 17/11 y vencía ese día; ARCA pide que no sea anterior a hoy, 18/11.
    await unconfirmed(['fcea', '-m', '1000000', '--cs', ...receiver, '--cbu', '0110599520000012345678']);

    const questions = person({ emit: false });

    await reintentar();

    const shown = plain(questions[0]?.shown ?? '');

    expect(shown).toMatch(/venc/i);
    expect(shown).toContain('18/11/2026');
    expect(authorized()).toEqual([]);
  });
});

describe('cuáles', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('sin ids van los sin confirmar y los sin enviar; los rechazados y los dudosos no, y lo dice', async () => {
    const sentOnes = [await unconfirmed(FE), await unsent(FC_ELSEWHERE)];
    const left = [await rejected(['rc', '-m', '1000', '--cs', '--cfinal']), await doubtful(FC)];
    const { code, json, stderr, stdout } = await retryJson(...EMIT);

    expect(json.resultados.map(({ id }) => id).toSorted()).toEqual(sentOnes.map(({ id }) => id).toSorted());
    expect(json).toMatchObject({ emitidos: 2, sinEmitir: 0 });
    expect(authorized()).toEqual([NEXT, NEXT]);
    expect(left.map((pending) => savedState(pending)[0])).toEqual(['a-revisar (rechazado)', 'a-revisar (dudoso)']);
    // No quedó ninguno de los pedidos.
    expect(code).toBe(0);
    expect(`${stdout}${stderr}`).toMatch(/revis|rechaz|dudos/i);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si solo hay de esos, no pregunta ni manda nada y dice que están', async () => {
    await doubtful(FC);

    const before = emissions().length;
    const questions = person();
    const result = await reintentar();

    expect(questions).toEqual([]);
    expect(emissions()).toHaveLength(before);
    expect(seen(result)).toMatch(/revis|dudos/i);
    expect(result.code).toBe(0);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('un rechazado, con su id, se vuelve a mandar con su número', async () => {
    const pending = await rejected(FC);
    const { code, json } = await retryJson(pending.id, ...EMIT);

    expect(outcomesOf(json)).toEqual(['emitido']);
    expect(authorized()).toEqual([NEXT]);
    expect(code).toBe(0);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('un dudoso, con su id, no se manda: dice que hay que mirarlo y con qué seguir', async () => {
    const pending = await doubtful(FC);
    const before = emissions().length;
    const text = seen(await reintentar(pending.id, ...EMIT));
    const { code, json } = await retryJson(pending.id, ...EMIT);

    expect(outcomesOf(json)).toEqual(['sin-emitir: dudoso']);
    expect(emissions()).toHaveLength(before);
    expect(text).toContain('--es-otra-venta');
    expect(text).toContain('descartar');
    expect(code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con un id va ese solo', async () => {
    const other = await unconfirmed(FE);
    const { id } = await unconfirmed(FC);
    const { json } = await retryJson(id, ...EMIT);

    expect(json.resultados.map((result) => result.id)).toEqual([id]);
    expect(savedState(other)[0]).toBe('sin-confirmar');
    expect(authorized()).toEqual([NEXT]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('abreviado y repetido va una vez, con el id entero', async () => {
    const { id } = await unconfirmed(FC);
    const { code, json, stderr, stdout } = await retryJson(id.slice(0, 8), id, id.slice(0, 8), ...EMIT);

    expect(json.resultados.map((result) => result.id)).toEqual([id]);
    expect(authorized()).toEqual([NEXT]);
    expect(`${stdout}${stderr}`).toMatch(/repetid/i);
    expect(code).toBe(0);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('en texto nombra el que no existe, y los demás se emiten', async () => {
    const { id } = await unconfirmed(FC);
    const result = await reintentar('no-es-un-id', id, ...EMIT);

    expect(seen(result)).toContain('no-es-un-id');
    expect(authorized()).toEqual([NEXT]);
    expect(result.code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('abreviado y ambiguo no manda ninguno', async () => {
    const byStart = new Map<string, string>();
    let ambiguous: string | undefined;

    // Con 16 letras posibles, dos de los primeros 17 empiezan igual.
    while (ambiguous === undefined) {
      const { id } = await unsent(FC);
      const start = id.slice(0, 1);

      ambiguous = byStart.has(start) ? start : undefined;
      byStart.set(start, id);
    }

    const before = emissions().length;
    const { code, json } = await retryJson(ambiguous, ...EMIT);

    expect(json.resultados).toMatchObject([{ id: ambiguous, motivo: 'ambiguo', resultado: 'sin-emitir' }]);
    expect(emissions()).toHaveLength(before);
    expect(code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(['', ' ', '%'])('"%s" no quiere decir todos', async (typed) => {
    const pending = await unconfirmed(FC);
    const before = emissions().length;
    const { code } = await reintentar(typed, ...EMIT);

    expect(emissions()).toHaveLength(before);
    expect(savedState(pending)[0]).toBe('sin-confirmar');
    expect(code).toBe(1);
  });
});

describe('--es-otra-venta', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: el dudoso sale con un número nuevo', async ({ args }) => {
    const pending = await doubtful(args);
    const { code, json } = await retryJson(pending.id, '--es-otra-venta', ...EMIT);

    expect(outcomesOf(json)).toEqual(['emitido']);
    expect(authorized()).toEqual([NEXT + 1]);
    expect(savedState(pending)).toEqual(['emitido', NEXT + 1]);
    expect(code).toBe(0);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each<[string, Answers | undefined]>([
    ['sin terminal y sin --emitir', undefined],
    ['contestando que no', { emit: false }],
  ])('%s sigue dudoso y no se manda', async (_name, answers) => {
    const pending = await doubtful(FC);
    const before = emissions().length;

    if (answers) {
      person(answers);
    }

    const { code } = await reintentar(pending.id, '--es-otra-venta');

    expect(emissions()).toHaveLength(before);
    expect(savedState(pending)[0]).toBe('a-revisar (dudoso)');
    expect(code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['uno sin confirmar', unconfirmed],
    ['uno sin enviar', unsent],
    ['uno rechazado', rejected],
  ])('con %s es un error de entrada, y no se manda', async (_name, leave) => {
    const pending = await leave(FC);
    const state = savedState(pending);
    const before = emissions().length;
    const { code, stderr } = await reintentar(pending.id, '--es-otra-venta', ...EMIT, '--json');

    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(emissions()).toHaveLength(before);
    expect(savedState(pending)).toEqual(state);
    expect(code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('sin un id es un error de entrada', async () => {
    await doubtful(FC);

    const before = emissions().length;
    const { code, stderr } = await reintentar('--es-otra-venta', ...EMIT, '--json');

    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(emissions()).toHaveLength(before);
    expect(code).toBe(1);
  });
});

describe('cada entorno, por su lado', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('desde testing no se emite uno de producción, ni nombrándolo', async () => {
    const pending = await unconfirmed(FC, { environment: 'produccion' });
    const before = emissions().length;
    const all = await retryJson(...EMIT);
    const named = await retryJson(pending.id, ...EMIT);

    expect(all.json.resultados).toEqual([]);
    expect(outcomesOf(named.json)).toEqual(['sin-emitir: no-existe']);
    expect(emissions()).toHaveLength(before);
    expect(savedState(pending, 'produccion')[0]).toBe('sin-confirmar');
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con --produccion emite en producción, y no toca los de testing', async () => {
    const pending = await unconfirmed(FC, { environment: 'produccion' });
    const testing = await unconfirmed(FC_ELSEWHERE);
    const before = emissions().length;
    const { json } = await retryJson('--produccion', ...EMIT);

    expect(outcomesOf(json)).toEqual(['emitido']);
    expect(
      emissions()
        .slice(before)
        .map(({ host }) => host),
    ).toEqual(['servicios1.afip.gov.ar']);
    expect(savedState(pending, 'produccion')[0]).toBe('emitido');
    expect(savedState(testing)[0]).toBe('sin-confirmar');
  });
});

describe('lo que no hace al reintentar', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('no genera el PDF, aunque la config lo pida, y dice con qué comando', async () => {
    const pdfCarpeta = join(location().dataDirectory, 'pdf');

    await unconfirmed(FC);
    writeConfig({ emisor: { razonSocial: 'Emisor de Prueba' }, pdf: 'siempre', pdfCarpeta });

    const text = seen(await reintentar(...EMIT));

    expect(authorized()).toEqual([NEXT]);
    expect(text).toMatch(new RegExp(`arcli pdf generar fc ${NEXT}\\b[^\`]*--pv 3\\b`));
    expect(existsSync(pdfCarpeta) ? readdirSync(pdfCarpeta) : []).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('no guarda al receptor como cliente, aunque se haya pedido al emitir', async () => {
    await unconfirmed(['fc', '-m', '1000', '--cs', '--dni', '12345678', '--ir-cf', '--guardar-cliente', 'juana']);
    await reintentar(...EMIT);

    expect(authorized()).toEqual([NEXT]);
    expect((await run('clientes', '--json')).stdout).not.toContain('12345678');
  });
});

describe('algo falla antes de mandarlo', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: ARCA no contesta la consulta: sigue pendiente y no se manda', async ({ args }) => {
    const pending = await unconfirmed(args);
    const before = emissions().length;

    arcaIsDown();

    const { code, json } = await retryJson(...EMIT);

    expect(outcomesOf(json)).toEqual(['sin-emitir: arca-no-contesta']);
    expect(emissions()).toHaveLength(before);
    expect(savedState(pending)).toEqual(['sin-confirmar', NEXT]);
    expect(code).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con la base dañada da el error, no "no hay pendientes"', async () => {
    await unconfirmed(FC);

    const file = pendingDatabaseFile(location());
    const before = arca().requests.length;

    truncateSync(file, 100);
    utimesSync(file, 1, 1);

    const { code, stderr, stdout } = await reintentar(...EMIT, '--json');

    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'LOCAL_DATA_ERROR', detalles: { motivo: 'danada' } });
    expect([code, stdout]).toEqual([1, '']);
    expect(arca().requests).toHaveLength(before);
  });
});

describe('cada motivo tiene su valor en el --json y su texto en la terminal', () => {
  type NotEmitted = Extract<RetryResult, { kind: 'sin-emitir' }>;

  /** Lo que tiene que decir cada uno. Un motivo nuevo del motor no compila hasta que esté acá. */
  const REASONS: Readonly<
    Record<
      NotRetriedReason,
      { readonly error?: StoredPending['error']; readonly extra?: Partial<NotEmitted>; readonly says: RegExp }
    >
  > = {
    'arca-no-contesta': { says: /ARCA/ },
    'base-no-disponible': { extra: { failure: 'disk-full' }, says: /base|disco|esta computadora/i },
    cancelado: { says: /pendiente|no se (emitió|mandó|envió)/i },
    'distinto-del-enviado': { says: /distint|difer|cambi|no coincid|otro (receptor|total)/i },
    dudoso: { says: /puede (ser|estar)|revis|dud/i },
    'entrada-invalida': { extra: { cause: new Error('x') }, says: /dato|cargad|válid|control/i },
    fecha: { extra: { accepted: { from: '2026-11-08', to: '2026-11-28' } }, says: /08\/11\/2026.*28\/11\/2026/ },
    'numero-tomado': { says: /número/i },
    'otro-arcli-lo-emite': { says: /otro ARCLI/i },
    'otro-sin-confirmar': { says: /anterior|otro comprobante|otro pendiente|antes/i },
    rechazado: { error: { codigo: '10048', texto: 'No corresponde' }, says: /rechaz.*(10048|No corresponde)/i },
    // Nunca que no se emitió: no se sabe.
    'sin-confirmar': { says: /puede (estar|haberse)|no se sabe|sin confirmar/i },
    'ya-descartado': { says: /descartad/i },
  };
  const NAMES = Object.keys(REASONS) as NotRetriedReason[];

  const replying = async (reason: NotRetriedReason, ...args: readonly string[]) => {
    const { error, extra } = REASONS[reason];

    engine.reply = (pending) => ({ ...extra, kind: 'sin-emitir', pending: { ...pending, error }, reason });

    try {
      return await reintentar(...args, ...EMIT);
    } finally {
      engine.reply = undefined;
    }
  };

  // Tests primero: pasa a it() al implementarlo.
  it.fails('en la terminal: qué pasó, sin nombres internos y distinto en cada uno', async () => {
    const { id } = await unconfirmed(FC);
    const texts = new Map<NotRetriedReason, string>();

    for (const reason of NAMES) {
      const text = seen(await replying(reason, id));

      expect.soft(text, reason).toMatch(REASONS[reason].says);
      expect.soft(text, reason).not.toMatch(/undefined|\[object|NaN/);
      // `sin-confirmar`, con guion, es el valor del --json.
      expect.soft(text, reason).not.toMatch(reason.includes('-') ? reason : /^$/);
      texts.set(reason, text);
    }

    expect(new Set(texts.values()).size).toBe(NAMES.length);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con --json: su valor en `motivo`, y nada emitido', async () => {
    const { id } = await unconfirmed(FC);

    for (const reason of NAMES) {
      const result = await replying(reason, id, '--json');

      expect(jsonOf(result)).toMatchObject({
        emitidos: 0,
        resultados: [{ comprobante: null, id, motivo: reason, resultado: 'sin-emitir' }],
        sinEmitir: 1,
      });
    }
  });
});

describe('dónde se cuenta que existe', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(['testing', 'produccion'] as const)('la lista dice cómo reintentarlos, en %s', async (environment) => {
    await unconfirmed(FC, { environment });

    const text = seen(await run('pendientes', `--${environment}`));

    expect(text).toMatch(new RegExp(`arcli pendientes reintentar[^\`]*--${environment}`));
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: el error de una emisión sin confirmar lo nombra', async ({ args }) => {
    arcaIsDown(['FECAESolicitar', 'FEXAuthorize', 'FECompConsultar', 'FEXGetCMP']);

    const result = await run(...args, '--emitir');

    expect(seen(result)).toMatch(/arcli pendientes reintentar[^`]*--testing/);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('la ayuda, con sus flags y que consulta antes de emitir', async () => {
    const list = seen(await run('pendientes', '--ayuda'));
    const help = seen(await reintentar('--ayuda'));

    expect(list).toContain('reintentar');
    for (const flag of ['--emitir', '--fecha', '--es-otra-venta', '--json', '--produccion', '--testing']) {
      expect(help).toContain(flag);
    }
    expect(help).toMatch(/consulta/i);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('__completar lo ofrece, con sus flags', async () => {
    const complete = async (...words: readonly string[]) =>
      (await run('__completar', '--', ...words)).stdout.split('\n');

    expect(await complete('pendientes', 'rein')).toContain('reintentar');
    expect(await complete('pendientes', 'reintentar', '--es')).toContain('--es-otra-venta');
  });
});

describe('lo que no cambia', () => {
  it('la lista sigue diciendo cómo descartar', async () => {
    await unconfirmed(FC);

    expect(seen(await run('pendientes'))).toMatch(/arcli pendientes descartar[^`]*--testing/);
  });

  it.each(SERVICES)('$name: el error sin confirmar sigue diciendo primero cómo verificarlo', async ({ args }) => {
    arcaIsDown(['FECAESolicitar', 'FEXAuthorize', 'FECompConsultar', 'FEXGetCMP']);

    const text = seen(await run(...args, '--emitir'));
    const verify = text.indexOf(`arcli consultar ${args[0]} ${NEXT} --pv 3 --testing`);
    const retry = text.indexOf('pendientes reintentar');

    expect(verify).toBeGreaterThan(-1);
    expect(retry === -1 || retry > verify).toBe(true);
  });

  it('ver la lista no manda nada, con `emitir true` tampoco', async () => {
    await unconfirmed(FC);
    writeConfig({ output: { emitirPorDefecto: true } });

    const before = arca().requests.length;

    await run('pendientes');
    await run('pendientes', '--json');

    expect(arca().requests).toHaveLength(before);
    expect(rows().map(({ estado }) => estado)).toEqual(['sin-confirmar']);
    expect(await queue().list()).toHaveLength(1);
  });
});
