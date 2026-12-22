import { afterEach, describe, expect, it, vi } from 'vitest';

import type { VoucherRecordStore } from '../../../modules/vouchers/voucher-record-store';
import { ArcaClientFactory } from '../../../services/arca/arca-client.factory';
import { failingVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { stripAnsi } from '../../../ui';
import { describeEmittedInThisRun, resetEmittedInThisRun } from '../../emitted-vouchers';
import { chooseOne, confirm } from '../../interactive/prompts';

import { arca, arcaIsDown, plain, rows, run, seen, writeConfig } from './pendientes.fixture';
import {
  type Answers,
  arcaLedger,
  arcaRejects,
  authorized,
  doubtful,
  FC,
  FC_ELSEWHERE,
  FE,
  NEXT,
  outcomesOf,
  person,
  reintentar,
  retryJson,
  savedState,
  SERVICES,
  TOO_OLD,
  unconfirmed,
  unsent,
  useRetryCommand,
} from './pendientes.reintentar.fixture';

/**
 * Lo que `arcli pendientes reintentar` contesta y cómo pregunta: el `--json`, sus códigos y las opciones de cada pregunta.
 * Qué se emite y qué no, en pendientes.reintentar.test.ts.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  askText: vi.fn(),
  askTextStep: vi.fn(),
  chooseOne: vi.fn(),
  chooseStep: vi.fn(),
  confirm: vi.fn(),
}));

/** Si está, `comprobantes.db` es esta. */
const data = vi.hoisted(() => ({ records: undefined as undefined | VoucherRecordStore }));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: Parameters<typeof actual.openSqliteVoucherRecordStore>[0]) =>
      data.records ?? actual.openSqliteVoucherRecordStore(options),
  };
});

useRetryCommand();

afterEach(() => {
  data.records = undefined;
  resetEmittedInThisRun();
});

const MISSING = '00000000-0000-4000-8000-000000000000';

interface Result {
  readonly cae: string | null;
  readonly comprobante: null | Readonly<Record<string, unknown>>;
  readonly mensaje: string;
  readonly motivo: string | null;
}
const resultsOf = (json: { readonly resultados: unknown }) => json.resultados as readonly Result[];

describe('el --json, byte a byte', () => {
  it('uno de cada resultado, con todas las claves', async () => {
    const pendings = [
      await unconfirmed(FC, { arrives: true }),
      await unconfirmed(FE),
      await unconfirmed(FC_ELSEWHERE, { ago: TOO_OLD }),
      await doubtful([...FC, '--pv', '5']),
    ];
    const ids = pendings.map(({ id }) => id);
    const { code, stderr, stdout } = await reintentar(...ids, MISSING, '--emitir', '--json');
    // El id también va abreviado, en los comandos de `mensaje`.
    const withoutIds = ids.reduce(
      (text, id, index) => text.replaceAll(id, `<id-${index + 1}>`).replaceAll(id.slice(0, 8), `<id-${index + 1}>`),
      stdout,
    );

    await expect(
      [
        '$ arcli pendientes reintentar <id…> --emitir --json',
        `exit: ${code}`,
        '--- stdout ---',
        withoutIds.trim(),
        '--- stderr ---',
        stderr,
      ].join('\n'),
    ).toMatchFileSnapshot('../../__tests__/__golden__/pendientes-reintentar.txt');
  });
});

describe('sin --emitir y sin nadie que confirme', () => {
  it('el motivo es `falta-emitir`, y el mensaje y el error nombran el flag', async () => {
    await unconfirmed(FC);

    const { json, stderr } = await retryJson();

    expect(outcomesOf(json)).toEqual(['sin-emitir: falta-emitir']);
    expect(resultsOf(json)[0]?.mensaje).toContain('--emitir');
    expect((JSON.parse(stderr) as { sugerencia: string }).sugerencia).toContain('--emitir');
  });

  it('uno que igual no se podía mandar da su motivo, no `falta-emitir`', async () => {
    const old = await unconfirmed(FC, { ago: TOO_OLD });
    const good = await unconfirmed(FE);
    const { json } = await retryJson(old.id, good.id);

    expect(outcomesOf(json)).toEqual(['sin-emitir: fecha', 'sin-emitir: falta-emitir']);
  });

  it('en una terminal, contestar que no es no mandarlo: no pide --emitir', async () => {
    await unconfirmed(FC);
    person({ emit: false });

    expect(seen(await reintentar())).not.toContain('--emitir');
  });
});

