import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EXPORT_VOUCHER_KIND } from '../../../modules/catalog/export-kinds';
import type { ArcliConfig } from '../../../modules/config/config.schemas';
import type { ExportExecutionResult, ExportVoucherInput } from '../../../modules/export/export.types';
import { exportExportacionPdf } from '../../../services/pdf/pdf-exporter';
import { emailDeliveryPorts } from '../../voucher-email';
import type { PdfStepDependencies } from '../billing.command.pdf';
import { attachExportPdf } from '../export.command.pdf';

vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../../services/pdf/pdf-exporter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/pdf/pdf-exporter')>()),
  exportExportacionPdf: vi.fn(async () => ({ path: '/tmp/factura-e.pdf' })),
}));

const CONFIG = {
  cert: {},
  cuit: '20123456786',
  emisor: {},
  entornoPorDefecto: 'testing',
  key: {},
  output: { brutoPorDefecto: false, emitirPorDefecto: false, jsonPorDefecto: false },
  pdf: 'siempre',
} satisfies ArcliConfig;

const RESULT = {
  dryRun: false,
  environment: 'testing',
  payload: { Cbte_nro: 42, Punto_vta: 3 },
  response: { cae: '76123456789012', status: 'aprobado' },
  voucherKind: EXPORT_VOUCHER_KIND,
} as unknown as ExportExecutionResult;

const INPUT = {} as ExportVoucherInput;

function createDeps(answers: boolean[] = []): PdfStepDependencies {
  return {
    confirm: async () => answers.shift() ?? false,
    email: emailDeliveryPorts,
    renderer: () => ({ render: vi.fn() }),
    resolveFolder: () => '/tmp',
  };
}

describe('attachExportPdf', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('con flags, sin los datos del emisor, devuelve el error sin preguntar nada', async () => {
    const result = await attachExportPdf(RESULT, { config: CONFIG, input: INPUT, interactive: true }, createDeps());

    expect(result.pdf).toMatchObject({ error: { code: 'PDF_ISSUER_INCOMPLETE' } });
    expect(exportExportacionPdf).not.toHaveBeenCalled();
  });
});
