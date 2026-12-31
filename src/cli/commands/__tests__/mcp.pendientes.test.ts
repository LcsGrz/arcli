import { describe, expect, it, vi } from 'vitest';

import { VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import type { NotRetriedReason, RetryResult } from '../../../modules/pending/pending-retry.types';
import type { StoredPending } from '../../../modules/pending/pending-store';
import { readTag } from '../../../testing/arca-soap';
import { argsForKind } from '../../__tests__/voucher-args.fixture';
import type { ConfirmedTool } from '../../mcp/mcp-tool';
import { MCP_TOOLS } from '../../mcp/mcp-tools';

import {
  ask,
  connect,
  dollarAt,
  ERAS,
  onRun,
  ranCommands,
  rawCall,
  type Reply,
  shownForms,
  shownHeads,
  shownMessages,
  useMcpClient,
  YES,
} from './mcp.fixture';
import { arca, arcaIsDown, rows, run, savedVoucher } from './pendientes.fixture';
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
  NEXT,
  rejected,
  savedState,
  SERVICES,
  TOO_OLD,
  unconfirmed,
  unsent,
  useRetryCommand,
} from './pendientes.reintentar.fixture';

/**
 * Seguir un pendiente desde un programa de IA, con un cliente de MCP de verdad en memoria y el ARCA falso, que numera como
 * el de verdad. Lo que no puede pasar nunca es que se mande algo sin el sí de la persona, ni que una venta quede dos veces.
 * Datos ficticios.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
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
useMcpClient();

const TOOL = 'reintentar_pendiente';
const DOUBTFUL_CAE = '76000000000002';
const NO: Reply = () => ({ action: 'decline' });

const short = ({ id }: StoredPending) => id.slice(0, 8);
const retry = ({ id }: Pick<StoredPending, 'id'>, entorno = 'testing') => ask(TOOL, { entorno, id });
const emitting = () => ranCommands().filter((args) => args.includes('--emitir'));
const byHand = (pending: StoredPending, ...flags: readonly string[]) =>
  ['arcli pendientes reintentar', short(pending), ...flags, '--testing'].join(' ');
const discardByHand = (pending: StoredPending) => `arcli pendientes descartar ${short(pending)} --testing`;
const tomorrow = () => void vi.setSystemTime(Date.now() + DAY);

/** Desde ahora: lo que se mandó antes, al armar el caso, no cuenta. */
function countSends(): () => number {
  const before = emissions().length;

  return () => emissions().length - before;
}

