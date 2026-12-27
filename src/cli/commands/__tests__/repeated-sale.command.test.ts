import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../../modules/local-data/local-data-error';
import type { PendingEvent, PendingStore } from '../../../modules/pending/pending-store';
import type { SqlitePendingStoreOptions } from '../../../services/data';
import { pendingDatabaseFile } from '../../../testing/pending-database';
import { reviewBatch } from '../../interactive/batch-review';

import {
  arca,
  arcaIsDown,
  EXPIRED,
  location,
  MINUTE,
  mustRecord,
  neverSent,
  queries,
  queue,
  rowOf,
  rows,
  run,
  savedVoucher,
  seen,
  writeConfig,
} from './pendientes.fixture';
import { batchArgs, CLIENT_CUIT, errorOf, FC, FE, inputFile, inTerminal } from './pending-unsent.fixture';
import {
  ALREADY_ISSUED,
  arcaLedger,
  authorizedNumbers,
  caeOf,
  cutSale,
  emit,
  expectStopped,
  FAMILIES,
  ISSUE_ANOTHER,
  NEXT,
  OTHER_SALE,
  states,
  stored,
  takeNumber,
  useRepeatedSales,
} from './repeated-sale.fixture';

/**
 * Se cortó la conexión después de mandar una venta, ARCA la autorizó, y la persona (o su script) la carga de nuevo: antes
 * de mandarla se consulta la que quedó sin confirmar, y se frena una sola vez. Cada test cuenta lo que autorizó ARCA. El
 * pendiente viejo después de repetirla, en pending-retry.repeated.test.ts; el asistente, en
 * repeated-sale.assistant.test.ts; con procesos de verdad, en repeated-sale.e2e.ts.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));
vi.mock('../../interactive/batch-review', () => ({
  reviewBatch: vi.fn(),
  reviewBatchResult: vi.fn(async () => undefined),
}));

/** Lo que cambia el test en la cola de verdad. */
const hooks = vi.hoisted(() => ({
  beforeRecord: undefined as ((event: PendingEvent) => Promise<void> | void) | undefined,
  list: undefined as (() => never) | undefined,
}));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqlitePendingStore: (options: SqlitePendingStoreOptions): PendingStore => {
      const store = actual.openSqlitePendingStore(options);

      return {
        ...store,
        findAlike: async (keys) => hooks.list?.() ?? store.findAlike(keys),
        list: async () => hooks.list?.() ?? store.list(),
        async record(ref, event) {
          await hooks.beforeRecord?.(event);

          return store.record(ref, event);
        },
      };
    },
  };
});

useRepeatedSales();

afterEach(() => {
  hooks.beforeRecord = undefined;
  hooks.list = undefined;
});

const DAY = 24 * 60 * MINUTE;
const YES = 'Sí, emitir ahora';
const SERVICES = [
  ['fc', FC],
  ['fe', FE],
] as const;
const tomorrow = () => void vi.setSystemTime(Date.now() + DAY);
/** La venta que emite el JSON de `--cargar`. */
const FC_INPUT = {
  concepto: 'servicios',
  ivaReceptor: 'consumidor-final',
  montoTotal: 1000,
  tipoDocumento: 'consumidor-final',
};
const FE_INPUT = {
  codigoMoneda: 'PES',
  items: [{ cantidad: 1, descripcion: 'Consultoría', precioUnitario: 1500 }],
  paisDestino: 212,
  receptorDomicilio: '123 Main St',
  receptorNombre: 'ACME LLC',
};

