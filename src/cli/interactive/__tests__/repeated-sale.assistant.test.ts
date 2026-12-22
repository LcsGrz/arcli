import { describe, expect, it, vi } from 'vitest';

import type { VoucherRequest } from '../../../modules/billing/voucher-request';
import type { ExportVoucherPayload } from '../../../modules/export/export.types';
import { BACK } from '../../../modules/interactive/wizard';
import { exportRow, type Row, wsfeRow } from '../../../modules/pending/__tests__/voucher-match.fixtures';
import { readPendingRows } from '../../../testing/pending-database';
import { stripAnsi } from '../../../ui';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { sdk } from '../../__tests__/clock.fixture';
import { dataDirectory } from '../../data-directory';
import { runInteractiveMode } from '../interactive-mode';

import { EMIT, expectFinished, runAssistant, useOnePathFixture } from './one-path.fixture';
import { ctrlC, type Steps } from './one-path.prompts';
import { BATCH_FILE, EXIT, fileSteps, FLOWS, MENU, useInputFiles } from './pending-flows.fixture';
import type { ScriptedAnswer } from './script';

/**
 * Repetir en el asistente una venta que se cortó y que ARCA autorizó: en cada flujo que emite se muestra la que ya salió y
 * se pregunta si es otra. Se cuenta lo que autorizó ARCA (falso). Cuál es igual y qué se anota en la cola, en
 * repeated-sale.command.test.ts.
 */
vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../prompts', async (original) =>
  (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>()),
);
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());
vi.mock('../../../modules/parameters/health', () => ({ checkArcaHealth: vi.fn(async () => 'funcionando') }));
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));
// La vista del lote marca los dos primeros; la del resultado se cierra.
vi.mock('../batch-review', () => ({
  reviewBatch: vi.fn(async () => [1, 2]),
  reviewBatchResult: vi.fn(async () => undefined),
}));

const profile = useOnePathFixture();

useInputFiles();

const OTHER_SALE = /otras? ventas?\?$/;
const NO: Steps[number] = [OTHER_SALE, 'No, ya está emitida'];
const YES: Steps[number] = [OTHER_SALE, 'Sí, emitir otra'];
/** El último número de cada servicio en el SDK falso (`resetSdk`). */
const LAST = { wsfe: 41, wsfex: 7 } as const;
const LAST_REQUEST_ID = 41;

const rows = () => readPendingRows({ cuit: PROFILE_CUIT, dataDirectory: dataDirectory() });
const states = () => rows().map(({ estado }) => estado);

