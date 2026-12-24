import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { billingCommandSchema } from '../../../modules/billing/billing.schemas';
import { BillingService } from '../../../modules/billing/billing.service';
import { EXPORT_VOUCHER_KIND } from '../../../modules/catalog/export-kinds';
import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import { systemClock } from '../../../services/time/system-clock';
import { fakeBillingGateway, fakeExportGateway, NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { removeFolder } from '../../../testing/remove-folder';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { emitExportVoucher } from '../export.flow';
import { chooseOne } from '../prompts';
import { type InteractiveSession, previewAndEmit } from '../session';

/** El aviso del tope del monotributo en la vista previa del asistente, antes de "¿Emitimos?". */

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