describe('repetir una venta que se cortó y que ARCA autorizó', () => {
  it.each(FAMILIES)('$name: no manda nada y da su CAE; repetida otra vez, sale', async ({ args, keepAssociated }) => {
    keepAssociated();

    const pending = await cutSale(args);
    const repeated = await emit(args);

    expect(authorizedNumbers(), 'autorizaciones al repetirla').toEqual([NEXT]);
    expectStopped(repeated, pending);
    expect(rows()).toMatchObject([{ cae: caeOf(), estado: 'emitido', id: pending.id, numero: NEXT }]);
    expect(await savedVoucher(caeOf())).toMatchObject({ cae: caeOf(), numero: NEXT });

    const again = await emit(args);

    expect(again.code, again.stderr).toBe(0);
    expect(authorizedNumbers(), 'autorizaciones al repetirla otra vez').toEqual([NEXT, NEXT + 1]);
    expect(JSON.parse(again.stdout)).toMatchObject({ cae: caeOf(1), numero: NEXT + 1 });
  });

  it.each(SERVICES)('%s sin --json: muestra el CAE y dice que ya está emitida', async (_name, args) => {
    await cutSale(args);

    const result = await run(...args, '--emitir');

    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(result.code).toBe(1);
    expect(seen(result)).toContain(caeOf());
    expect(seen(result)).toMatch(/ya está emitid[ao]/i);
    expect(seen(result)).toMatch(/otra venta/i);
  });

  it.each([
    ['fc', FC, ['fc'], FC_INPUT],
    ['fe', FE, ['fe'], FE_INPUT],
  ] as const)('%s: cortada por flags y repetida con --cargar', async (_name, cut, args, input) => {
    const pending = await cutSale(cut);
    const loaded = [...args, '--cargar', inputFile(input)];

    expectStopped(await emit(loaded), pending);
    expect(authorizedNumbers()).toEqual([NEXT]);
    expect((await emit(loaded)).code).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });

  it.each(SERVICES)('%s: el comprobante ya está guardado cuando el pendiente se cierra', async (_name, args) => {
    let savedAtClose: unknown;

    await cutSale(args);
    hooks.beforeRecord = async ({ hecho }) => {
      if (hecho === 'emitido') {
        savedAtClose = await savedVoucher(caeOf());
      }
    };
    await emit(args);

    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(savedAtClose).toMatchObject({ cae: caeOf(), numero: NEXT });
  });

  it('con Ctrl+C mientras se la consulta no se manda nada', async () => {
    // Con el número libre: si no la frena la señal, sale.
    await cutSale(FC, { arrives: false });
    arca().respond((operation) => {
      if (operation === 'FECompConsultar') {
        process.emit('SIGINT', 'SIGINT');
      }

      return undefined;
    });

    const { code } = await emit(FC);

    expect(authorizedNumbers()).toEqual([]);
    expect(code).toBe(130);
  });
});

