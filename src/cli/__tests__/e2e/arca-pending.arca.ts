import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addDaysToArcaDate, formatDateAsArcaDate, maxArcaDate } from '../../../lib/dates/arca-date';
import type { VoucherRequest } from '../../../modules/billing/voucher-request';
import { readCae } from '../../../modules/emission/emission-response';
import { mapExportResponse } from '../../../modules/export/export.response';
import type { ExportIssuedVoucher, ExportVoucherPayload } from '../../../modules/export/export.types';
import { matchVoucher } from '../../../modules/pending/voucher-match';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { ArcaBillingGateway } from '../../../services/arca/arca-billing.gateway';
import { type ArcaClient, ArcaClientFactory } from '../../../services/arca/arca-client.factory';
import type { ArcaExportGateway } from '../../../services/arca/arca-export.gateway';
import { ArcaVoucherHistoryGateway } from '../../../services/arca/arca-voucher-history.gateway';
import { loadArcaRuntime } from '../../arca-runtime';

import { ARCA_CLI, assertArcaTestingReady } from './arca-guard';

/**
 * Lo que la cola de comprobantes pendientes supone de ARCA, contra ARCA testing: que repetir un número ya autorizado no
 * autoriza otro, que lo recién autorizado se consulta enseguida, que lo que ARCA devuelve se reconoce como lo que se
 * mandó (`matchVoucher`) y que `FEXGetCMP` trae el Id de la solicitud. Imprime lo que contestó ARCA.
 *
 * Emite comprobantes de prueba, sin validez fiscal. La solicitud sale de la vista previa del `arcli` compilado y se
 * manda con los gateways, así la consulta va apenas contesta ARCA. Como los otros `*.arca.ts`, solo testing y solo
 * local: se niega en el CI y si la config o el contexto no dan `testing`, y cada comando va con `--testing`.
 *
 * `ARCLI_ARCA_PV` (WSFE) y `ARCLI_ARCA_PV_E` (la E) eligen los puntos de venta; sin la variable, lo de ese servicio se
 * saltea, para no emitir en el punto de venta de la config sin querer.
 */
const POINT_OF_SALE = process.env.ARCLI_ARCA_PV?.trim();
const EXPORT_POINT_OF_SALE = process.env.ARCLI_ARCA_PV_E?.trim();

/** CUITs de prueba de ARCA testing: un responsable inscripto y uno que recibe FCE (los de `arca-rules.arca.ts`). */
const RECEIVER = ['--cuit', '30546689979', '--ir-ri'];
const FCE_RECEIVER = ['--cuit', '30500010912', '--ir-ri'];
const CBU = '0110599520000012345678';

/** `FECAESolicitar`: el número o la fecha no es el próximo a autorizar (WSFEv1 v4.8). */
const NOT_NEXT_NUMBER = 10016;

type Json = Record<string, unknown>;

interface Answer {
  readonly cae: string | null;
  readonly codes: readonly number[];
}

const today = formatDateAsArcaDate(new Date());
const flagDate = (arcaDate: string) =>
  `${Number(arcaDate.slice(6, 8))}/${arcaDate.slice(4, 6)}/${arcaDate.slice(0, 4)}`;

/** Lo emitido en la corrida: se imprime al final para anotarlo. */
const emitted: string[] = [];

function print(title: string, value: unknown): void {
  console.info(`${title}\n${JSON.stringify(value, null, 2)}`);
}

function arcli(...args: string[]): Json {
  const result = spawnSync(process.execPath, [ARCA_CLI, ...args, '--testing', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0', NO_UPDATE_NOTIFIER: '1' },
    timeout: 90_000,
  });

  if (result.status !== 0) {
    throw new Error(`\`arcli ${args.join(' ')}\` falló: ${result.stderr || result.stdout}`);
  }

  return JSON.parse(result.stdout) as Json;
}

/** La solicitud que ARCLI armaría, sin emitir. */
function preview(...args: string[]): Json {
  return arcli(...args, '--previsualizar').solicitud as Json;
}

