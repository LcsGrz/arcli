import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { billingCommandSchema } from '../../../modules/billing/billing.schemas';
import { BillingService } from '../../../modules/billing/billing.service';
import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import { EXPORT_VOUCHER_KIND } from '../../../modules/export/export.kinds';
import type { ExportVoucherInput } from '../../../modules/export/export.types';
import type { VoucherRecordStore } from '../../../modules/vouchers/voucher-record-store';
import { systemClock } from '../../../services/time/system-clock';
import { billingAnswer, exportAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway, fakeExportGateway } from '../../../testing/arca-gateways';
import { failingVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { resetEmittedInThisRun } from '../../emitted-vouchers';
import { emitExportVoucher } from '../export.flow';
import { chooseOne } from '../prompts';
import { type InteractiveSession, previewAndEmit } from '../session';

/**
 * LIBRO-1 PR 2 en el asistente (diseño 1 y 2.1.2): emite con los mismos casos de uso que los comandos, así que también
 * guarda en la base local y avisa igual si no puede. Son los otros dos lugares que emiten: `previewAndEmit` (A, B, C,
 * notas y Repetir) y `emitExportVoucher` (la E, sus notas y Repetir E). Junto con local-records.command.test.ts, falla
 * si alguno de los cuatro no pasa la base (diseño 2.1.2, test de paridad).
 *
 * Se supone que la sesión no trae la base ya abierta: cada lugar la abre con la fábrica del CLI a partir del runtime.
 * Si la implementación la pone en `InteractiveSession`, este archivo tiene que armar la sesión con ella.
 */

/** Si está, abre esta base en lugar de la de verdad. */
const data = vi.hoisted(() => ({ store: undefined as undefined | (() => VoucherRecordStore) }));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: Parameters<typeof actual.openSqliteVoucherRecordStore>[0]) =>
      data.store?.() ?? actual.openSqliteVoucherRecordStore(options),
  };
});
vi.mock('../prompts', () => ({ askTextStep: vi.fn(), chooseOne: vi.fn(), confirm: vi.fn() }));
// El comando equivalente sale con las comillas de la shell del SO: POSIX fijo para que el CI en Windows espere lo mismo.
vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

const CUIT = '20111111112';
const CAE = '75123456789012';

let directory = '';
let output = '';

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-asistente-datos-'));
  output = '';
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);

  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk) => {
      output += String(chunk);

      return true;
    });
  }

  vi.mocked(chooseOne).mockResolvedValue('emitir');
});

afterEach(() => {
  data.store = undefined;
  resetEmittedInThisRun();
  vi.restoreAllMocks();
  vi.mocked(chooseOne).mockReset();
  vi.unstubAllEnvs();
  rmSync(directory, { force: true, recursive: true });
});

function createSession(): InteractiveSession {
  return {
    arca: {} as never,
    billingGateway: fakeBillingGateway({
      createVoucher: vi.fn(async () =>
        billingAnswer({
          cae: CAE,
          caeFchVto: '20261130',
          response: { FeDetResp: { FECAEDetResponse: [{ CbteDesde: 42, CbteHasta: 42, Resultado: 'A' }] } },
        }),
      ),
      getNextVoucherNumber: vi.fn(async () => 42),
    }),
    historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    runtime: {
      certificateNotices: [],
      config: arcliConfigSchema.parse({ cuit: CUIT, pdf: 'nunca', puntoVentaPorDefecto: 3 }),
      context: { cuit: Number(CUIT) },
      cuit: Number(CUIT),
      environment: 'testing',
      outputJson: false,
      outputRaw: false,
      pointOfSale: 3,
    } as unknown as CliArcaRuntime,
    service: new BillingService({ clock: systemClock }),
  };
}

const INVOICE = billingCommandSchema.parse({
  concept: 'servicios',
  documentType: 'consumidor-final',
  ivaCondition: 'consumidor-final',
  receiverName: 'Ana Ficticia',
  shortcut: 'fc',
  totalAmount: 1000,
});

const EXPORT_INVOICE: ExportVoucherInput = {
  amount: 1500,
  clientAddress: '123 Main St',
  clientName: 'ACME LLC',
  currencyCode: 'PES',
  destinationCountry: '212',
  emit: true,
  voucherKind: EXPORT_VOUCHER_KIND,
};

const exportGateway = () =>
  fakeExportGateway({
    authorize: vi.fn(async (payload) =>
      exportAnswer({
        FEXAuthorizeResult: {
          FEXErr: { ErrCode: 0, ErrMsg: '' },
          FEXEvents: { EventCode: 0, EventMsg: '' },
          FEXResultAuth: {
            Cae: CAE,
            Cbte_nro: payload.Cbte_nro,
            Cbte_tipo: payload.Cbte_Tipo,
            Cuit: Number(CUIT),
            Fch_cbte: payload.Fecha_cbte,
            Fch_venc_Cae: '20261130',
            Id: payload.Id,
            Motivos_Obs: '',
            Punto_vta: payload.Punto_vta,
            Reproceso: 'N',
            Resultado: 'A',
          },
        },
      }),
    ),
  });

/** Lo guardado con ese CAE, leído con el adaptador de verdad. Sin base, `undefined`. */
async function stored(cae: string) {
  const { openSqliteVoucherRecordStore } =
    await vi.importActual<typeof import('../../../services/data')>('../../../services/data');

  return openSqliteVoucherRecordStore({
    clock: systemClock,
    cuit: CUIT,
    dataDirectory: directory,
    environment: 'testing',
    version: '0.0.0-test',
  }).findByCae(cae);
}

const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

describe('el asistente guarda lo que emite (LIBRO-1 PR 2)', () => {
  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails('A, B y C (previewAndEmit): queda en la base, con el nombre del receptor', async () => {
    await expect(previewAndEmit(createSession(), INVOICE)).resolves.toBe(true);

    expect(await stored(CAE)).toMatchObject({
      fuente: 'emitido',
      numero: 42,
      receptorNombre: 'Ana Ficticia',
      servicio: 'wsfe',
      tipo: 11,
    });
  });

  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails('la E (emitExportVoucher): queda en la base por wsfex', async () => {
    await expect(emitExportVoucher(createSession(), exportGateway(), EXPORT_INVOICE)).resolves.toBe(true);

    expect(await stored(CAE)).toMatchObject({ fuente: 'emitido', receptorNombre: 'ACME LLC', servicio: 'wsfex' });
  });

  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails('si la base falla, sigue autorizado, se ve el CAE y se avisa que no lo repita', async () => {
    const store = failingVoucherRecordStore('read-only');

    data.store = () => store;

    await expect(previewAndEmit(createSession(), INVOICE)).resolves.toBe(true);

    expect(store.saved).toHaveLength(1);
    expect(plain(output)).toContain(CAE);
    expect(plain(output)).toMatch(/No lo vuelvas a emitir/);
    expect(plain(output)).toMatch(/arcli consultar fc 42 --pv 3/);
  });

  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails('la E con la base fallando: sigue autorizada y se avisa', async () => {
    const store = failingVoucherRecordStore('locked');

    data.store = () => store;

    await expect(emitExportVoucher(createSession(), exportGateway(), EXPORT_INVOICE)).resolves.toBe(true);

    expect(store.saved).toHaveLength(1);
    expect(plain(output)).toMatch(/No lo vuelvas a emitir/);
  });
});
