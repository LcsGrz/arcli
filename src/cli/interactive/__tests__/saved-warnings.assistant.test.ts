import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { arcaDateToIsoDate, formatDateAsArcaDate } from '../../../lib/dates/arca-date';
import { billingCommandSchema } from '../../../modules/billing/billing.schemas';
import { BillingService } from '../../../modules/billing/billing.service';
import { EXPORT_VOUCHER_KIND } from '../../../modules/catalog/export-kinds';
import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import { detailedRecord } from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import { systemClock } from '../../../services/time/system-clock';
import { fakeBillingGateway, fakeExportGateway, NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { removeFolder } from '../../../testing/remove-folder';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { openLocalVoucherRecords } from '../../local-records';
import { emitExportVoucher } from '../export.flow';
import { chooseOne } from '../prompts';
import { type InteractiveSession, previewAndEmit } from '../session';

/** Los avisos de lo guardado (el tope del monotributo y uno igual) en la vista previa del asistente, antes de "¿Emitimos?". */

vi.mock('../prompts', async (original) => ({
  ...(await original<typeof import('../prompts')>()),
  chooseOne: vi.fn(),
}));

const CUIT = 20111111112;
let directory = '';
let output = '';

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-asistente-tope-'));
  output = '';
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);

  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk) => {
      output += String(chunk);

      return true;
    });
  }

  vi.mocked(chooseOne).mockResolvedValue(false);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await removeFolder(directory);
});

const createSession = (): InteractiveSession => ({
  arca: {} as never,
  billingGateway: fakeBillingGateway({}),
  historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
  runtime: {
    certificateNotices: [],
    config: arcliConfigSchema.parse({
      consultarPadron: false,
      cuit: String(CUIT),
      monotributo: { tope: 500 },
      pdf: 'nunca',
      puntoVentaPorDefecto: 3,
      verificarFce: false,
    }),
    context: { cuit: CUIT },
    cuit: CUIT,
    environment: 'produccion',
    outputJson: false,
    outputRaw: false,
    pointOfSale: 3,
  } as unknown as CliArcaRuntime,
  salesPoints: NO_SALES_POINTS,
  service: new BillingService({ clock: systemClock }),
});

const shown = () => stripAnsi(output).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

/** La vista previa se vio antes de la única pregunta, "¿Emitimos?". */
let shownBeforeAsking = '';

it('ya hay uno igual', async () => {
  const session = createSession();
  const fecha = arcaDateToIsoDate(formatDateAsArcaDate(systemClock.now()));

  await openLocalVoucherRecords(session.runtime).save(
    detailedRecord({
      concepto: 1,
      fecha,
      numero: 152,
      puntoVenta: 3,
      receptorNombre: 'ACME',
      receptorNumeroDocumento: '30711111111',
      servicioDesde: undefined,
      servicioHasta: undefined,
      tipo: 11,
      totalCentavos: 100_000,
    }),
  );
  vi.mocked(chooseOne).mockImplementation(async () => {
    shownBeforeAsking ||= shown();

    return false as never;
  });
  await previewAndEmit(
    session,
    billingCommandSchema.parse({
      concept: 'productos',
      documentNumber: 30711111111,
      documentType: 'cuit',
      ivaCondition: 'responsable-inscripto',
      shortcut: 'fc',
      totalAmount: 1000,
    }),
  );

  expect(shownBeforeAsking).toContain('Ya le hiciste una factura C a ACME por $ 1.000');
  expect(shownBeforeAsking).toContain('(00003-00000152)');
});

it('A, B y C', async () => {
  await previewAndEmit(
    createSession(),
    billingCommandSchema.parse({
      concept: 'servicios',
      documentType: 'consumidor-final',
      ivaCondition: 'consumidor-final',
      shortcut: 'fc',
      totalAmount: 1000,
    }),
  );

  expect(shown()).toContain('Pasa el tope de');
});

it('la E', async () => {
  await emitExportVoucher(createSession(), fakeExportGateway({}), {
    amount: 1500,
    clientAddress: '123 Main St',
    clientName: 'ACME LLC',
    currencyCode: 'PES',
    destinationCountry: '212',
    emit: true,
    voucherKind: EXPORT_VOUCHER_KIND,
  });

  expect(shown()).toContain('Pasa el tope de');
});
