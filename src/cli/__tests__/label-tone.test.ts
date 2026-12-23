import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatBillingResultAsText } from '../../modules/billing/billing.presenter';
import type { BillingExecutionResult } from '../../modules/billing/billing.types.internal';
import { EXPORT_VOUCHER_KIND } from '../../modules/catalog/export-kinds';
import { VOUCHER_KIND_MAP } from '../../modules/catalog/voucher-kind-map';
import { formatExportVoucherDetailAsText } from '../../modules/export/export.history.presenter';
import { formatExportResultAsText } from '../../modules/export/export.text';
import type { ExportExecutionResult, ExportIssuedVoucher } from '../../modules/export/export.types';
import { formatPadronAsText } from '../../modules/padron/padron.presenter';
import { formatVoucherCheckAsText } from '../../modules/voucher-check/voucher-check.presenter';
import { formatVoucherDetailAsText } from '../../modules/vouchers/voucher-history.presenter';

/**
 * El tono de las etiquetas, con color (docs/design-system.md, "Un tipo, un componente"): en el comprobante, en negrita;
 * en una ficha, atenuadas. `renderKeyValueRows` atenúa por defecto: si un comprobante deja de pasar `panel: 'ticket'`,
 * sus etiquetas quedan grises y este test lo marca.
 */

const BOLD = '\u001B[1m';
const DIM = '\u001B[2m';

/** El estilo que abre la etiqueta en su fila: los códigos ANSI que van pegados antes del texto. */
function labelStyle(output: string, label: string): string {
  const match = new RegExp(`((?:\\u001B\\[[0-9;]*m)+)${label} `).exec(output);

  if (!match?.[1]) {
    throw new Error(`No se encontró la etiqueta "${label}" con color`);
  }

  return match[1];
}