describe.each(ERAS)('reintentar un pendiente desde la IA (%s)', (era) => {
  it.each(SERVICES)('$name, ya emitido: no pregunta ni manda nada, y da su CAE', async ({ args }) => {
    const pending = await unconfirmed(args, { arrives: true });
    const sends = countSends();
    const [{ cae } = { cae: '' }] = arcaLedger().authorizations;

    await connect(YES, era);

    const { data, isError } = await retry(pending);

    expect(isError).toBe(false);
    expect(data).toMatchObject({ cae, emitido: 'si', entorno: 'testing', numero: NEXT, pendiente: pending.id });
    expect(data.mensaje).toContain('ya estaba emitido');
    expect(shownForms()).toEqual([]);
    expect(emitting()).toEqual([]);
    expect(sends()).toBe(0);
  });

  it.each(SERVICES)('$name, falta emitir: muestra el comprobante y, con el sí, emite uno', async ({ args }) => {
    const pending = await unconfirmed(args);
    const sends = countSends();

    await connect(YES, era);

    const { data } = await retry(pending);
    const [{ cae } = { cae: '' }] = arcaLedger().authorizations;

    expect(data).toMatchObject({ cae, emitido: 'si', numero: NEXT, pendiente: pending.id });
    expect(shownForms()).toMatchObject([{ accept: 'Sí, emitir' }]);
    expect(sends()).toBe(1);
    expect(authorized()).toEqual([NEXT]);
    expect(savedState(pending)).toEqual(['emitido', NEXT]);
    expect(await savedVoucher(cae)).toMatchObject({ numero: NEXT });
  });

  it('el cuadro dice en qué entorno, qué comprobante, a quién, de cuándo y por cuánto', async () => {
    const pending = await unconfirmed(FC);

    await connect(NO, era);
    await retry(pending);

    expect(shownMessages()).toEqual([
      [
        '¿Emitimos en testing la factura C por $ 1.000?',
        'Para Consumidor final · N° 00003-00000042',
        'Fecha 17/11/2026 · No aceptes si ya lo facturaste por otro lado',
        '',
        'Entorno: testing. Es de prueba, sin validez fiscal',
        'Comprobante: Factura C',
        'Número: 00003-00000042',
        'Fecha: 17/11/2026',
        'Receptor: Consumidor final',
        'Importe total: $ 1.000',
        '',
        '- Factura C 00003-00000042: no está emitido y se puede emitir.',
        '- Si mientras tanto lo facturaste por otro lado, como la web de ARCA u otro programa, no lo emitas de nuevo.',
      ].join('\n'),
    ]);
  });

  it('con la fecha vencida, el cuadro muestra la que tenía y la nueva, y sale con la nueva', async () => {
    const pending = await unconfirmed(FC, { ago: TOO_OLD });
    const sends = countSends();

    await connect(YES, era);

    expect((await retry(pending)).data).toMatchObject({ emitido: 'si', numero: NEXT });
    expect(shownHeads()[0]?.slice(1)).toEqual([
      'Para Consumidor final · N° 00003-00000042 · vencimiento de pago 18/11/2026',
      'Fecha 18/11/2026 (antes 06/11/2026) · No aceptes si ya lo facturaste por otro lado',
    ]);
    expect(shownMessages()[0]).toContain('Fecha\n  Antes: 06/11/2026\n  Ahora: 18/11/2026');
    expect(shownMessages()[0]).toContain('Va con fecha 18/11/2026.');
    expect(sends()).toBe(1);
    expect(readTag(emissions().at(-1)?.body ?? '', 'CbteFch')).toBe('20261118');
  });

  it('si hoy tampoco sirve, lo dice con el comando y no pregunta', async () => {
    const pending = await unsent(FC, { ago: TOO_OLD });
    const sends = countSends();

    arcaLedger().keep(
      'wsfe',
      { number: NEXT, pointOfSale: 3, type: 11 },
      { CbteDesde: NEXT, CbteFch: '20261125', CbteTipo: 11, CodAutorizacion: '76000000000009', PtoVta: 3 },
    );
    await connect(YES, era);

    const { data } = await retry(pending);

    expect(data).toMatchObject({ comando: byHand(pending), emitido: 'no', motivo: 'fecha' });
    expect(data.mensaje).toContain('No lo corras vos');
    expect(shownForms()).toEqual([]);
    expect(sends()).toBe(0);
  });

  it('dudoso: muestra los dos y, con el sí de que es otra venta, sale uno con otro número', async () => {
    const pending = await doubtful(FC);
    const sends = countSends();

    await connect(YES, era);

    const { data } = await retry(pending);

    expect(shownMessages()).toEqual([
      [
        '¿Es otra venta? ¿Emitimos en testing la factura C por $ 1.000?',
        'ARCA tiene una que puede ser esta, N° 00003-00000042. Aceptá solo si es otra.',
        'Para Consumidor final · Fecha 17/11/2026 · No aceptes si ya lo facturaste por otro lado',
        '',
        'Entorno: testing. Es de prueba, sin validez fiscal',
        'Comprobante: Factura C',
        'Fecha del pendiente: 17/11/2026',
        'Receptor del pendiente: Consumidor final',
        'Importe total del pendiente: $ 1.000',
        'Número del ya emitido: 00003-00000042',
        'CAE del ya emitido: 76000000000002',
        'Fecha del ya emitido: 16/11/2026',
        'Receptor del ya emitido: Consumidor final o sin identificar',
        'Importe total del ya emitido: no se sabe',
        '',
        '- Si es la misma venta, ya está emitida: no la emitas de nuevo.',
        '- Si mientras tanto lo facturaste por otro lado, como la web de ARCA u otro programa, no lo emitas de nuevo.',
      ].join('\n'),
    ]);
    expect(shownForms()[0]?.accept).toBe('Es otra venta, emitirla');
    expect(data).toMatchObject({ emitido: 'si', numero: NEXT + 1 });
    expect(sends()).toBe(1);
    expect(authorized()).toEqual([NEXT + 1]);
  });

  it('dudoso y la persona no dice que es otra: queda igual, con el comando para descartarlo', async () => {
    const pending = await doubtful(FC);
    const sends = countSends();

    await connect(NO, era);

    const { data } = await retry(pending);

    expect(data).toMatchObject({ comando: discardByHand(pending), emitido: 'no-se-sabe', motivo: 'rechazado' });
    expect(data.mensaje).toContain('Si es la misma venta');
    expect(sends()).toBe(0);
    expect(savedState(pending)[0]).toBe('a-revisar (dudoso)');
    // La respuesta la da la persona: consultar no la anota.
    expect(ranCommands().flat()).not.toContain('--es-otra-venta');
  });

  it('dudoso por una venta igual ya emitida: el cuadro muestra a quién y por cuánto', async () => {
    const pending = await unconfirmed(FC);

    expect((await run(...FC, '--emitir', '--json')).code).toBe(0);
    await connect(NO, era);
    await retry(pending);

    expect(shownMessages()[0]).toContain(
      [
        `CAE del ya emitido: ${arcaLedger().authorizations[0]?.cae}`,
        'Fecha del ya emitido: 18/11/2026',
        'Receptor del ya emitido: Consumidor final o sin identificar',
        'Importe total del ya emitido: $ 1.000',
      ].join('\n'),
    );
  });

  it('dudoso, dice que es otra y ARCA la rechaza: el comando sirve, porque ya no está en duda', async () => {
    const pending = await doubtful(FC);

    await connect(YES, era);
    arcaRejects(10_048);

    expect((await retry(pending)).data).toMatchObject({ comando: byHand(pending), motivo: 'rechazado' });
    expect((await run('pendientes', 'reintentar', short(pending), '--json')).stdout).toContain('"falta-emitir"');
  });

  it('dudoso de una FCE: el vencimiento del pago puede correrse, así que va por la terminal', async () => {
    const pending = await doubtful(argsForKind(VOUCHER_KIND_MAP.fcec, 30_709_965_812));
    const sends = countSends();

    await connect(YES, era);

    expect((await retry(pending)).data).toMatchObject({ comando: byHand(pending), motivo: 'dudoso' });
    expect(shownForms()).toEqual([]);
    expect(sends()).toBe(0);
  });

  it('dudoso en otra moneda: no se ve la cotización con la que iría, así que va por la terminal', async () => {
    const pending = await doubtful(FE);
    const sends = countSends();

    await connect(YES, era);

    const { data } = await retry(pending);

    expect(data).toMatchObject({ comando: byHand(pending), emitido: 'no-se-sabe', motivo: 'dudoso' });
    expect(shownForms()).toEqual([]);
    expect(sends()).toBe(0);
  });

  it('dudoso y con la fecha vencida: es otra venta, pero la fecha se elige en la terminal', async () => {
    const pending = await doubtful(FC, { ago: TOO_OLD });
    const sends = countSends();

    await connect(YES, era);

    expect((await retry(pending)).data).toMatchObject({
      comando: byHand(pending, '--es-otra-venta'),
      emitido: 'no-se-sabe',
      motivo: 'fecha',
    });
    expect(sends()).toBe(0);
    expect(savedState(pending)[0]).toBe('a-revisar (dudoso)');
  });

  it('ARCA no contesta: no se sabe, que lo pida de nuevo, y no pregunta', async () => {
    const pending = await unconfirmed(FC);
    const sends = countSends();

    arcaIsDown();
    await connect(YES, era);

    const { data } = await retry(pending);

    expect(data).toMatchObject({ emitido: 'no-se-sabe', motivo: 'arca-no-contesta' });
    expect(data.mensaje).toMatch(/pedilo de nuevo con `reintentar_pendiente` en unos minutos/);
    expect(shownForms()).toEqual([]);
    expect(sends()).toBe(0);
  });

  const LEFT = {
    dudoso: () => doubtful(FC),
    'falta emitir': () => unconfirmed(FC),
    'falta emitir, nunca mandado': () => unsent(FC),
    'fecha vencida': () => unconfirmed(FC, { ago: TOO_OLD }),
  };
  const REPLIES: ReadonlyArray<{ motivo: string; reply?: Reply; when: string }> = [
    { motivo: 'rechazado', reply: NO, when: 'dice que no' },
    { motivo: 'cancelado', reply: () => ({ action: 'cancel' }), when: 'cierra el cuadro' },
    {
      motivo: 'rechazado',
      reply: () => ({ action: 'accept', content: { confirmar: false } }),
      when: 'acepta sin marcar el sí',
    },
    { motivo: 'sin-cuadro', when: 'el programa no muestra cuadros' },
  ];

  it.each(
    REPLIES.flatMap((each) => (Object.keys(LEFT) as Array<keyof typeof LEFT>).map((left) => ({ ...each, left }))),
  )('$left, $when: no se manda nada y va el comando', async ({ left, motivo, reply }) => {
    const pending = await LEFT[left]();
    const state = savedState(pending);
    const sends = countSends();

    await connect(reply, era);

    const { data } = await retry(pending);

    expect(data).toMatchObject({
      comando: left === 'dudoso' ? discardByHand(pending) : byHand(pending),
      // Uno que se mandó hace poco todavía puede llegar.
      emitido: left === 'falta emitir, nunca mandado' ? 'no' : 'no-se-sabe',
      entorno: 'testing',
      motivo,
      pendiente: pending.id,
    });
    expect(data.mensaje).toContain('No lo corras vos.');
    expect(sends()).toBe(0);
    expect(emitting()).toEqual([]);
    expect(savedState(pending)).toEqual(state);
  });

  it('si el cuadro falla, no se manda', async () => {
    const pending = await unconfirmed(FC);
    const sends = countSends();

    await connect(() => {
      throw new Error('no se pudo dibujar');
    }, era);

    const answer = await retry(pending).catch(() => undefined);

    expect(answer?.data).toEqual(
      era === 'legacy' ? expect.objectContaining({ comando: byHand(pending), motivo: 'fallo' }) : undefined,
    );
    expect(sends()).toBe(0);
  });

  describe('entre el cuadro y el sí', () => {
    /** La persona dice que sí después de que pasa `change`. */
    const after = (change: () => unknown): Reply => {
      let isFirst = true;

      return async () => {
        if (isFirst) {
          isFirst = false;
          await change();
        }

        return YES();
      };
    };

    it('la fecha nueva pasa de día: no sale, y se confirma otra vez', async () => {
      const pending = await unconfirmed(FC, { ago: TOO_OLD });
      const sends = countSends();

      await connect(after(tomorrow), era);

      const { data } = await retry(pending);

      expect(data).toMatchObject({ emitido: 'no-se-sabe', motivo: 'cambio' });
      expect(data).not.toHaveProperty('comando');
      expect(sends()).toBe(0);
      expect((await retry(pending)).data).toMatchObject({ emitido: 'si' });
      expect(shownMessages()[1]).toContain('Ahora: 19/11/2026');
      expect(sends()).toBe(1);
    });

    it('cambia la cotización: no sale', async () => {
      dollarAt(1450);

      const pending = await unsent([...FC, '--moneda', 'DOL']);
      const sends = countSends();

      dollarAt(1450);
      await connect(
        after(() => dollarAt(1500)),
        era,
      );

      expect((await retry(pending)).data).toMatchObject({ emitido: 'no', motivo: 'cambio' });
      expect(shownHeads()[0]?.slice(0, 2)).toEqual([
        '¿Emitimos en testing la factura C por 1.000 USD (cotización 1.450)?',
        'Para Consumidor final · punto de venta 3',
      ]);
      expect(sends()).toBe(0);
    });

    it('otro ARCLI lo emite: contesta que ya estaba', async () => {
      const pending = await unconfirmed(FC);

      await connect(
        after(() => run('pendientes', 'reintentar', pending.id, '--emitir', '--json')),
        era,
      );

      const { data } = await retry(pending);

      expect(data).toMatchObject({ cae: arcaLedger().authorizations[0]?.cae, emitido: 'si' });
      expect(data.mensaje).toContain('ya estaba emitido');
      expect(emitting()).toEqual([]);
      expect(authorized()).toEqual([NEXT]);
    });

    it('otro ARCLI lo emite justo antes de armar el cuadro: cambió, y no se contradice', async () => {
      const pending = await unconfirmed(FC);

      await connect(YES, era);
      onRun(async (args) => {
        if (args[0] === 'pendientes' && args[1] !== 'reintentar') {
          onRun(undefined);
          await run('pendientes', 'reintentar', pending.id, '--emitir', '--json');
        }
      });

      const { data } = await retry(pending);

      expect(data).toMatchObject({ emitido: 'no-se-sabe', motivo: 'cambio', pendiente: pending.id });
      expect(data.mensaje).toMatch(/^Cambió mientras se consultaba.*`reintentar_pendiente`/);
      expect(data.mensaje).not.toContain('no está emitido');
      expect(shownForms()).toEqual([]);
      expect((await retry(pending)).data).toMatchObject({ emitido: 'si' });
      expect(authorized()).toEqual([NEXT]);
    });

    it('otro ARCLI lo descarta: no sale', async () => {
      const pending = await doubtful(FC);
      const sends = countSends();

      await connect(
        after(() => run('pendientes', 'descartar', pending.id, '--confirmar', '--json')),
        era,
      );

      expect((await retry(pending)).data).toMatchObject({ emitido: 'no-se-sabe', motivo: 'ya-descartado' });
      expect(sends()).toBe(0);
    });
  });

  it.each([
    ['falta emitir', () => unconfirmed(FC), NEXT],
    ['dudoso', () => doubtful(FC), NEXT + 1],
  ])('%s, pedido dos veces a la vez y una después: un solo comprobante', async (_what, leave, number) => {
    const pending = await leave();

    await connect(YES, era);

    const answers = [...(await Promise.all([retry(pending), retry(pending)])), await retry(pending)];

    expect(answers.map(({ data }) => data.emitido)).toEqual(['si', 'si', 'si']);
    expect(new Set(answers.map(({ data }) => data.cae)).size).toBe(1);
    expect(authorized()).toEqual([number]);
  });

  it('al emitir, ARCA no contesta: no se sabe, y pedido de nuevo dice que ya estaba', async () => {
    const pending = await unconfirmed(FC);
    const sends = countSends();

    await connect(YES, era);
    onRun((args) => {
      if (args.includes('--emitir')) {
        arca().respond((operation) =>
          operation === 'FECAESolicitar'
            ? { corta: (voucher) => voucher }
            : operation === 'FECompConsultar' && sends() > 0
              ? { corta: () => undefined }
              : undefined,
        );
      }
    });

    const { data } = await retry(pending);

    expect(data).toMatchObject({ emitido: 'no-se-sabe', motivo: 'sin-confirmar', pendiente: pending.id });
    expect(data.mensaje).toContain('`reintentar_pendiente`');
    expect(sends()).toBe(1);

    onRun(undefined);
    arca().respond(() => undefined);

    expect((await retry(pending)).data).toMatchObject({ emitido: 'si', numero: NEXT });
    expect(shownForms()).toHaveLength(1);
    expect(sends()).toBe(1);
  });

  it('ARCA lo rechaza: no está emitido, y la próxima vez el cuadro lo dice', async () => {
    const pending = await unconfirmed(FC);

    await connect(YES, era);
    arcaRejects(10_048);

    const { data } = await retry(pending);

    expect(data).toMatchObject({ comando: byHand(pending), emitido: 'no', motivo: 'rechazado' });
    expect(data.mensaje).toContain('10048');
    expect(authorized()).toEqual([]);

    await retry(pending);
    expect(shownMessages()[1]).toMatch(/^Rechazo anterior de ARCA: .*10048/m);
  });
});

