import { EXPORT_CREDIT_NOTE_KIND, EXPORT_VOUCHER_KIND } from '../catalog/export-kinds';
import { formatExportVoucherDetailAsText, formatExportVoucherListAsText } from '../export/export.history.presenter';
import { formatExportResultAsText } from '../export/export.presenter';
import type { ExportExecutionResult, ExportIssuedVoucher } from '../export/export.types';

/*
 * La factura E en el storybook (escena Exportación), con datos de ejemplo y los presenters de la E: la red antes de
 * unificar sus pantallas con las de A, B y C. Un CUIT de país de prueba y un cliente ficticio.
 */

/** Una factura E de servicios en dólares, como la arma `arcli fe`: un ítem, con CUIT del país del cliente. */
function createExportResult(partial: Partial<ExportExecutionResult> = {}): ExportExecutionResult {
  return {
    display: { countryName: 'ESTADOS UNIDOS', languageName: 'Español', unitNames: { 7: 'unidades' } },
    dryRun: false,
    environment: 'testing',
    payload: {
      Actividades: { Actividad: [{ Id: 620100 }] },
      CanMisMonExt: 'N',
      Cbte_nro: 8,
      Cbte_Tipo: 19,
      Cliente: 'ACME LLC',
      Cuit_pais_cliente: 55000002126,
      Domicilio_cliente: '123 Main St',
      Dst_cmp: 212,
      Fecha_cbte: '20260326',
      Fecha_pago: '20260326',
      Forma_pago: 'Transferencia Internacional',
      Id: 42,
      Id_impositivo: '',
      Idioma_cbte: 1,
      Imp_total: 1500.5,
      Incoterms: '',
      Incoterms_Ds: '',
      Items: {
        Item: [
          {
            Pro_bonificacion: 0,
            Pro_codigo: '001',
            Pro_ds: 'Servicios de consultoría',
            Pro_precio_uni: 1500.5,
            Pro_qty: 1,
            Pro_total_item: 1500.5,
            Pro_umed: 7,
          },
        ],
      },
      Moneda_ctz: 1452.5,
      Moneda_Id: 'DOL',
      Obs: '',
      Obs_comerciales: '',
      Permiso_existente: '',
      Punto_vta: 4,
      Tipo_expo: 2,
    },
    response: {
      cae: '76463926585300',
      caeVencimiento: '20260405',
      errors: [],
      events: [],
      observacion: null,
      observaciones: [],
      raw: { FEXAuthorizeResult: { FEXResultAuth: { Cae: '76463926585300', Resultado: 'A' } } },
      resultado: 'A',
      status: 'aprobado',
      suggestions: [],
    },
    voucherKind: EXPORT_VOUCHER_KIND,
    ...partial,
  };
}

/** Una factura E en ARCA, como la devuelve `FEXGetCMP` para `ultimos` y `consultar`. */
function createSampleExportVoucher(partial: Partial<ExportIssuedVoucher> = {}): ExportIssuedVoucher {
  return {
    activities: [620100],
    arcaType: 19,
    cae: '76463926585300',
    caeExpiration: '20260405',
    clientAddress: '123 Main St',
    clientCountryCuit: 55000002126,
    clientName: 'ACME LLC',
    currencyCode: 'DOL',
    date: '20260326',
    destinationCountry: 212,
    exchangeRate: 1452.5,
    exportType: 2,
    items: [
      { description: 'Servicios de consultoría', discount: 0, quantity: 1, total: 1500.5, unit: 7, unitPrice: 1500.5 },
    ],
    language: 1,
    number: 8,
    paymentTerms: 'Transferencia Internacional',
    permits: [],
    pointOfSale: 4,
    result: 'A',
    total: 1500.5,
    ...partial,
  };
}

/**
 * La factura E y sus notas, como A, B y C en Comprobantes y Consultas: vista previa, aprobada, rechazada, lista, lista
 * vacía y detalle (de una factura y de una nota con su asociado, con `savedLegend` debajo).
 */
export function buildExportSamples(savedLegend: readonly string[]): string[] {
  const preview = formatExportResultAsText(
    createExportResult({
      dryRun: true,
      // Con las observaciones del comprobante, para ver su fila en la vista previa.
      payload: { ...createExportResult().payload, Obs: 'Entrega en dos etapas' },
      response: {
        ...createExportResult().response,
        cae: null,
        caeVencimiento: null,
        raw: null,
        resultado: null,
        status: 'previsualizacion',
      },
    }),
  );

  const approved = formatExportResultAsText(createExportResult());

  const rejected = formatExportResultAsText(
    createExportResult({
      response: {
        ...createExportResult().response,
        cae: null,
        caeVencimiento: null,
        errors: [{ code: 1601, message: 'La fecha del comprobante no es válida.' }],
        raw: {
          FEXAuthorizeResult: {
            FEXErr: { ErrCode: 1601, ErrMsg: 'La fecha del comprobante no es válida.' },
            FEXResultAuth: { Resultado: 'R' },
          },
        },
        resultado: 'R',
        status: 'rechazado',
        suggestions: [
          'Revisá la fecha del comprobante: tiene que ser de hoy o de los días anteriores que acepta ARCA.',
        ],
      },
    }),
  );

  const report = { environment: 'testing', pointOfSale: 4, voucherKind: EXPORT_VOUCHER_KIND } as const;

  return [
    preview,
    approved,
    rejected,
    formatExportVoucherListAsText({
      ...report,
      vouchers: [
        createSampleExportVoucher(),
        createSampleExportVoucher({ currencyCode: 'PES', exchangeRate: 1, number: 7, total: 2_178_000 }),
        { cae: '76463926585301', number: 6, unreadable: true },
        createSampleExportVoucher({
          clientName: 'Globex Corporation GmbH',
          currencyCode: '060',
          number: 5,
          total: 980,
        }),
      ],
    }),
    formatExportVoucherListAsText({ ...report, vouchers: [] }),
    // El país con el nombre de la tabla de WSFEX, como la vista previa al emitir.
    formatExportVoucherDetailAsText(
      { ...report, voucher: createSampleExportVoucher({ sameCurrency: true }) },
      { countryName: 'ESTADOS UNIDOS' },
    ),
    // Una nota de crédito E con su asociado, contestada con lo guardado en esta computadora: sin consultar ARCA, el
    // país va con su código.
    formatExportVoucherDetailAsText(
      {
        ...report,
        voucher: createSampleExportVoucher({
          arcaType: 21,
          associatedVoucher: { arcaType: 19, number: 8, pointOfSale: 4 },
          items: [
            { description: 'Ajuste de honorarios', discount: 0, quantity: 1, total: 300, unit: 7, unitPrice: 300 },
          ],
          number: 2,
          total: 300,
        }),
        voucherKind: EXPORT_CREDIT_NOTE_KIND,
      },
      { legend: savedLegend },
    ),
  ];
}