beforeEach(() => {
  vi.stubEnv('NO_COLOR', '');
  vi.stubEnv('FORCE_COLOR', '1');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const BILLING: BillingExecutionResult = {
  dryRun: true,
  environment: 'produccion',
  payload: { CbteTipo: 1, ImpTotal: 15000, PtoVta: 3 } as never,
  response: {
    cae: '12345678901234',
    caeVencimiento: '20260331',
    errors: [],
    events: [],
    observacion: null,
    observaciones: [],
    raw: null,
    resultado: 'A',
    status: 'previsualizacion',
    suggestions: [],
  },
  voucherKind: VOUCHER_KIND_MAP.fa,
};

const EXPORT: ExportExecutionResult = {
  display: { countryName: 'ESTADOS UNIDOS', languageName: 'Español', unitNames: {} },
  dryRun: true,
  environment: 'testing',
  payload: {
    Actividades: { Actividad: [{ Id: 620100 }] },
    CanMisMonExt: 'N',
    Cbte_nro: 2,
    Cbte_Tipo: 19,
    Cliente: 'ACME LLC',
    Cuit_pais_cliente: 55000002126,
    Domicilio_cliente: '123 Main St',
    Dst_cmp: 212,
    Fecha_cbte: '20261030',
    Fecha_pago: '20261030',
    Forma_pago: 'Transferencia Internacional',
    Id: 2,
    Id_impositivo: '',
    Idioma_cbte: 1,
    Imp_total: 1500.5,
    Incoterms: 'FOB',
    Incoterms_Ds: 'FOB',
    Items: { Item: [] },
    Moneda_ctz: 1174.605,
    Moneda_Id: 'DOL',
    Obs: '',
    Obs_comerciales: '',
    Permiso_existente: 'N',
    Punto_vta: 4,
    Tipo_expo: 1,
  },
  response: {
    cae: null,
    caeVencimiento: null,
    errors: [],
    events: [],
    observacion: null,
    observaciones: [],
    raw: null,
    resultado: null,
    status: 'previsualizacion',
    suggestions: [],
  },
  voucherKind: EXPORT_VOUCHER_KIND,
};

const EXPORT_VOUCHER: ExportIssuedVoucher = {
  activities: [620100],
  arcaType: 19,
  cae: '76453017205075',
  caeExpiration: '20261119',
  clientAddress: '123 Main St, Miami, FL',
  clientCountryCuit: 55000002126,
  clientName: 'ACME LLC',
  clientTaxId: '12-3456789',
  currencyCode: 'DOL',
  date: '20261109',
  destinationCountry: 212,
  exchangeRate: 1174.605,
  exportType: 2,
  number: 1,
  pointOfSale: 4,
  result: 'A',
  total: 500,
};

describe('etiquetas del comprobante, en negrita', () => {
  it('la vista previa de A, B y C', () => {
    expect(labelStyle(formatBillingResultAsText(BILLING), 'Punto de venta')).toContain(BOLD);
  });

  it('el resultado de la emisión', () => {
    const emitted: BillingExecutionResult = {
      ...BILLING,
      dryRun: false,
      response: { ...BILLING.response, status: 'aprobado' },
      voucherNumber: 125,
    };

    expect(labelStyle(formatBillingResultAsText(emitted), 'Vencimiento CAE')).toContain(BOLD);
  });

  it('el detalle de `consultar`', () => {
    const output = formatVoucherDetailAsText({
      environment: 'testing',
      pointOfSale: 3,
      voucher: {
        cae: '86400940834444',
        caeExpiration: '20261011',
        concept: 2,
        currency: 'PES',
        date: '20261001',
        documentNumber: 0,
        documentTypeCode: 99,
        exchangeRate: 1,
        exemptAmount: 0,
        ivaAmount: 0,
        netAmount: 1000,
        number: 12,
        result: 'A',
        taxesAmount: 0,
        total: 1000,
        untaxedAmount: 0,
      },
      voucherKind: VOUCHER_KIND_MAP.fb,
    });

    expect(labelStyle(output, 'Fecha del comprobante')).toContain(BOLD);
  });

  it('la vista previa de la E, con el importe total al pie', () => {
    const output = formatExportResultAsText(EXPORT);

    expect(labelStyle(output, 'Fecha del comprobante')).toContain(BOLD);
    expect(labelStyle(output, 'Importe total')).toContain(BOLD);
  });

  it('el detalle de la E en `consultar`', () => {
    const output = formatExportVoucherDetailAsText({
      environment: 'testing',
      pointOfSale: 4,
      voucher: EXPORT_VOUCHER,
      voucherKind: EXPORT_VOUCHER_KIND,
    });

    expect(labelStyle(output, 'Número')).toContain(BOLD);
  });
});

describe('etiquetas de una ficha, atenuadas', () => {
  it('el padrón', () => {
    const output = formatPadronAsText({
      environment: 'testing',
      taxpayer: {
        activities: [],
        address: 'LARREA 1, CP 1030',
        cuit: 20201797064,
        ivaCondition: 'responsable-inscripto',
        keyStatus: 'ACTIVO',
        monotributoCategory: null,
        monotributoCategoryLetter: null,
        monotributoCategorySince: null,
        name: 'VICTORIA CAROLINA DARIO',
        notices: [],
        personType: 'fisica',
        taxes: [],
      },
    });
    const style = labelStyle(output, 'Domicilio fiscal');

    expect(style).toContain(DIM);
    expect(style).not.toContain(BOLD);
  });

  it('`constatar`', () => {
    const output = formatVoucherCheckAsText({
      answer: { errors: [], events: [], observations: [], processedAt: '20261117120000', result: 'A' },
      environment: 'testing',
      request: {
        authorizationCode: '76463926585341',
        currency: null,
        date: '20261110',
        issuerCuit: '30709965812',
        mode: 'CAE',
        number: 1234,
        pointOfSale: 3,
        receiver: { documentNumber: '20111111112', documentType: 80 },
        shortcut: 'fa',
        total: 12100,
        voucherType: 1,
      },
    });
    const style = labelStyle(output, 'Emisor');

    expect(style).toContain(DIM);
    expect(style).not.toContain(BOLD);
  });
});
