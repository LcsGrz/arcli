import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { billingCommandSchema } from '../../../modules/billing/billing.schemas';
import { BillingService } from '../../../modules/billing/billing.service';
import { EXPORT_VOUCHER_KIND } from '../../../modules/catalog/export-kinds';
import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import type { ExportVoucherInput } from '../../../modules/export/export.types';
import type { VoucherRecordStore } from '../../../modules/vouchers/voucher-record-store';
import type { SqliteVoucherRecordStoreOptions } from '../../../services/data';
import { systemClock } from '../../../services/time/system-clock';
import { billingAnswer, exportAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway, fakeExportGateway, NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { failingVoucherRecordStore, findSavedByCae } from '../../../testing/voucher-record-stores';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { resetEmittedInThisRun } from '../../emitted-vouchers';
import { guardEmission, REPEATED_SIGNAL_MS, ResentSignalError } from '../../interruption';
import { emitExportVoucher } from '../export.flow';
import { askText, askTextStep, chooseOne, chooseOrTypeStep } from '../prompts';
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

/** Si está, abre esta base en lugar de la de verdad, con las opciones que arma la fábrica. */
const data = vi.hoisted(() => ({
  store: undefined as undefined | ((options: SqliteVoucherRecordStoreOptions) => VoucherRecordStore),
}));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: Parameters<typeof actual.openSqliteVoucherRecordStore>[0]) =>
      data.store?.(options) ?? actual.openSqliteVoucherRecordStore(options),
  };
});
vi.mock('../prompts', () => ({
  askText: vi.fn(),
  askTextStep: vi.fn(),
  chooseOne: vi.fn(),
  chooseOrTypeStep: vi.fn(),
  confirm: vi.fn(),
}));
/** Con `generated`, el PDF sale generado (sin el plugin de verdad). */
const exportPdf = vi.hoisted(() => ({ generated: false }));

// El email después del PDF se prueba en email.assistant.test.ts.
vi.mock('../delivery-offer', () => ({ offerEmittedDelivery: vi.fn() }));
vi.mock('../../commands/billing.command.pdf', async (original) => {
  const actual = await original<typeof import('../../commands/billing.command.pdf')>();

  return {
    ...actual,
    attachPdfs: async (...args: Parameters<typeof actual.attachPdfs>) => {
      const [options] = args;

      return exportPdf.generated
        ? options.results.map((result) => ({ ...result, pdf: { path: '/x.pdf' } }))
        : actual.attachPdfs(...args);
    },
  };
});

vi.mock('../../commands/export.command.pdf', async (original) => {
  const actual = await original<typeof import('../../commands/export.command.pdf')>();

  return {
    ...actual,
    attachExportPdf: async (...args: Parameters<typeof actual.attachExportPdf>) => {
      const [result] = args;

      if (!exportPdf.generated) {
        return actual.attachExportPdf(...args);
      }

      return { ...result, pdf: { path: '/x.pdf' } };
    },
  };
});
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