describe('cuál es igual', () => {
  const FC_PRODUCTS = ['fc', '-m', '1000', '--cp', '--cfinal'];

  it.each<[string, readonly string[], readonly string[], () => void]>([
    ['fc, otro día', FC, FC, tomorrow],
    ['fe, otro día', FE, FE, tomorrow],
    ['fc, con otra fecha escrita', FC, [...FC, '--fecha', '20/11/2026'], () => undefined],
    ['fc, con otro concepto', FC, FC_PRODUCTS, () => undefined],
    [
      'fe, con otra descripción',
      FE,
      [...FE.slice(0, 7), '--item', 'Diseño|1|1500', '--moneda', 'PES'],
      () => undefined,
    ],
  ])('%s: sigue siendo la misma', async (_name, cut, repeated, between) => {
    const pending = await cutSale(cut);

    between();
    expectStopped(await emit(repeated), pending);
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it.each(SERVICES)('%s: también si el proceso que la mandó murió y su envío ya venció', async (_name, args) => {
    const pending = await cutSale(args);
    const database = new DatabaseSync(pendingDatabaseFile(location()));

    database.exec("UPDATE pendientes SET estado = 'enviando', error_codigo = NULL, error_texto = NULL");
    database.close();
    vi.setSystemTime(Date.now() + EXPIRED);

    expectStopped(await emit(args), pending);
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it.each<[string, readonly string[], readonly string[]]>([
    ['otro total', FC, ['fc', '-m', '1000,01', '--cs', '--cfinal']],
    ['otro receptor', FC, ['fc', '-m', '1000', '--cs', '--cuit', CLIENT_CUIT, '--ir-rm']],
    ['otro punto de venta', FC, [...FC, '--pv', '4']],
    ['otro tipo', FC, ['rc', ...FC.slice(1)]],
    ['otra moneda', FC, [...FC, '--moneda', 'DOL', '--misma-moneda']],
    ['otro entorno', FC, [...FC, '--produccion']],
    ['fe, otro total', FE, [...FE.slice(0, 7), '--item', 'Consultoría|1|1501', '--moneda', 'PES']],
    ['fe, otro receptor', FE, ['fe', '--receptor-nombre', 'ACME LLC II', ...FE.slice(3)]],
  ])('%s: es otra venta, sale sin consultar la que quedó', async (_name, cut, other) => {
    const pending = await cutSale(cut);
    const looked = queries().length;
    const { code, stderr } = await emit(other);

    expect(code, stderr).toBe(0);
    expect(arcaLedger().authorizations).toHaveLength(2);
    expect(queries().length - looked).toBe(0);
    expect(rowOf(pending.id)).toEqual(pending);
  });

  it.each<[string, readonly PendingEvent[]]>([
    ['a revisar', [{ hallazgo: { cae: '76000000000001' }, hecho: 'dudoso' }]],
    ['sin enviar, porque su número era de otra', [{ hallazgo: { cae: '76000000000001' }, hecho: 'numero-de-otro' }]],
    ['descartada', [{ hecho: 'numero-libre' }, { hecho: 'descartado' }]],
    ['emitida', [{ cae: '75000000000001', fuente: 'consulta', hecho: 'emitido', numero: NEXT }]],
  ])('una igual %s no frena', async (_name, events) => {
    const pending = await cutSale(FC);

    for (const event of events) {
      await mustRecord(queue(), await stored(pending), event);
    }

    const [before, looked] = [rowOf(pending.id), queries().length];

    expect((await emit(FC)).code).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
    expect(queries().length - looked).toBe(0);
    expect(rowOf(pending.id)).toEqual(before);
  });

  it('una igual que nunca se mandó no frena', async () => {
    await neverSent();

    expect((await emit(FC)).code).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(queries()).toEqual([]);
    expect(states()).toEqual(['sin-enviar -', `emitido ${NEXT}`]);
  });
});

describe('su número está libre: ARCA no la recibió', () => {
  it.each(SERVICES)(
    '%s: no frena, la nueva ocupa ese número, y repetirla otra vez también sale',
    async (_name, args) => {
      const pending = await cutSale(args, { arrives: false });

      expect((await emit(args)).code).toBe(0);
      expect(authorizedNumbers(), 'una sola autorización').toEqual([NEXT]);
      expect(rows().at(-1)).toMatchObject({ cae: caeOf(), estado: 'emitido', numero: NEXT });
      // Sigue abierta y con su número: sin él se podría emitir como otra venta.
      expect(rowOf(pending.id)).toMatchObject({ estado: 'sin-confirmar', numero: NEXT });

      // Lo que hay ahora en su número es de la nueva, no de ella: no frena.
      expect((await emit(args)).code).toBe(0);
      expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
      expect(rowOf(pending.id)).toMatchObject({ cae: null, numero: NEXT });
      expect(rowOf(pending.id).estado).toMatch(/^(a-revisar|sin-confirmar)$/);
    },
  );

  it('si la cortada llega a ARCA después de verlo libre y antes de pedir el número, sale una sola', async () => {
    await cutSale(FC, { arrives: false });

    const late = arca().requests.findLast(({ operation }) => operation === 'FECAESolicitar')!;

    arca().respond((operation) => {
      if (operation === 'FECompUltimoAutorizado' && arcaLedger().authorizations.length === 0) {
        arcaLedger().answer('FECAESolicitar', late.body);
      }

      return undefined;
    });
    await emit(FC);

    expect(authorizedNumbers()).toEqual([NEXT]);
  });
});

describe('no se sabe si es la suya: no frena, y queda anotado lo que se vio', () => {
  const OTHER = { Imp_total: 99_999, ImpTotal: 99_999 };
  const HALF_MATCH = { CbteFch: '20261117', Fecha_cbte: '20261117' };

  it.each([
    ['fc, lo ocupa otra', FC, OTHER, 'sin-enviar -'],
    ['fc, coincide a medias', FC, HALF_MATCH, `a-revisar (dudoso) ${NEXT}`],
    ['fe, lo ocupa otra', FE, OTHER, 'sin-enviar -'],
    ['fe, coincide a medias', FE, HALF_MATCH, `a-revisar (dudoso) ${NEXT}`],
  ] as const)('%s', async (_name, args, changes, state) => {
    takeNumber(await cutSale(args, { arrives: false }), changes);

    const { code, stderr } = await emit(args);

    expect(code, stderr).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT + 1]);
    expect(states()).toEqual([state, `emitido ${NEXT + 1}`]);
  });

  it.each(SERVICES)('%s: ARCA no contesta la consulta', async (_name, args) => {
    const pending = await cutSale(args);

    arcaIsDown();

    expect((await emit(args)).code).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
    expect(rowOf(pending.id)).toMatchObject({ estado: 'sin-confirmar', numero: NEXT });
  });
});

describe('dos iguales sin confirmar', () => {
  it.each(SERVICES)('%s, las dos en ARCA: frena una vez por cada una', async (_name, args) => {
    const first = await cutSale(args);
    const second = await cutSale(args, { blind: true });

    expectStopped(await emit(args), first, caeOf(0));
    expect(states()).toEqual([`emitido ${NEXT}`, `sin-confirmar ${NEXT + 1}`]);
    expectStopped(await emit(args), second, caeOf(1));
    expect(states()).toEqual([`emitido ${NEXT}`, `emitido ${NEXT + 1}`]);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
    expect((await emit(args)).code).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1, NEXT + 2]);
  });

  it('si la primera no es la que salió, mira la segunda', async () => {
    takeNumber(await cutSale(FC, { arrives: false }), { ImpTotal: 99_999 });

    const second = await cutSale(FC, { blind: true });

    expectStopped(await emit(FC), second);
    expect(authorizedNumbers()).toEqual([NEXT + 1]);
    expect(states()).toEqual(['sin-enviar -', `emitido ${NEXT + 1}`]);
  });
});

