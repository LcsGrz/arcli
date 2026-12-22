import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import type { VoucherRequest } from '../../../modules/billing/voucher-request';
import type { ExportVoucherPayload } from '../../../modules/export/export.types';
import { exportRow, type Row, wsfeRow } from '../../../modules/pending/__tests__/voucher-match.fixtures';
import { type PendingRow, readPendingRows } from '../../../testing/pending-database';
import { stripAnsi } from '../../../ui';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { sdk } from '../../__tests__/clock.fixture';
import { dataDirectory } from '../../data-directory';
import { runInteractiveMode } from '../interactive-mode';

import { EMIT, expectFinished, FC_STEPS, FE_STEPS, runAssistant, useOnePathFixture } from './one-path.fixture';
import type { Steps } from './one-path.prompts';

/**
 * La venta guardada antes de mandarla a ARCA, desde el menú del asistente: los tres lugares que emiten (A, B, C, notas y
 * Repetir; la E; y "Cargar un archivo"), con la base de verdad, que se lee cuando ARCA (falso) recibe la solicitud. Cada
 * familia, en pending-emission.command.test.ts.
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

const MENU = /Qué querés hacer/;
const EXIT: Steps[number] = [MENU, 'Salir'];
const INVOICE: Steps = [[MENU, 'Emitir factura'], ...FC_STEPS, EMIT, EXIT];
const EXPORT_INVOICE: Steps = [[MENU, 'Emitir factura'], ...FE_STEPS, EMIT, EXIT];
const BATCH: Steps = [
  [MENU, 'Cargar un archivo'],
  [/Qué comprobante querés emitir/, 'Facturas'],
  [/Qué factura/, 'Factura C'],
  [/archivo/, fileURLToPath(new URL('../../../../ejemplos/lote-facturas.json', import.meta.url))],
  EMIT,
  EXIT,
];

type Environment = 'produccion' | 'testing';

const rows = (environment: Environment = 'testing') =>
  readPendingRows({ cuit: PROFILE_CUIT, dataDirectory: dataDirectory(), environment });

/** Corre el menú y devuelve lo que había guardado cada vez que ARCA recibió una solicitud. */
async function sendingsOf(steps: Steps, environment: Environment = 'testing') {
  const sendings: Array<readonly PendingRow[]> = [];
  const requests: unknown[] = [];
  const run = await runAssistant(() => runInteractiveMode({ produccion: environment === 'produccion' }), {
    prepare: () => {
      for (const method of [sdk.wsfe.createVoucher, sdk.wsfex.authorize]) {
        const answer = method.getMockImplementation()!;

        method.mockImplementation(async (request: { readonly Cmp?: unknown }) => {
          sendings.push(rows(environment));
          requests.push(structuredClone(request.Cmp ?? request));

          return answer(request) as unknown;
        });
      }
    },
    steps,
  });

  expectFinished(run, steps);
  expect(run.exitCode).toBe(0);

  return { requests, sendings };
}

describe('al mandarla ya está guardada', () => {
  it.each(['testing', 'produccion'] as const)('Factura C (%s)', async (environment) => {
    const { requests, sendings } = await sendingsOf(INVOICE, environment);

    expect(sendings).toMatchObject([
      [
        {
          atajo: 'fc',
          entrada: { concepto: 'servicios', montoTotal: 1000 },
          estado: 'enviando',
          numero: 42,
          servicio: 'wsfe',
          solicitud: requests[0],
        },
      ],
    ]);
    expect(rows(environment)).toMatchObject([{ cae: '76463926585341', estado: 'emitido' }]);
    expect(rows(environment === 'testing' ? 'produccion' : 'testing')).toEqual([]);
  });

  it('Factura E', async () => {
    const { requests, sendings } = await sendingsOf(EXPORT_INVOICE);

    expect(sendings).toMatchObject([
      [
        {
          atajo: 'fe',
          entrada: { receptorNombre: 'ACME LLC' },
          estado: 'enviando',
          id_solicitud: 42,
          numero: 8,
          servicio: 'wsfex',
          solicitud: requests[0],
        },
      ],
    ]);
    expect(rows()).toMatchObject([{ cae: '76463926585399', estado: 'emitido' }]);
  });

  it('un lote de "Cargar un archivo": los dos elegidos, cada uno recién al mandarlo', async () => {
    const { sendings } = await sendingsOf(BATCH);

    expect(sendings.map((saved) => saved.length)).toEqual([1, 2]);
    expect(sendings.map((saved) => saved.at(-1)?.estado)).toEqual(['enviando', 'enviando']);
    expect(rows().map(({ lote_orden: orden }) => orden)).toEqual([1, 2]);
    expect(new Set(rows().map(({ lote_id: id }) => id)).size).toBe(1);
  });
});