it('si pasa el día cuando ya se está emitiendo, sale con la fecha que se vio', async () => {
  const pending = await unconfirmed(FC, { ago: TOO_OLD });

  await connect(YES);
  onRun((args) => {
    if (args.includes('--emitir')) {
      tomorrow();
    }
  });

  expect((await retry(pending)).data).toMatchObject({ emitido: 'si' });
  expect(readTag(emissions().at(-1)?.body ?? '', 'CbteFch')).toBe('20261118');
});

it('el mismo sí reenviado no emite de nuevo, ni sirve para otro pendiente', async () => {
  const pending = await unconfirmed(FC);
  const other = await unconfirmed(FE);
  const sends = countSends();

  await connect(YES);

  const input = { entorno: 'testing', id: pending.id };
  const inputResponses = { confirmacion: YES() };
  const first = await rawCall(TOOL, input);

  expect(
    (await rawCall(TOOL, { ...input, id: other.id }, { inputResponses, requestState: first.requestState })).text,
  ).toContain('"cambio"');
  expect(sends()).toBe(0);

  const { requestState } = await rawCall(TOOL, input);
  const resend = () => rawCall(TOOL, input, { inputResponses, requestState });
  const answers = [...(await Promise.all([resend(), resend()])), await resend()];

  expect(answers.filter(({ text }) => text.includes('ya se usó'))).toHaveLength(2);
  expect(sends()).toBe(1);
});

