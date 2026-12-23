import { ArcaExportGateway } from '../../../services/arca/arca-export.gateway';
import { systemClock } from '../../../services/time/system-clock';
import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { arcliConfigSchema } from '../../config/config.schemas';
import { ExportService } from '../export.service';
import type { ExportResponseSummary, ExportVoucherPayload } from '../export.types';

/** Lo mismo que `emitWithBillingAnswer`, para `FEXAuthorize`. El comprobante es el que contestan esos tests: el 12 del punto de venta 3. */
export async function emitWithExportAnswer(answer: unknown): Promise<ExportResponseSummary> {
  const arca = { wsfexService: { authorize: async () => answer } };
  const { response } = await new ExportService({ clock: systemClock }).execute({
    gateway: new ArcaExportGateway(arca as unknown as ConstructorParameters<typeof ArcaExportGateway>[0]),
    resolved: {
      display: { unitNames: {} },
      payload: { Cbte_nro: 12, Cbte_Tipo: 19, Id: 42, Punto_vta: 3 } as ExportVoucherPayload,
      voucherKind: EXPORT_VOUCHER_KIND,
      warnings: [],
    },
    runtime: { config: arcliConfigSchema.parse({}), cuit: 20111111112, environment: 'testing' },
  });

  return response;
}