/** El contexto de ARCA, solo si es de testing. */
function testingRuntime() {
  assertArcaTestingReady();

  const runtime = loadArcaRuntime({ testing: true });

  if (runtime.environment !== 'testing' || runtime.context.production !== false) {
    throw new Error('Los supuestos de la cola de pendientes se prueban solo en testing.');
  }

  return runtime;
}

afterAll(() => {
  if (emitted.length > 0) {
    console.info(`ARCA testing autorizó ${emitted.length} comprobante(s):\n${emitted.join('\n')}`);
  }
});

describe.skipIf(Boolean(process.env.CI) || !POINT_OF_SALE)('La cola de pendientes en WSFE (ARCLI_ARCA_PV)', () => {
  const pv = POINT_OF_SALE ?? '';
  let client: ArcaClient;
  let billing: ArcaBillingGateway;
  let history: ArcaVoucherHistoryGateway;

  beforeAll(() => {
    client = new ArcaClientFactory().create(testingRuntime());
    billing = new ArcaBillingGateway(client);
    history = new ArcaVoucherHistoryGateway(client);
  });

  async function send(request: VoucherRequest): Promise<Answer> {
    const answer = await billing.createVoucher(request);
    const { response } = answer.raw as { readonly response: unknown };
    // Los códigos vienen en `Errors.Err` o en `Observaciones.Obs`, sueltos o en lista: se leen todos.
    const codes = [...JSON.stringify(response).matchAll(/"Code":"?(\d+)/g)].map(([, code]) => Number(code));

    print(`FECAESolicitar, tipo ${request.CbteTipo}, número ${request.CbteDesde}:`, response);

    return { cae: readCae(answer.cae), codes };
  }

  /** Emite, consulta en el momento y compara. */
  async function emitAndMatch(...args: string[]): Promise<{ cae: string; sent: VoucherRequest }> {
    const request = preview(...args, '--pv', pv) as unknown as VoucherRequest;
    const number = await billing.getNextVoucherNumber(request.PtoVta, request.CbteTipo);
    const sent: VoucherRequest = { ...request, CantReg: 1, CbteDesde: number, CbteHasta: number };
    const { cae, codes } = await send(sent);
    const label = `${args[0]} ${pv}-${number}`;

    if (!cae) {
      throw new Error(`ARCA rechazó ${label}: ${codes.join(', ')}`);
    }

    emitted.push(`${label}, CAE ${cae}`);

    const voucher = (await history.getVoucher(number, sent.PtoVta, sent.CbteTipo)) as IssuedVoucher | undefined;

    // Cruda, para ver los campos que ARCA no devuelve como se mandaron.
    print(
      `FECompConsultar, ${label}:`,
      await client.genericService.call('wsfe', 'FECompConsultar', {
        FeCompConsReq: { CbteNro: number, CbteTipo: sent.CbteTipo, PtoVta: sent.PtoVta },
      }),
    );

    if (!voucher) {
      throw new Error(`Recién autorizado, ARCA dice que ${label} no existe.`);
    }

    const match = matchVoucher({ arca: voucher, sent, service: 'wsfe' });

    print(`Comparación, ${label}:`, match);
    expect(voucher.cae, label).toBe(cae);
    expect(match, label).toMatchObject({ differences: [], outcome: 'propio' });

    return { cae, sent };
  }

  const over = (shortcut: string, { sent }: { readonly sent: VoucherRequest }) => [
    '--ac',
    shortcut,
    '--ar',
    String(sent.CbteDesde),
    '--apv',
    pv,
  ];

  it('repetir una C ya autorizada con su número no autoriza otra', async () => {
    const { cae, sent } = await emitAndMatch('fc', '-m', '1', '--cs', '--cfinal');
    const repeated = await send(sent);

    print('Repetir la C:', { ...repeated, original: cae });

    if (repeated.cae) {
      expect(repeated.cae, 'ARCA autorizó dos veces el mismo número').toBe(cae);
    } else {
      expect(repeated.codes).toContain(NOT_NEXT_NUMBER);
    }

    expect(await history.getLastNumber(sent.PtoVta, sent.CbteTipo)).toBe(sent.CbteDesde);
    expect(await history.getVoucher(sent.CbteDesde, sent.PtoVta, sent.CbteTipo)).toMatchObject({ cae });
  });

  it.each([
    ['C de productos', ['fc', '-m', '1', '--cp', '--cfinal']],
    ['C en dólares', ['fc', '-m', '1', '--cs', '--cfinal', '--mda', 'USD']],
    ['B sin identificar', ['fb', '-m', '1000', '--cs', '--cfinal']],
    ['B con DNI', ['fb', '-m', '1000', '--cs', '--dni', '30123456', '--ir-cf']],
    ['recibo A', ['ra', '-m', '1210', '--cs', ...RECEIVER]],
    ['recibo B', ['rb', '-m', '1000', '--cs', '--cfinal']],
    ['recibo C', ['rc', '-m', '100', '--cs', '--cfinal']],
    // No una NC C ni una ND C: `arca-limits.arca.ts` las emite con fecha pasada y una de hoy las traba (10016).
    [
      'NC B por período',
      [
        'ncb',
        '-m',
        '1000',
        '--cs',
        '--cfinal',
        '--periodo-desde',
        flagDate(addDaysToArcaDate(today, -30)),
        '--periodo-hasta',
        flagDate(today),
      ],
    ],
  ])('lo recién emitido se consulta enseguida y es propio: %s', async (_label, args) => {
    await emitAndMatch(...args);
  });

  it('lo recién emitido se consulta enseguida y es propio: A, su NC y su ND', async () => {
    const invoice = await emitAndMatch('fa', '-m', '1210', '--cs', ...RECEIVER);

    await emitAndMatch('nca', '-m', '121', '--cs', ...RECEIVER, ...over('fa', invoice));
    await emitAndMatch('nda', '-m', '121', '--cs', ...RECEIVER, ...over('fa', invoice));
  });

  it('lo recién emitido se consulta enseguida y es propio: FCE A y su NC', async () => {
    const invoice = await emitAndMatch('fcea', '-m', '5000000', '--cp', ...FCE_RECEIVER, '--cbu', CBU);

    await emitAndMatch('ncea', '-m', '100', '--cp', ...FCE_RECEIVER, ...over('fcea', invoice));
  });
});

describe.skipIf(Boolean(process.env.CI) || !EXPORT_POINT_OF_SALE)(
  'La cola de pendientes en la E (ARCLI_ARCA_PV_E)',
  () => {
    const pv = EXPORT_POINT_OF_SALE ?? '';
    // Con tilde, eñe y `&`: si ARCA devolviera el nombre cambiado, la comparación daría `dudoso`.
    const receiver = [
      '--receptor-nombre',
      'Compañía Ñandú & Sons LLC',
      '--receptor-domicilio',
      '123 Main St, 1° piso',
      '--pais-destino',
      '212',
    ];
    let gateway: ArcaExportGateway;
    let date = today;

    beforeAll(() => {
      gateway = new ArcaClientFactory().createExportGateway(testingRuntime());
      // Después de una E con fecha futura, ARCA rechaza las anteriores de ese tipo (1535).
      date = maxArcaDate(
        today,
        ...['fe', 'nce'].map((shortcut) => {
          const [last] = arcli('ultimos', shortcut, '--pv', pv, '--cantidad', '1').comprobantes as Array<{
            fecha: string;
          }>;

          return last?.fecha ?? today;
        }),
      );
    });

    async function send(request: ExportVoucherPayload): Promise<Answer> {
      const response = mapExportResponse(await gateway.authorize(request));

      print(`FEXAuthorize, tipo ${request.Cbte_Tipo}, número ${request.Cbte_nro}, Id ${request.Id}:`, response.raw);

      return { cae: response.cae, codes: response.errors.map(({ code }) => code ?? 0) };
    }

    const consult = (sent: ExportVoucherPayload): Promise<ExportIssuedVoucher | null> =>
      gateway.getVoucher({ arcaType: sent.Cbte_Tipo, number: sent.Cbte_nro, pointOfSale: sent.Punto_vta });

    async function emitAndMatch(...args: string[]): Promise<{ cae: string; sent: ExportVoucherPayload }> {
      const request = preview(...args, '--pv', pv, '--fecha', flagDate(date)) as unknown as ExportVoucherPayload;
      const sent: ExportVoucherPayload = {
        ...request,
        Cbte_nro: (await gateway.getLastVoucherNumber(request.Cbte_Tipo, request.Punto_vta)) + 1,
        Id: (await gateway.getLastRequestId()) + 1,
      };
      const { cae, codes } = await send(sent);
      const label = `${args[0]} ${pv}-${sent.Cbte_nro}`;

      if (!cae) {
        throw new Error(`ARCA rechazó ${label}: ${codes.join(', ')}`);
      }

      emitted.push(`${label}, CAE ${cae}`);

      const voucher = await consult(sent);

      print(`FEXGetCMP (leído por ARCLI), ${label}:`, voucher);

      if (!voucher) {
        throw new Error(`Recién autorizado, ARCA dice que ${label} no existe.`);
      }

      const match = matchVoucher({ arca: voucher, sent, service: 'wsfex' });

      print(`Comparación, ${label}:`, match);
      expect(voucher.cae, label).toBe(cae);
      expect(voucher.requestId, `${label}: el Id de la solicitud`).toBe(sent.Id);
      expect(match, label).toMatchObject({ differences: [], outcome: 'propio' });

      return { cae, sent };
    }

    it('repetir una E ya autorizada con su número y su Id no autoriza otra; su NC también es propia', async () => {
      const { cae, sent } = await emitAndMatch('fe', '-m', '100', ...receiver, '--actividad', '620100');
      const repeated = await send(sent);

      print('Repetir la E:', { ...repeated, original: cae });

      // ARCA puede rechazarla o devolver el mismo CAE: las dos sirven, porque la cola consulta después.
      expect([null, cae]).toContain(repeated.cae);
      expect(await gateway.getLastVoucherNumber(sent.Cbte_Tipo, sent.Punto_vta)).toBe(sent.Cbte_nro);
      expect(await consult(sent)).toMatchObject({ cae, requestId: sent.Id });

      await emitAndMatch('nce', '-m', '10', '--ar', String(sent.Cbte_nro), '--apv', pv);
    });

    // Caracteres que ARCA podría devolver cambiados: no puede dar `otro`, que llevaría a emitirla de nuevo.
    it('una E con un nombre de fuera de Latin-1 no se toma por la de otro', async () => {
      const request = preview(
        'fe',
        '-m',
        '100',
        ...receiver,
        '--actividad',
        '620100',
        '--pv',
        pv,
        '--fecha',
        flagDate(date),
      );
      const payload = request as unknown as ExportVoucherPayload;
      const sent: ExportVoucherPayload = {
        ...payload,
        Cbte_nro: (await gateway.getLastVoucherNumber(payload.Cbte_Tipo, payload.Punto_vta)) + 1,
        Cliente: 'Łódź O’Neill Жук 株式会社',
        Id: (await gateway.getLastRequestId()) + 1,
      };
      const { cae, codes } = await send(sent);

      if (!cae) {
        // El motivo entero ya lo imprimió `send`.
        print('ARCA no autorizó el nombre de fuera de Latin-1:', { codes, enviado: sent.Cliente });

        return;
      }

      emitted.push(`fe ${pv}-${sent.Cbte_nro}, CAE ${cae}`);

      const voucher = await consult(sent);

      print('Nombre del cliente:', { devuelto: voucher?.clientName, enviado: sent.Cliente });

      if (!voucher) {
        throw new Error(`Recién autorizado, ARCA dice que fe ${pv}-${sent.Cbte_nro} no existe.`);
      }

      const match = matchVoucher({ arca: voucher, sent, service: 'wsfex' });

      print('Comparación:', match);
      expect(voucher.cae).toBe(cae);
      expect(match.outcome).not.toBe('otro');
    });

    it('una E de bienes recién emitida se consulta enseguida y es propia', async () => {
      await emitAndMatch('fe', '-m', '100', ...receiver, '--tipo-expo', '1', '--incoterm', 'FOB');
    });
  },
);