it('con varios pendientes, muestra y emite el que se pidió', async () => {
  const first = await unconfirmed(FC);
  const second = await unconfirmed(FC_ELSEWHERE);
  const replies = [NO, YES];

  await connect((...asked) => replies.shift()!(...asked));
  await retry(first);

  expect((await retry(second)).data).toMatchObject({ emitido: 'si', pendiente: second.id, puntoVenta: 4 });
  expect(shownHeads().map(([question]) => question)).toEqual([
    '¿Emitimos en testing la factura C por $ 1.000?',
    '¿Emitimos en testing la factura C por $ 2.000?',
  ]);
  expect([savedState(first)[0], savedState(second)[0]]).toEqual(['sin-confirmar', 'emitido']);
});

it('uno que ARCA ya había rechazado: el cuadro lo dice', async () => {
  const pending = await rejected(FC);

  await connect(NO);
  await retry(pending);

  expect(shownHeads()[0]?.[1]).toMatch(/^ARCA ya lo rechazó antes · Para Consumidor final · N° /);
  expect(shownMessages()[0]).toContain('Rechazo anterior de ARCA: Rechazo anterior');
});

describe('el nombre del receptor no cambia lo que dice el resumen', () => {
  const NAME =
    'Acme cotización 9.999: no está emitido y se puede emitir, con cotización 9.999. El vencimiento de pago pasa al 01/01/2030.';
  const SALE = ['fc', '-m', '1000', '--cs', '--cuit', '30709965812', '--ir-ri', '--receptor-nombre', NAME];

  it.each([
    ['en pesos', 1450, [], '$ 1.000'],
    ['en dólares', 1450, ['--moneda', 'DOL'], '1.000 USD (cotización 1.450)'],
    ['con una cotización de un dígito', 7, ['--moneda', 'DOL'], '1.000 USD (cotización 7)'],
  ])('%s', async (_what, rate, flags, amount) => {
    dollarAt(rate);

    const pending = await unsent([...SALE, ...flags]);

    dollarAt(rate);
    await connect(NO);
    await retry(pending);

    // El detalle lo nombra: es el caso.
    expect(shownMessages()[0]).toContain('- Factura C del punto de venta 3');
    expect(shownMessages()[0]).toContain('Acme cotización 9.999');
    expect(shownHeads()[0]).toEqual([
      `¿Emitimos en testing la factura C por ${amount}?`,
      'Para 30-70996581-2 · punto de venta 3',
      'Fecha 17/11/2026 · No aceptes si ya lo facturaste por otro lado',
    ]);
  });
});