describe('un lote', () => {
  /** El lote de $ 1.000, $ 2.000 y $ 3.000, con las de `cut` ya cortadas y autorizadas. */
  async function batchAfterCutting(...cut: ReadonlyArray<1 | 2 | 3>) {
    for (const position of cut) {
      await cutSale(['fc', '-m', String(position * 1000), '--cs', '--cfinal'], { blind: true });
    }

    return batchArgs({}, {}, {});
  }

  it.each([
    ['la segunda', [2], ['#2'], ['#1', '#3']],
    ['la primera y la última', [1, 3], ['#1', '#3'], ['#2']],
  ] as const)('ya salió %s: no se manda ninguna, y repetido salen todas', async (_name, cut, named, others) => {
    const args = await batchAfterCutting(...cut);
    const result = await emit(args);

    expect(arcaLedger().authorizations, 'las cortadas y ninguna más').toHaveLength(cut.length);
    expect(result, result.stderr).toMatchObject({ code: 1, stdout: '' });

    const { codigo, detalles, error } = errorOf(result);

    expect([codigo, detalles?.codigoCausa]).toContain('EMISSION_UNCERTAIN');
    named.forEach((position) => expect(error).toContain(position));
    others.forEach((position) => expect(error).not.toContain(position));
    cut.forEach((_position, index) => expect(result.stderr).toContain(caeOf(index)));
    expect(rows().map(({ estado }) => estado)).toEqual(cut.map(() => 'emitido'));

    const again = await emit(args);

    expect(again.code, again.stderr).toBe(0);
    expect(arcaLedger().authorizations).toHaveLength(cut.length + 3);
  });

  it('dos iguales adentro del lote salen las dos', async () => {
    const { code } = await emit(batchArgs({ montoTotal: 1000 }, { montoTotal: 1000 }));

    expect(code).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
    expect(queries()).toEqual([]);
  });

  it('la que se corta en el medio no frena a la igual que sigue', async () => {
    arca().respond((operation, call) =>
      operation === 'FECAESolicitar' && call === 1 ? { corta: (voucher) => voucher } : undefined,
    );

    const { code } = await emit(batchArgs({ montoTotal: 1000 }, { montoTotal: 1000 }));

    expect(code).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });

  describe('en una terminal', () => {
    it.each([
      ['no', /^No/, 2],
      ['sí', /^Sí/, 5],
    ] as const)('con dos que ya salieron pregunta una sola vez: %s', async (_name, answer, authorized) => {
      const args = await batchAfterCutting(1, 3);
      const asked = inTerminal(YES, answer);

      vi.mocked(reviewBatch).mockResolvedValue([1, 2, 3]);
      await run(...args);

      expect(arcaLedger().authorizations).toHaveLength(authorized);
      expect(asked).toHaveLength(2);
      expect(asked[1]?.marked).toMatch(/^No/);
      [0, 1].forEach((position) => expect(asked[1]?.seenBefore).toContain(caeOf(position)));
      expect(rows().slice(0, 2)).toMatchObject([{ estado: 'emitido' }, { estado: 'emitido' }]);
    });

    it('con varias, la pregunta y las respuestas van en plural', async () => {
      const args = await batchAfterCutting(1, 3);
      const asked = inTerminal(YES, /^No/);

      vi.mocked(reviewBatch).mockResolvedValue([1, 2, 3]);

      expect((await run(...args)).code).toBe(0);
      expect(asked[1]).toMatchObject({
        labels: ['Sí, emitir todas', 'No, ya están emitidas'],
        message: '¿Son otras ventas?',
      });
    });

    it('la que se sacó en la vista no se mira', async () => {
      const args = await batchAfterCutting(2);
      const [asked, looked] = [inTerminal(YES), queries().length];

      vi.mocked(reviewBatch).mockResolvedValue([1, 3]);
      await run(...args);

      expect(asked).toHaveLength(1);
      expect(queries().length - looked).toBe(0);
      expect(arcaLedger().authorizations).toHaveLength(3);
    });
  });
});

