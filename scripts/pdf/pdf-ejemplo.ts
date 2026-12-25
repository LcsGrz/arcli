// Una Factura C de $ 15.000 a consumidor final, con datos ficticios y sin consultar ARCA, generada con `@arcli/pdf`.
// La usa scripts/demo/pdf-sample.mts (la imagen del README).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getVoucherKindByShortcut } from '../../src/modules/catalog/voucher-kind-map';
import { mapBillingResultToPdfData } from '../../src/modules/pdf/pdf-data.mapper';
import { writeVoucherPdf } from '../../src/services/pdf/pdf-exporter';
import { pdfRenderer } from '../../src/services/pdf/pdf-renderer';

/** Devuelve la ruta del PDF, en una carpeta temporal nueva. */
export async function generateSamplePdf(): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), 'arcli-pdf-sample-'));
  const voucherKind = getVoucherKindByShortcut('fc');

  if (!voucherKind) {
    throw new Error('fc');
  }

  const { path } = await writeVoucherPdf(
    {
      config: {
        cuit: '20111111112',
        emisor: { domicilio: 'Av. Siempreviva 742, CABA', inicioActividades: '20200301', razonSocial: 'Ana Gómez' },
      },
      extras: {
        descripcion: 'Desarrollo de software - octubre',
        receptorDomicilio: 'Calle Falsa 123, CABA',
        receptorNombre: 'Juan Pérez',
      },
      folder,
      renderer: pdfRenderer,
      result: {
        dryRun: false,
        environment: 'produccion',
        payload: {
          CantReg: 1,
          CbteFch: '20261108',
          CbteTipo: 11,
          Concepto: 2,
          CondicionIVAReceptorId: 5,
          DocNro: 0,
          DocTipo: 99,
          FchServDesde: '20261001',
          FchServHasta: '20261031',
          FchVtoPago: '20261118',
          ImpIVA: 0,
          ImpNeto: 15000,
          ImpOpEx: 0,
          ImpTotConc: 0,
          ImpTotal: 15000,
          ImpTrib: 0,
          MonCotiz: 1,
          MonId: 'PES',
          PtoVta: 3,
        },
        response: {
          arcaNumber: 118,
          cae: '86451064378488',
          caeVencimiento: '20261118',
          errors: [],
          events: [],
          observaciones: [],
          observacion: null,
          raw: {
            cae: '86451064378488',
            caeFchVto: '20261118',
            response: { FeDetResp: { FECAEDetResponse: [{ CbteDesde: 118 }] } },
          },
          resultado: 'A',
          suggestions: [],
          status: 'aprobado',
        },
        voucherKind,
      },
    },
    mapBillingResultToPdfData,
  );

  return path;
}