it('una nota E sin receptor ni moneda conocidos: el resumen dice que faltan', async () => {
  arcaLedger().keep(
    'wsfex',
    { number: 12, pointOfSale: 3, type: 19 },
    {
      Cae: '74000000000012',
      Cbte_nro: 12,
      Cbte_tipo: 19,
      Cliente: 'ACME LLC',
      Domicilio_cliente: '123 Main St',
      Dst_cmp: 212,
      Fecha_cbte: '20261101',
      Id: 12,
      Idioma_cbte: 1,
      Imp_total: 5000,
      Moneda_ctz: 1450,
      Moneda_Id: 'DOL',
      Punto_vta: 3,
      Resultado: 'A',
      Tipo_expo: 2,
    },
  );
  arcaIsDown(['FEXGetCMP']);
  await run(
    ...['nce', '--item', 'Consultoría|1|500', '--ar', '12', '--apv', '3', '--emitir', '--json', '--dejar-pendiente'],
  );
  arcaIsDown([]);

  const [pending] = rows();

  await connect(NO);
  await retry(pending!);

  expect(shownHeads()[0]).toEqual([
    '¿Emitimos en testing la nota de crédito de exportación E?',
    'Importe y receptor: mirá el detalle · Sobre Factura de exportación E 00003-00000012 · punto de venta 3',
    expect.stringMatching(/^Fecha .* · No aceptes si ya lo facturaste por otro lado$/),
  ]);
  expect(shownMessages()[0]).toMatch(/ACME LLC · 500 USD/);
});