describe('en una terminal', () => {
  it.each([
    ['fc, no', FC, ALREADY_ISSUED],
    ['fc, Esc', FC, 'Esc'],
    ['fc, Ctrl+C', FC, 'Ctrl+C'],
    ['fe, no', FE, ALREADY_ISSUED],
    ['fe, Esc', FE, 'Esc'],
  ] as const)('%s: muestra la emitida, pregunta y no manda nada', async (_name, args, answer) => {
    await cutSale(args);

    const asked = inTerminal(YES, answer);

    await run(...args);

    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(asked[1]).toMatchObject({
      labels: expect.arrayContaining([ALREADY_ISSUED, ISSUE_ANOTHER]) as string[],
      marked: ALREADY_ISSUED,
      message: OTHER_SALE,
      seenBefore: expect.stringContaining(caeOf()) as string,
    });
    expect(asked).toHaveLength(2);
    expect(states()).toEqual([`emitido ${NEXT}`]);
  });

  it.each(SERVICES)('%s, es otra venta: sale en la misma corrida', async (_name, args) => {
    await cutSale(args);

    const asked = inTerminal(YES, ISSUE_ANOTHER);
    const { code, stdout } = await run(...args);

    expect(asked.map(({ message }) => message)).toEqual([expect.stringMatching(/Emitimos/), OTHER_SALE]);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
    expect(code).toBe(0);
    expect(stdout).toContain(caeOf(1));
    expect(states()).toEqual([`emitido ${NEXT}`, `emitido ${NEXT + 1}`]);
  });

  it.each(SERVICES)('%s con `emitir` en la config: como con --emitir', async (_name, args) => {
    await cutSale(args);
    writeConfig({ exportacion: { actividad: 620100 }, output: { emitirPorDefecto: true }, pdf: 'nunca' });

    const asked = inTerminal();
    const { code } = await run(...args);

    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(asked).toEqual([]);
    expect(code).toBe(1);
  });

  it.each(SERVICES)('%s con --emitir: no pregunta, es el error de un script', async (_name, args) => {
    await cutSale(args);

    const asked = inTerminal();
    const { code } = await run(...args, '--emitir');

    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(asked).toEqual([]);
    expect(code).toBe(1);
  });
});