afterEach(async () => {
  // Otra emisión suelta lo que la anterior todavía escucha por el eco.
  await guardEmission({ json: true, onCut: () => undefined }, async () => ({ results: [] }));
  data.store = undefined;
  exportPdf.generated = false;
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
    salesPoints: NO_SALES_POINTS,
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

  return findSavedByCae(
    openSqliteVoucherRecordStore({
      clock: systemClock,
      cuit: CUIT,
      dataDirectory: directory,
      environment: 'testing',
      version: '0.0.0-test',
    }),
    cae,
  );
}

const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

describe('el asistente guarda lo que emite (LIBRO-1 PR 2)', () => {
  it('A, B y C (previewAndEmit): queda en la base, con el nombre del receptor', async () => {
    await expect(previewAndEmit(createSession(), INVOICE)).resolves.toBe(true);

    expect(await stored(CAE)).toMatchObject({
      fuente: 'emitido',
      numero: 42,
      receptorNombre: 'Ana Ficticia',
      servicio: 'wsfe',
      tipo: 11,
    });
  });

  it('la E (emitExportVoucher): queda en la base por wsfex', async () => {
    await expect(emitExportVoucher(createSession(), exportGateway(), EXPORT_INVOICE)).resolves.toBe(true);

    expect(await stored(CAE)).toMatchObject({ fuente: 'emitido', receptorNombre: 'ACME LLC', servicio: 'wsfex' });
  });

  // La condición de venta se pregunta después del CAE: lo elegido ahí gana sobre lo guardado al emitir. El emisor se
  // pide antes, y con ese se guarda.
  it('A, B y C con PDF: la condición de venta elegida y el emisor completado en el PDF quedan guardados', async () => {
    exportPdf.generated = true;
    vi.mocked(chooseOne).mockResolvedValue('emitir-con-pdf');
    vi.mocked(chooseOrTypeStep).mockResolvedValue('transferencia');
    vi.mocked(askText)
      .mockResolvedValueOnce('Horas de diciembre')
      .mockResolvedValueOnce('Ana Ficticia')
      .mockResolvedValueOnce('');
    // Los del emisor se piden antes de emitir.
    vi.mocked(askTextStep)
      .mockResolvedValueOnce('Empresa de Prueba SA')
      .mockResolvedValueOnce('Calle 123, Ciudad')
      .mockResolvedValueOnce('1/03/2020');

    await expect(previewAndEmit(createSession(), { ...INVOICE, saleCondition: 'cheque' })).resolves.toBe(true);

    const saved = await stored(CAE);

    expect(saved).toMatchObject({
      condicionVenta: 'transferencia',
      descripcion: 'Horas de diciembre',
      extras: {
        'arcli.emisor': {
          domicilio: 'Calle 123, Ciudad',
          inicioActividades: '2020-03-01',
          razonSocial: 'Empresa de Prueba SA',
        },
      },
      receptorNombre: 'Ana Ficticia',
    });
    expect(saved).not.toHaveProperty('receptorDomicilio');
  });

  // El emisor se pide antes de emitir: lo completado queda guardado con el comprobante.
  it('la E con el emisor completado en el PDF: queda guardado el que usó el PDF', async () => {
    exportPdf.generated = true;
    vi.mocked(chooseOne).mockResolvedValue('emitir-con-pdf');
    vi.mocked(askTextStep)
      .mockResolvedValueOnce('Empresa de Prueba SA')
      .mockResolvedValueOnce('Calle 123, Ciudad')
      .mockResolvedValueOnce('1/03/2020');

    await expect(emitExportVoucher(createSession(), exportGateway(), EXPORT_INVOICE)).resolves.toBe(true);

    expect((await stored(CAE))?.extras).toMatchObject({
      'arcli.emisor': {
        domicilio: 'Calle 123, Ciudad',
        inicioActividades: '2020-03-01',
        razonSocial: 'Empresa de Prueba SA',
      },
    });
  });

  it('si la base falla, sigue autorizado, se ve el CAE y se avisa que no lo repita', async () => {
    const store = failingVoucherRecordStore('read-only');

    data.store = () => store;

    await expect(previewAndEmit(createSession(), INVOICE)).resolves.toBe(true);

    expect(store.saved).toHaveLength(1);
    expect(plain(output)).toContain(CAE);
    expect(plain(output)).toMatch(/No lo vuelvas a emitir/);
    expect(plain(output)).toMatch(/arcli consultar fc 42 --pv 3/);
  });

  it('la E con la base fallando: sigue autorizada y se avisa', async () => {
    const store = failingVoucherRecordStore('locked');

    data.store = () => store;

    await expect(emitExportVoucher(createSession(), exportGateway(), EXPORT_INVOICE)).resolves.toBe(true);

    expect(store.saved).toHaveLength(1);
    expect(plain(output)).toMatch(/No lo vuelvas a emitir/);
  });
});

describe('Ctrl+C mientras el asistente guarda (LIBRO-1 PR 2, decisión 3)', () => {
  /**
   * La base de verdad (SQLite en la carpeta del test), con `signals` Ctrl+C separados al empezar el guardado: con dos,
   * el guardado se deja de esperar antes de que termine.
   */
  function realStoreInterruptedWith(signals: number) {
    return async () => {
      const { openSqliteVoucherRecordStore } =
        await vi.importActual<typeof import('../../../services/data')>('../../../services/data');
      let pending: Promise<unknown> = Promise.resolve();

      data.store = (options) => {
        const real = openSqliteVoucherRecordStore(options);

        return {
          ...real,
          save: async (record) => {
            const now = Math.floor(performance.now());
            const clock = vi.spyOn(performance, 'now');

            for (let sent = 0; sent < signals; sent += 1) {
              clock.mockReturnValue(now + sent * REPEATED_SIGNAL_MS);
              process.emit('SIGINT', 'SIGINT');
              await new Promise((resolve) => setTimeout(resolve, 5));
            }

            clock.mockRestore();

            const saving = real.save(record);

            pending = saving.catch(() => undefined);

            return saving;
          },
        };
      };

      // Lo que se siguió guardando solo tiene que terminar antes de borrar la carpeta.
      return () => pending;
    };
  }

  it('una señal: avisa que ARCA ya confirmó, guarda y sigue', async () => {
    await realStoreInterruptedWith(1)();

    await expect(previewAndEmit(createSession(), INVOICE)).resolves.toBe(true);

    expect(plain(output)).toMatch(/ARCA ya confirmó la emisión: estamos guardándola en esta computadora/);
    expect(plain(output)).not.toMatch(/Esperamos a que ARCA conteste/);
    expect(await stored(CAE)).toMatchObject({ cae: CAE, numero: 42 });
  });

  it('dos señales: se ve el CAE y el aviso de no guardado, y corta como ARQ-11', async () => {
    vi.spyOn(process, 'kill').mockImplementation(() => true);

    const settled = await realStoreInterruptedWith(2)();
    const error = await previewAndEmit(createSession(), INVOICE).catch((thrown: unknown) => thrown);

    await settled();
    expect(error).toBeInstanceOf(ResentSignalError);
    expect(plain(output)).toContain(CAE);
    expect(plain(output)).toMatch(/No lo vuelvas a emitir/);
    expect(plain(output)).toMatch(/se cortó mientras se guardaba/);
    expect(process.kill).toHaveBeenCalledWith(process.pid, 'SIGINT');
  });
});