describe('`cae`', () => {
  it('es el de su comprobante, también si ya estaba emitido', async () => {
    await unconfirmed(FC, { arrives: true });
    await unconfirmed(FE);

    const { json } = await retryJson('--emitir');
    const caes = resultsOf(json).map(({ cae }) => cae);

    expect(outcomesOf(json).toSorted()).toEqual(['emitido', 'ya-emitido']);
    expect(caes).toEqual(resultsOf(json).map(({ comprobante }) => comprobante?.cae));
    expect(caes.every((cae) => /^75\d{12}$/.test(cae ?? ''))).toBe(true);
  });

  it('está aunque no haya comprobante para mostrar', async () => {
    const { id } = await unconfirmed(FC);

    await reintentar('--emitir');

    const [{ cae, comprobante } = { cae: null, comprobante: undefined }] = resultsOf((await retryJson(id)).json);

    expect(cae).toMatch(/^75\d{12}$/);
    expect(comprobante).toBeNull();
  });
});

describe('`entorno` y `avisos`', () => {
  it.each(['testing', 'produccion'] as const)('en %s', async (environment) => {
    expect((await retryJson(`--${environment}`)).json).toEqual({
      avisos: [],
      emitidos: 0,
      entorno: environment,
      resultados: [],
      sinEmitir: 0,
      yaEmitidos: 0,
    });
  });

  it('los que quedaron para revisar van en `avisos`', async () => {
    await doubtful(FC);

    expect((await retryJson('--emitir')).json).toMatchObject({
      avisos: [expect.stringMatching(/1 afuera.*arcli pendientes --testing/)],
      resultados: [],
    });
  });
});

it('un rechazo de ARCA sale 2 y también da PENDING_NOT_EMITTED', async () => {
  await unconfirmed(FC);
  arcaRejects(10_048);

  const { code, json, stderr } = await retryJson('--emitir');

  expect(resultsOf(json)[0]?.mensaje).toContain('ARCA lo rechazó (10048 Rechazo de prueba 10048)');
  expect(JSON.parse(stderr)).toMatchObject({ codigo: 'PENDING_NOT_EMITTED' });
  expect(code).toBe(2);
});