/** El SDK falso, con memoria: numera y contesta la consulta de lo que autorizó. */
function rememberSales() {
  const issued: Record<keyof typeof LAST, Row[]> = { wsfe: [], wsfex: [] };
  const caes: string[] = [];
  /** Desde qué emisión corta: la autoriza, se pierde la respuesta y tampoco contesta por su número. */
  let cutFrom = Infinity;
  const query = sdk.generic.call.getMockImplementation()!;
  const getCmp = sdk.wsfex.getCmp.getMockImplementation()!;

  function authorize(service: keyof typeof LAST, row: Row, caeField: string): string {
    const cae = `7500000000000${caes.length + 1}`;

    issued[service].push({ ...row, [caeField]: cae });
    caes.push(cae);

    if (caes.length >= cutFrom) {
      throw new Error('socket hang up');
    }

    return cae;
  }

  /** Lo que hay en ese número, si no es de antes; `null` si está libre. */
  function lookUp(service: keyof typeof LAST, number: number): Row | null | undefined {
    if (number <= LAST[service]) {
      return undefined;
    }

    if (caes.length >= cutFrom) {
      throw new Error('socket hang up');
    }

    return issued[service][number - LAST[service] - 1] ?? null;
  }

  const [approve, approveExport] = [
    sdk.wsfe.createVoucher.getMockImplementation()!,
    sdk.wsfex.authorize.getMockImplementation()!,
  ];

  sdk.wsfe.createVoucher.mockImplementation(async (request: VoucherRequest) => {
    const cae = authorize('wsfe', wsfeRow(request), 'CodAutorizacion');

    return { ...((await approve(request)) as object), cae };
  });
  sdk.wsfex.authorize.mockImplementation(async (request: { Cmp: ExportVoucherPayload }) => {
    const cae = authorize('wsfex', exportRow(request.Cmp), 'Cae');
    const answer = structuredClone(
      (await approveExport(request)) as Record<'FEXAuthorizeResult', { FEXResultAuth: Row }>,
    );

    answer.FEXAuthorizeResult.FEXResultAuth = { ...answer.FEXAuthorizeResult.FEXResultAuth, Cae: cae };

    return answer;
  });
  sdk.wsfe.getLastVoucher.mockImplementation(async () => ({ cbteNro: LAST.wsfe + issued.wsfe.length }));
  sdk.wsfex.getLastCmp.mockImplementation(async () => ({
    FEXGetLast_CMPResult: { FEXResult_LastCMP: { Cbte_nro: LAST.wsfex + issued.wsfex.length } },
  }));
  sdk.wsfex.getLastId.mockImplementation(async () => ({
    FEXGetLast_IDResult: { FEXResultGet: { Id: LAST_REQUEST_ID + issued.wsfex.length } },
  }));
  sdk.generic.call.mockImplementation(async (...args: unknown[]) => {
    const { FeCompConsReq } = (args[2] ?? {}) as { FeCompConsReq?: { CbteNro?: number } };
    const row = args[1] === 'FECompConsultar' ? lookUp('wsfe', FeCompConsReq?.CbteNro ?? 0) : undefined;

    if (row === undefined) {
      return query(...args) as unknown;
    }

    return {
      FECompConsultarResult: row ? { ResultGet: row } : { Errors: { Err: [{ Code: 602, Msg: 'Sin Resultados' }] } },
    };
  });
  sdk.wsfex.getCmp.mockImplementation(async (...args: unknown[]) => {
    const row = lookUp('wsfex', (args[0] as { Cmp: { Cbte_nro: number } }).Cmp.Cbte_nro);

    if (row === undefined) {
      return getCmp(...args) as unknown;
    }

    return {
      FEXGetCMPResult: row
        ? { FEXErr: { ErrCode: 0 }, FEXResultGet: row }
        : { FEXErr: { ErrCode: 1020, ErrMsg: 'Comprobante inexistente' } },
    };
  });

  return {
    /** Los CAE que dio ARCA, en orden. */
    caes,
    /** Corta desde la emisión `call`. */
    cutAt: (call: number) => void (cutFrom = call),
    recover: () => void (cutFrom = Infinity),
  };
}

const runMenu = (steps: Steps, onAsk?: (message: string) => void) =>
  runAssistant(() => runInteractiveMode({}), { onAsk, steps });

/** Los pasos de un flujo hasta mandarla: los de la E de `FLOWS` terminan antes. */
const upToEmit = (steps: Steps): Steps => (steps.at(-1)?.[0] === EMIT[0] ? steps : [...steps, EMIT]);

/** Se corta la emisión `call` de ese flujo, ya autorizada, y vuelve al menú. */
async function cutFlow(steps: Steps, call = 1) {
  const sales = rememberSales();

  sales.cutAt(call);
  expectFinished(await runMenu([...steps, EXIT]), [...steps, EXIT]);
  sales.recover();
  expect(sales.caes).toHaveLength(call);
  expect(states().at(-1)).toBe('sin-confirmar');

  return sales;
}

/** Lo que se vio después de "¿Emitimos?", con los espacios juntos. */
const seenIn = (run: Awaited<ReturnType<typeof runMenu>>) =>
  stripAnsi(run.after.join('') + profile.stderr).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