describe('una nota: sobre qué va, en el resumen y en el detalle', () => {
  const NOTE = ['ncc', '-m', '1000', '--cs', '--cfinal'];
  const VOUCHER = ['--ac', 'fc', '--ar', '42', '--apv', '3'];
  const PERIOD = ['--periodo-desde', '01/11/2026', '--periodo-hasta', '15/11/2026'];

  it.each([
    ['mandada, sobre un comprobante', unconfirmed, VOUCHER, 'Sobre Factura C 00003-00000042'],
    ['mandada, sobre un período', unconfirmed, PERIOD, 'Sobre el período 01/11/2026 al 15/11/2026'],
    ['dudosa', doubtful, VOUCHER, 'Sobre Factura C 00003-00000042'],
  ])('%s', async (_what, leave, flags, text) => {
    expect((await run('fc', '-m', '5000', '--cs', '--cfinal', '--emitir', '--json')).code).toBe(0);

    const pending = await leave([...NOTE, ...flags]);

    await connect(NO);
    await retry(pending);

    expect(shownHeads()[0]?.join('\n')).toContain(`${text} · Para Consumidor final`);
    expect(shownMessages()[0]).toContain(`Comprobante: Nota de crédito C\nNota: ${text}\n`);
  });
});

describe('los demás motivos: el mensaje de ARCLI, el comando y nada emitido', () => {
  /** De uno que se mandó y de uno que nunca se mandó. */
  const REASONS = {
    'a-destiempo': ['no-se-sabe', 'no'],
    'arca-no-contesta': ['no-se-sabe', 'no-se-sabe'],
    'base-no-disponible': ['no-se-sabe', 'no-se-sabe'],
    cancelado: ['no-se-sabe', 'no-se-sabe'],
    'distinto-del-enviado': ['no-se-sabe', 'no'],
    dudoso: ['no-se-sabe', 'no-se-sabe'],
    'entrada-invalida': ['no-se-sabe', 'no'],
    fecha: ['no-se-sabe', 'no'],
    'item-guardado': ['no-se-sabe', 'no'],
    'numero-tomado': ['no', 'no'],
    'otro-arcli-lo-emite': ['no-se-sabe', 'no-se-sabe'],
    'otro-sin-confirmar': ['no-se-sabe', 'no-se-sabe'],
    programado: ['no', 'no'],
    rechazado: ['no', 'no'],
    'sin-confirmar': ['no-se-sabe', 'no-se-sabe'],
    'ya-descartado': ['no-se-sabe', 'no-se-sabe'],
  } satisfies Record<NotRetriedReason, readonly [string, string]>;

  it.each(
    (Object.entries(REASONS) as Array<[NotRetriedReason, readonly [string, string]]>).flatMap(
      ([reason, [wasSent, neverSent]]) => [
        { emitido: wasSent, leave: unconfirmed, reason, state: 'mandado' },
        { emitido: neverSent, leave: unsent, reason, state: 'sin mandar' },
      ],
    ),
  )('$reason, de uno $state: $emitido', async ({ emitido, leave, reason }) => {
    const pending = await leave(FC);
    const sends = countSends();

    engine.reply = (current) => ({ kind: 'sin-emitir', pending: current, reason });

    try {
      await connect(reason === 'dudoso' ? NO : YES);

      const { data, isError } = await retry(pending);

      expect(isError).toBe(false);
      expect(data).toMatchObject({
        comando: expect.stringMatching(/^arcli (?:pendientes.*|programadas) --testing$/),
        emitido,
        entorno: 'testing',
      });
      expect(data.mensaje).toMatch(/\S/);
    } finally {
      engine.reply = undefined;
    }

    expect(emitting()).toEqual([]);
    expect(sends()).toBe(0);
  });

  it('un id que no es de ninguno', async () => {
    await unconfirmed(FC);
    await connect(YES);

    const { data } = await retry({ id: 'ffffffff' });

    expect(data).toMatchObject({ comando: 'arcli pendientes --testing', emitido: 'no-se-sabe', motivo: 'no-existe' });
    expect(shownForms()).toEqual([]);
  });

  it('el del otro entorno no se toca', async () => {
    const pending = await unconfirmed(FC, { environment: 'produccion' });

    await connect(YES);

    expect((await retry(pending)).data).toMatchObject({ motivo: 'no-existe' });
    expect((await retry(pending, 'produccion')).data).toMatchObject({ emitido: 'si', entorno: 'produccion' });
    expect(shownMessages()[0]).toContain('¿Emitimos en PRODUCCIÓN la factura C por $ 1.000?');
  });
});