/** Así lo pide la sugerencia de la E sin confirmar: ARCA no autoriza dos veces el mismo número. */
describe('fe con el número y el Id de la que quedó sin confirmar', () => {
  const sameAs = ({ id_solicitud: requestId, numero }: Awaited<ReturnType<typeof cutSale>>) => ({
    id: ['--id-solicitud', String(requestId)],
    number: ['--numero', String(numero)],
  });

  it.each([
    ['ya estaba en ARCA', true],
    ['no había llegado', false],
  ])('%s: no frena, sale con su CAE y ARCA autoriza una', async (_name, arrives) => {
    const pending = await cutSale(FE, { arrives });
    const { id, number } = sameAs(pending);
    const { code, stderr, stdout } = await emit([...FE, ...number, ...id]);

    expect(code, stderr).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ cae: caeOf(), numero: NEXT });
    expect(authorizedNumbers()).toEqual([NEXT]);

    // El pendiente viejo no vuelve a salir, ni solo ni por su id.
    await run('pendientes', 'reintentar', '--emitir', '--json');
    await run('pendientes', 'reintentar', pending.id, '--emitir', '--json');
    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(states()).toEqual([`a-revisar (dudoso) ${NEXT}`, `emitido ${NEXT}`]);
  });

  it.each([
    ['la primera', 0],
    ['la segunda', 1],
  ])(
    'con dos iguales cortadas que están en ARCA, repetir %s: sale con su CAE y no frena por la otra',
    async (_name, which) => {
      const cut = [await cutSale(FE, { blind: true }), await cutSale(FE, { blind: true })];

      expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);

      const { id, number } = sameAs(cut[which]!);
      const { code, stderr, stdout } = await emit([...FE, ...number, ...id]);

      expect(code, stderr).toBe(0);
      expect(JSON.parse(stdout)).toMatchObject({ cae: caeOf(which), numero: NEXT + which });
      expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
    },
  );

  it.each(['id', 'number'] as const)('con uno solo de los dos (%s), frena', async (which) => {
    const pending = await cutSale(FE);

    expectStopped(await emit([...FE, ...sameAs(pending)[which]]), pending);
    expect(authorizedNumbers()).toEqual([NEXT]);
  });
});

describe('lo que no cambia', () => {
  it.each(SERVICES)('%s sin nada en la cola: ninguna consulta de más', async (_name, args) => {
    expect((await emit(args)).code).toBe(0);
    expect(queries()).toEqual([]);
  });

  it.each([
    ['fc --revisar', [...FC, '--revisar']],
    ['fe --revisar', [...FE, '--revisar']],
    ['fc --previsualizar', [...FC, '--previsualizar']],
    ['fe --previsualizar', [...FE, '--previsualizar']],
  ])('%s no consulta la cortada ni la toca, también si la cola falla', async (_name, args) => {
    const pending = await cutSale(args.slice(0, -1));
    const looked = queries().length;

    // La lee solo para avisar de una programada igual (`findScheduledAlike`).
    expect((await run(...args, '--json')).code).toBe(0);
    hooks.list = () => {
      throw new LocalDataError('locked', 'base falsa');
    };
    expect((await run(...args, '--json')).code).toBe(0);
    expect(queries().length - looked).toBe(0);
    expect(rowOf(pending.id)).toEqual(pending);
  });

  it.each(['damaged', 'locked', 'read-only'] as const)('la cola no se puede leer (%s): sale igual', async (reason) => {
    hooks.list = () => {
      throw new LocalDataError(reason, `base falsa: ${reason}`);
    };

    for (const args of [FC, FE]) {
      const { code, stderr } = await emit(args);

      expect(code, stderr).toBe(0);
    }

    expect(authorizedNumbers()).toEqual([NEXT, NEXT]);
  });

  it('en el lugar de la cola hay una carpeta: sale igual', async () => {
    mkdirSync(pendingDatabaseFile(location()), { recursive: true });

    expect((await emit(FC)).code).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT]);
  });
});