it('--es-otra-venta con dos ids es un error de entrada y no se consulta nada', async () => {
  const pendings = [await doubtful(FC), await doubtful(FE)];
  const before = arca().requests.length;
  const { code, stderr, stdout } = await reintentar(
    ...pendings.map(({ id }) => id),
    '--es-otra-venta',
    '--emitir',
    '--json',
  );

  expect(JSON.parse(stderr)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
  expect([code, stdout]).toEqual([1, '']);
  expect(arca().requests).toHaveLength(before);
  expect(pendings.map((pending) => savedState(pending)[0])).toEqual(['a-revisar (dudoso)', 'a-revisar (dudoso)']);
});

describe('lo emitido no se pierde', () => {
  it.each(SERVICES)('$name: queda anotado, por si no se puede escribir la salida', async ({ args }) => {
    await unconfirmed(args);
    resetEmittedInThisRun();
    await reintentar('--emitir');

    expect(authorized()).toEqual([NEXT]);
    expect(describeEmittedInThisRun().join('\n')).toContain(String(NEXT));
  });

  it.each(['en texto', 'con --json'])(
    '%s: sin poder guardarlo en esta computadora da el CAE y lo avisa',
    async (mode) => {
      await unconfirmed(FC);
      data.records = failingVoucherRecordStore('disk-full');

      const result = await reintentar('--emitir', ...(mode === 'con --json' ? ['--json'] : []));
      const [{ cae } = { cae: 'ninguno' }] = arcaLedger().authorizations;

      expect(seen(result)).toContain(cae);
      expect(seen(result)).toMatch(/no se pudo guardar/i);
      expect(result.code).toBe(0);
    },
  );
});

describe('la pregunta de la fecha', () => {
  it('con Ctrl+C no se hace ninguna otra, tampoco la de emitir', async () => {
    await unconfirmed(FC, { ago: TOO_OLD });
    await unconfirmed(FE, { ago: TOO_OLD });
    await unconfirmed(FC_ELSEWHERE);

    // Sin nada para escribir, la persona corta.
    const questions = person({ fecha: [] });
    const { code } = await reintentar();

    expect(questions.map(({ about }) => about)).toEqual(['fecha']);
    expect(authorized()).toEqual([]);
    expect(code).toBe(1);
  });

  const optionsOf = (answers: Answers) => {
    person(answers);

    return () =>
      vi
        .mocked(chooseOne)
        .mock.calls[0]?.[1].flatMap((choice) => ('name' in choice ? [stripAnsi(String(choice.name))] : []))
        .join(' | ');
  };

  it('ofrece hoy, con su fecha, si ARCA la acepta', async () => {
    await unconfirmed(FC, { ago: TOO_OLD });

    const options = optionsOf({ fecha: 'dejar' });

    await reintentar();

    expect(options()).toMatch(/hoy \(18\/11\/2026\).*otra fecha.*Dejarlo pendiente/i);
  });

  it('no ofrece hoy si el último emitido de su tipo es posterior', async () => {
    await unsent(FC, { ago: TOO_OLD });
    // Otro programa ya emitió una con fecha de mañana: ARCA no acepta una anterior.
    arcaLedger().keep(
      'wsfe',
      { number: NEXT, pointOfSale: 3, type: 11 },
      {
        CbteDesde: NEXT,
        CbteFch: '20261119',
        CbteHasta: NEXT,
        CbteTipo: 11,
        CodAutorizacion: '76000000000003',
        DocNro: 0,
        DocTipo: 99,
        EmisionTipo: 'CAE',
        ImpTotal: 1,
        MonId: 'PES',
        PtoVta: 3,
        Resultado: 'A',
      },
    );

    const options = optionsOf({ fecha: 'dejar' });

    await reintentar();

    expect(options()).toMatch(/otra fecha/i);
    expect(options()).not.toMatch(/hoy/i);
  });
});

describe('la confirmación', () => {
  it.each([
    ['uno', [FC], 'Emitirlo'],
    ['varios', [FC, FE], 'Emitirlos'],
  ])('con %s: "%s" y "Volver", que es la marcada', async (_name, sales, yes) => {
    for (const args of sales) {
      await unconfirmed(args);
    }

    person({ emit: false });
    await reintentar();

    expect(vi.mocked(confirm).mock.calls).toEqual([
      [expect.anything(), yes, 'Volver', undefined, expect.objectContaining({ defaultAnswer: false })],
    ]);
  });

  it('el aviso de que pudo facturarse por otro lado va antes que los comprobantes', async () => {
    await unconfirmed(FC);

    const questions = person({ emit: false });

    await reintentar();

    const shown = plain(questions[0]?.shown ?? '');

    expect(shown.indexOf('por otro lado')).toBeGreaterThan(-1);
    expect(shown.indexOf('por otro lado')).toBeLessThan(shown.indexOf('Factura C'));
  });

  it('un dudoso que va como otra venta dice qué tiene ARCA en su número', async () => {
    const { id } = await doubtful(FC);
    const questions = person();

    await reintentar(id, '--es-otra-venta');

    expect(plain(questions[0]?.shown ?? '')).toMatch(/ARCA tiene un comprobante.*16\/11\/2026.*número nuevo/);
    expect(authorized()).toEqual([NEXT + 1]);
  });
});

describe('cada servicio, con su certificado', () => {
  it('con el propio de exportación roto, una C se emite igual', async () => {
    const { id } = await unconfirmed(FC);

    writeConfig({
      exportacion: { actividad: 620_100, cert: { testing: '/no/existe.pem' }, key: { testing: '/no/existe.pem' } },
    });

    expect(outcomesOf((await retryJson(id, '--emitir')).json)).toEqual(['emitido']);
  });

  it('sin poder usar el de facturación, una E se emite igual', async () => {
    const { id } = await unconfirmed(FE);

    vi.spyOn(ArcaClientFactory.prototype, 'create').mockImplementation(() => {
      throw new Error('El certificado de facturación no sirve.');
    });

    expect(outcomesOf((await retryJson(id, '--emitir')).json)).toEqual(['emitido']);
  });
});

describe('cuánto se va a emitir', () => {
  const NCC = [
    'ncc',
    '-m',
    '1000',
    '--cs',
    '--cfinal',
    '--periodo-desde',
    '01/11/2026',
    '--periodo-hasta',
    '15/11/2026',
  ];

  it.each([
    ['una factura y una nota de crédito', [FC, NCC], /en testing por \$ 1\.000, y notas de crédito por \$ 1\.000\./],
    ['solo notas de crédito', [NCC], /en testing por \$ 1\.000 en notas de crédito\./],
  ])('%s: aparte, nunca restando', async (_name, sales, expected) => {
    for (const args of sales) {
      await unconfirmed(args);
    }

    expect(seen(await reintentar())).toMatch(expected);

    const questions = person({ emit: false });

    await reintentar();
    expect(plain(questions[0]?.shown ?? '')).toMatch(expected);
  });

  it('en moneda extranjera, con su cotización, también sin --emitir', async () => {
    await unconfirmed([...FC, '--moneda', 'DOL', '--cotizacion-moneda', '1450']);
    await unconfirmed(FE);

    expect(resultsOf((await retryJson()).json).map(({ mensaje }) => mensaje)).toEqual([
      expect.stringContaining('con cotización 1.450'),
      expect.stringContaining('con cotización 1.450'),
    ]);

    const questions = person({ emit: false });

    await reintentar();
    expect(plain(questions[0]?.shown ?? '').match(/USD · cotización 1\.450(?!\d)/g)).toHaveLength(2);
  });

  it('una nota E que se dejó pendiente sin leer su asociado muestra a quién, cuánto y en qué moneda', async () => {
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
      'nce',
      '--item',
      'Consultoría|1|500',
      '--ar',
      '12',
      '--apv',
      '3',
      '--emitir',
      '--json',
      '--dejar-pendiente',
    );
    arcaIsDown([]);
    expect(rows()).toMatchObject([{ estado: 'sin-enviar', moneda: null, receptor: null }]);

    // Sin emitirla también dice de quién es, en los dos formatos.
    const [notConfirmed] = resultsOf((await retryJson()).json);

    expect(notConfirmed).toMatchObject({ mensaje: expect.stringMatching(/ACME LLC · 500 USD/) as string });

    const refused = person({ emit: false });

    expect(plain((await reintentar()).stdout)).toMatch(/ACME LLC · 500 USD\): no se mandó/);
    expect(refused).toHaveLength(1);

    const questions = person();
    const result = await reintentar();
    const shown = plain(questions[0]?.shown ?? '');

    expect(shown).toContain('por 500 USD en notas de crédito.');
    expect(shown).toMatch(/ACME LLC · 18\/11\/2026 · 500 USD · cotización 1\.450/);
    expect(plain(result.stdout)).toMatch(/ACME LLC · 18\/11\/2026 · 500 USD CAE 75/);
    expect(rows()).toMatchObject([{ estado: 'emitido', receptor: 'ACME LLC' }]);
    expect(authorized()).toEqual([NEXT]);
  });

  it('uno sin número no repite a quién ni cuánto', async () => {
    await unsent(FE, { ago: TOO_OLD });

    const questions = person({ fecha: 'hoy' });

    await reintentar();

    expect(questions).toHaveLength(2);
    const [asked = '', confirmed = ''] = questions.map(({ shown }) => plain(shown));

    expect(asked.match(/ACME LLC/g)).toHaveLength(1);
    // Lo escrito se acumula: el panel de la fecha y el de la confirmación.
    expect(confirmed.match(/ACME LLC/g)).toHaveLength(2);
  });
});

describe('se había pedido guardar al receptor como cliente', () => {
  const SAVES = ['fc', '-m', '1000', '--cs', '--dni', '12345678', '--ir-cf', '--guardar-cliente', 'juana'];
  const NOTICE = /el cliente que habías pedido guardar no se guardó.*clientes agregar --dni 12345678 .*--alias juana/;

  it.each([
    ['emitido', false],
    ['ya-emitido', true],
  ])('%s: avisa y dice cómo agregarlo', async (outcome, arrives) => {
    await unconfirmed(SAVES, { arrives });
    await unconfirmed([...SAVES, '--pv', '5'], { arrives });

    const [first, second] = rows().map(({ id }) => id);
    const { json } = await retryJson(first!, '--emitir');

    expect(outcomesOf(json)).toEqual([outcome]);
    expect(json).toMatchObject({ avisos: [expect.stringMatching(NOTICE)] });
    expect(seen(await reintentar(second!, '--emitir'))).toMatch(NOTICE);
  });

  it('si no se emite, no', async () => {
    await unconfirmed(SAVES);

    expect((await retryJson()).json).toMatchObject({ avisos: [] });
  });
});