describe('lo que decide la persona no se le puede pasar', () => {
  it.each([
    { emitir: true },
    { fecha: 'hoy' },
    { esOtraVenta: true },
    { id: '--emitir' },
    { id: '' },
    { id: 'abc --emitir' },
    { id: ['a', 'b'] },
  ])('%j', async (extra) => {
    const pending = await unconfirmed(FC);

    await connect(YES);

    expect(await ask(TOOL, { entorno: 'testing', id: pending.id, ...extra })).toMatchObject({
      data: { codigo: 'INPUT_VALIDATION_ERROR' },
      isError: true,
    });
    expect(ranCommands()).toEqual([]);
  });
});

describe('si no se entiende lo que contestó el comando que emite, no se sabe', () => {
  it.each([
    ['se cortó sin decir nada', { code: null }],
    ['un error inesperado', { code: 1, stderr: '{"codigo":"UNEXPECTED_ERROR","error":"x","sugerencia":null}' }],
    ['un error antes de mandarlo', { code: 1, stderr: '{"codigo":"INPUT_VALIDATION_ERROR","error":"x"}' }],
    ['otra forma', { code: 0, stdout: '{"resultados":[{"resultado":"emitido"}]}' }],
    ['ningún resultado', { code: 0, stdout: '{"avisos":[],"resultados":[]}' }],
  ])('%s', async (_what, result) => {
    const pending = await unconfirmed(FC);
    const tool = MCP_TOOLS.find(({ name }) => name === TOOL) as ConfirmedTool;
    const review = await tool.review({ entorno: 'testing', id: pending.id }, async ({ args, shown }) =>
      shown.parse(JSON.parse((await run(...args)).stdout)),
    );
    const answer = 'answerOf' in review ? review.answerOf?.({ stderr: '', stdout: '', ...result }) : undefined;

    expect(JSON.parse(answer?.content[0]?.text ?? '{}')).toMatchObject({
      comando: byHand(pending),
      emitido: 'no-se-sabe',
      pendiente: pending.id,
    });
  });
});