describe('ARCA no contestó: se consulta el número antes de seguir', () => {
  /** La solicitud `call` (desde 1) se corta; la consulta de su número contesta lo que se mandó, con `changes`. */
  async function cutRun(
    steps: Steps,
    { call = 1, changes = {} }: { readonly call?: number; readonly changes?: Row } = {},
  ) {
    let sent = 0;
    let looks = 0;
    let row: Row | undefined;
    const run = await runAssistant(() => runInteractiveMode({}), {
      prepare: () => {
        const query = sdk.generic.call.getMockImplementation()!;

        for (const [method, rowOf] of [
          [sdk.wsfe.createVoucher, (request: unknown) => wsfeRow(request as VoucherRequest)],
          [sdk.wsfex.authorize, (request: unknown) => exportRow((request as { Cmp: ExportVoucherPayload }).Cmp)],
        ] as const) {
          const answer = method.getMockImplementation()!;

          method.mockImplementation(async (request: unknown) => {
            sent += 1;

            if (sent === call) {
              row = { ...rowOf(request), ...changes };

              throw new Error('socket hang up');
            }

            return answer(request) as unknown;
          });
        }

        sdk.wsfe.getLastVoucher.mockImplementation(async () => ({ cbteNro: 41 + sent }));
        sdk.generic.call.mockImplementation(async (...args: unknown[]) => {
          if (args[1] === 'FECompConsultar' && row) {
            looks += 1;

            return { FECompConsultarResult: { ResultGet: row } };
          }

          return query(...args) as unknown;
        });
        sdk.wsfex.getCmp.mockImplementation(async () => {
          looks += 1;

          return { FEXGetCMPResult: { FEXErr: { ErrCode: 0 }, FEXResultGet: row } };
        });
      },
      steps,
    });

    expectFinished(run, steps);

    return { looks, sent, text: stripAnsi(run.after.join('') + profile.stderr).replace(/[│┃║╏╎┊▎\s]+/g, ' ') };
  }

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['Factura C', INVOICE, '75123456789012'],
    ['Factura E', EXPORT_INVOICE, '76453017205088'],
  ] as const)('%s: es la nuestra, sale con su CAE y vuelve al menú', async (_name, steps, cae) => {
    const { looks, sent, text } = await cutRun(steps);

    expect(rows()).toMatchObject([{ cae, estado: 'emitido' }]);
    expect(text).toContain(cae);
    expect(text).toMatch(/se cortó la conexión.*consult/i);
    expect(text).not.toMatch(/No se pudo confirmar/i);
    expect([sent, looks]).toEqual([1, 1]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('un lote de "Cargar un archivo": confirma el primero y emite el segundo', async () => {
    const { looks, sent } = await cutRun(BATCH);

    expect(rows().map(({ estado }) => estado)).toEqual(['emitido', 'emitido']);
    expect([sent, looks]).toEqual([2, 1]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si lo ocupa otro comprobante, lo dice y vuelve al menú', async () => {
    const { sent, text } = await cutRun(INVOICE, { changes: { ImpTotal: 5000 } });

    expect(rows()).toMatchObject([{ cae: null, estado: 'sin-enviar' }]);
    expect(text).toMatch(/otro comprobante/i);
    expect(sent).toBe(1);
  });
});