describe('repetir una venta que se cortó y que ARCA autorizó', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(FLOWS)('%s, no es otra: no manda nada y vuelve al menú', async (_name, flow) => {
    flow.prepare?.();

    const steps = upToEmit(flow.steps());
    const { caes } = await cutFlow(steps);
    const run = await runMenu([...steps, NO, EXIT]);

    expect(caes, 'lo que autorizó ARCA').toHaveLength(1);
    expectFinished(run, [...steps, NO, EXIT]);
    expect(run.asked.slice(-2)).toEqual([expect.stringMatching(OTHER_SALE), expect.stringMatching(MENU)]);
    expect(seenIn(run)).toContain(caes[0]);
    expect(rows()).toMatchObject([{ atajo: flow.atajo, cae: caes[0], estado: 'emitido' }]);
  });

  const DEFAULTS = FLOWS.filter(([name]) => name === 'Factura C' || name.startsWith('Factura E'));

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(DEFAULTS)('%s, es otra: sale con un número nuevo; Esc y Ctrl+C son no', async (_name, flow) => {
    const steps = upToEmit(flow.steps());
    const sales = await cutFlow(steps);
    const yes = await runMenu([...steps, YES, EXIT]);

    expect(yes.asked.slice(-2)).toEqual([expect.stringMatching(OTHER_SALE), expect.stringMatching(MENU)]);
    expectFinished(yes, [...steps, YES, EXIT]);
    expect(sales.caes).toHaveLength(2);
    expect(states()).toEqual(['emitido', 'emitido']);

    for (const [index, answer] of [BACK, undefined].entries()) {
      const before = sales.caes.length;

      // La siguiente también se corta, y se repite sin contestar.
      sales.cutAt(before + 1);
      await runMenu([...steps, EXIT]);
      sales.recover();

      // Cortada con Ctrl+C, la pregunta no gasta su paso del guion.
      const answered: Steps = answer === undefined ? [] : [[OTHER_SALE, answer as ScriptedAnswer]];
      const run = await runMenu([...steps, ...answered, EXIT], (message) => {
        if (answer === undefined && OTHER_SALE.test(message)) {
          throw ctrlC();
        }
      });

      expectFinished(run, [...steps, ...answered, EXIT]);
      expect(sales.caes, `corte ${index + 1}`).toHaveLength(before + 1);
      expect(states().at(-1)).toBe('emitido');
    }
  });
});

describe('un lote de "Cargar un archivo" con una que ya salió', () => {
  const BATCH: Steps = [...fileSteps(BATCH_FILE), EMIT];

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['no', NO, 2],
    ['sí', YES, 4],
  ] as const)('pregunta una sola vez, antes de mandar la primera: %s', async (_name, answer, authorized) => {
    // La primera sale y se corta la segunda.
    const { caes } = await cutFlow(BATCH, 2);
    const steps: Steps = [...BATCH, answer, EXIT];
    const run = await runMenu(steps);

    expect(run.asked.filter((message) => OTHER_SALE.test(message))).toHaveLength(1);
    expectFinished(run, steps);
    expect(caes).toHaveLength(authorized);
    expect(states().slice(0, 2)).toEqual(['emitido', 'emitido']);
  });
});

describe('sin una igual sin confirmar', () => {
  // La FCE no: después de emitirla pregunta si se guarda el CBU.
  it.each(FLOWS.filter(([, { atajo }]) => atajo !== 'fcea'))(
    '%s: repetida, sale sin preguntar nada',
    async (_name, flow) => {
      flow.prepare?.();

      const { caes } = rememberSales();
      const steps: Steps = [...upToEmit(flow.steps()), EXIT];

      for (const authorized of [1, 2]) {
        expectFinished(await runMenu(steps), steps);
        expect(caes).toHaveLength(authorized);
      }

      expect(states()).toEqual(['emitido', 'emitido']);
    },
  );
});