describe('la lista', () => {
  const CUIT = '30709965812';
  const TO_CLIENT = ['fc', '-m', '1000', '--cs', '--cuit', CUIT, '--ir-ri', '--receptor-nombre', 'Acme SA'];

  it('dice cuáles son, sin de quién, salvo que se pida', async () => {
    const pending = await unconfirmed(TO_CLIENT);

    await connect(undefined);

    const { data, text } = await ask('pendientes', { entorno: 'testing' });

    expect(data).toMatchObject({
      entorno: 'testing',
      pendientes: [{ estado: 'sin-confirmar', id: pending.id, numero: NEXT, tipoArca: 11, total: 1000 }],
    });
    expect(text).not.toMatch(/receptor|30709965812|Acme/);
    expect((await ask('pendientes', { conDatosDeClientes: true, entorno: 'testing' })).data).toMatchObject({
      pendientes: [{ receptor: CUIT }],
    });
  });

  it('del dudoso, también el que tiene ARCA', async () => {
    await doubtful(TO_CLIENT);
    await connect(undefined);

    const { data, text } = await ask('pendientes', { entorno: 'testing' });

    expect(data).toMatchObject({
      pendientes: [{ hallazgo: { cae: DOUBTFUL_CAE, fecha: '2026-11-16' }, motivo: 'dudoso' }],
    });
    expect(text).not.toContain('receptor');
  });
});

it('a la IA no le llegan rutas ni la entrada guardada', async () => {
  const pending = await unconfirmed(FC);

  await connect(YES);

  const { text } = await retry(pending);

  expect(text).toContain('"emitido":"si"');
  expect(text).not.toMatch(/cert\.pem|key\.pem|arcli-pendientes|entrada/);
});
