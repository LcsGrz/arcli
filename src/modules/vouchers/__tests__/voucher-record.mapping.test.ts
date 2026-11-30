import { describe, expect, it } from 'vitest';

import type { BillingExecutionResult } from '../../billing/billing.types.internal';
import { getVoucherKindByShortcut } from '../../billing/voucher-kind-map';
import type { UnnumberedVoucherRequest } from '../../billing/voucher-request';
import { EXPORT_VOUCHER_KIND } from '../../export/export.kinds';
import type { ExportExecutionResult, ExportIssuedVoucher, ExportVoucherPayload } from '../../export/export.types';

import {
  detailedExportRecord,
  detailedRecord,
  type IssuedVoucherWithEmission,
  loadVoucherRecordMapping,
} from './voucher-record.fixtures';

/*
 * LIBRO-1 PR 1 (diseño 2.2): los mapeos puros entre lo que emite o trae ARCA y lo que se guarda. Lo emitido entra con
 * `fuente = 'emitido'` y el detalle completo; lo traído de ARCA, con `fuente = 'arca'`. Dinero en centavos exactos y
 * cotización en texto con 6 decimales. "No guardar" es `undefined`: sin CAE, vista previa o CAEA.
 */

const CAE = '76123456789012';

/** Una Factura A ficticia emitida con CAE (CUIT de prueba). */
function billingResult(
  payload: Partial<UnnumberedVoucherRequest> = {},
  overrides: Partial<BillingExecutionResult> = {},
): BillingExecutionResult {
  const voucherKind = getVoucherKindByShortcut('fa');

  if (!voucherKind) {
    throw new Error('Falta el atajo fa.');
  }

  return {
    dryRun: false,
    environment: 'testing',
    payload: {
      CantReg: 1,
      CbteFch: '20261126',
      CbteTipo: voucherKind.arcaType,
      Concepto: 2,
      CondicionIVAReceptorId: 1,
      DocNro: 20111111112,
      DocTipo: 80,
      FchServDesde: '20261101',
      FchServHasta: '20261130',
      FchVtoPago: '20261210',
      ImpIVA: 2100,
      ImpNeto: 10_000,
      ImpOpEx: 0,
      ImpTotConc: 0,
      ImpTotal: 12_100,
      ImpTrib: 0,
      Iva: [{ BaseImp: 10_000, Id: 5, Importe: 2100 }],
      MonCotiz: 1,
      MonId: 'PES',
      PtoVta: 2,
      ...payload,
    },
    receiver: { ivaConditionFromPadron: false, name: 'Cliente de Prueba SA' },
    response: {
      arcaNumber: 15,
      cae: CAE,
      caeVencimiento: '20261206',
      errors: [],
      events: [],
      observacion: null,
      observaciones: [],
      raw: { CbteDesde: 15, CodAutorizacion: CAE },
      resultado: 'A',
      status: 'aprobado',
      suggestions: [],
    },
    voucherKind,
    voucherNumber: 15,
    ...overrides,
  };
}

/** Una Factura E ficticia de servicios emitida con CAE. */
function exportResult(
  payload: Partial<ExportVoucherPayload> = {},
  overrides: Partial<ExportExecutionResult> = {},
): ExportExecutionResult {
  return {
    display: { unitNames: {} },
    dryRun: false,
    environment: 'testing',
    payload: {
      Actividades: { Actividad: [{ Id: 620100 }] },
      CanMisMonExt: 'S',
      Cbte_nro: 12,
      Cbte_Tipo: 19,
      Cliente: 'ACME LLC',
      Cuit_pais_cliente: 50000000016,
      Domicilio_cliente: '123 Main St',
      Dst_cmp: 212,
      Fecha_cbte: '20261030',
      Forma_pago: 'Transferencia',
      Id: 5,
      Id_impositivo: '12-3456789',
      Idioma_cbte: 1,
      Imp_total: 1500,
      Incoterms: '',
      Incoterms_Ds: '',
      Items: {
        Item: [
          {
            Pro_bonificacion: 0,
            Pro_codigo: 'S-1',
            Pro_ds: 'Servicios',
            Pro_precio_uni: 600,
            Pro_qty: 2.5,
            Pro_total_item: 1500,
            Pro_umed: 7,
          },
        ],
      },
      Moneda_ctz: 1174.5,
      Moneda_Id: 'DOL',
      Obs: '',
      Obs_comerciales: '',
      Permiso_existente: '',
      Punto_vta: 4,
      Tipo_expo: 2,
      ...payload,
    },
    response: {
      cae: '76111111111111',
      caeVencimiento: '20261109',
      errors: [],
      events: [],
      observacion: null,
      observaciones: [],
      raw: null,
      resultado: 'A',
      status: 'aprobado',
      suggestions: [],
    },
    voucherKind: EXPORT_VOUCHER_KIND,
    ...overrides,
  };
}

/** Una Factura A como la devuelve FECompConsultar ya mapeada por services/arca. */
function issuedVoucher(overrides: Partial<IssuedVoucherWithEmission> = {}): IssuedVoucherWithEmission {
  return {
    associatedVouchers: [],
    cae: CAE,
    caeExpiration: '20261206',
    concept: 2,
    currency: 'PES',
    date: '20261126',
    documentNumber: 20111111112,
    documentTypeCode: 80,
    emissionType: 'CAE',
    exchangeRate: 1,
    exemptAmount: 0,
    ivaAliquots: [{ amount: 2100, base: 10_000, id: 5 }],
    ivaAmount: 2100,
    netAmount: 10_000,
    number: 15,
    observations: [],
    optionals: [],
    receiverIvaConditionCode: 1,
    result: 'A',
    taxes: [{ amount: 350, base: 10_000, description: 'IIBB', id: 2, rate: 3.5 }],
    taxesAmount: 350,
    total: 12_450,
    untaxedAmount: 0,
    ...overrides,
  };
}

/** Una Factura E como la devuelve FEXGetCMP ya mapeada por services/arca. */
function exportIssuedVoucher(overrides: Partial<ExportIssuedVoucher> = {}): ExportIssuedVoucher {
  return {
    activities: [620100],
    arcaType: 19,
    cae: '76111111111111',
    caeExpiration: '20261109',
    clientAddress: '123 Main St',
    clientCountryCuit: 50000000016,
    clientName: 'ACME LLC',
    clientTaxId: '12-3456789',
    currencyCode: 'DOL',
    date: '20261030',
    destinationCountry: 212,
    exchangeRate: 1174.5,
    exportType: 2,
    items: [
      { code: 'S-1', description: 'Servicios', discount: 0, quantity: 2.5, total: 1500, unit: 7, unitPrice: 600 },
    ],
    language: 1,
    number: 12,
    paymentTerms: 'Transferencia',
    pointOfSale: 4,
    result: 'A',
    sameCurrency: true,
    total: 1500,
    ...overrides,
  };
}

describe('recordFromBillingEmission: lo emitido en A/B/C (LIBRO-1)', () => {
  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('una Factura A emitida: fuente emitido, detalle completo, fechas ISO e importes en centavos', async () => {
    const { recordFromBillingEmission } = await loadVoucherRecordMapping();

    expect(recordFromBillingEmission(billingResult())).toMatchObject({
      alicuotasIva: [{ alicuotaId: 5, baseCentavos: 1_000_000, importeCentavos: 210_000 }],
      cae: CAE,
      caeVencimiento: '2026-12-06',
      concepto: 2,
      cotizacion: '1.000000',
      detalleCompleto: true,
      exentoCentavos: 0,
      fecha: '2026-11-26',
      fuente: 'emitido',
      ivaCentavos: 210_000,
      moneda: 'PES',
      netoCentavos: 1_000_000,
      noGravadoCentavos: 0,
      numero: 15,
      puntoVenta: 2,
      receptorCondicionIva: 1,
      receptorNombre: 'Cliente de Prueba SA',
      receptorNumeroDocumento: '20111111112',
      receptorTipoDocumento: 80,
      resultado: 'A',
      servicio: 'wsfe',
      servicioDesde: '2026-11-01',
      servicioHasta: '2026-11-30',
      tipo: 1,
      totalCentavos: 1_210_000,
      tributosCentavos: 0,
      vencimientoPago: '2026-12-10',
    });
  });

  // `x * 100` en double da 434.99999999999994 para 4,35: los centavos tienen que salir exactos.
  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails.each([
    [4.35, 435],
    [0.29, 29],
    [1_234_567.89, 123_456_789],
    [99_999_999_999.99, 9_999_999_999_999],
  ])('el importe %d queda en %d centavos exactos', async (amount, cents) => {
    const { recordFromBillingEmission } = await loadVoucherRecordMapping();

    expect(
      recordFromBillingEmission(billingResult({ ImpIVA: 0, ImpNeto: amount, ImpTotal: amount, Iva: [] })),
    ).toMatchObject({ netoCentavos: cents, totalCentavos: cents });
  });

  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails.each([
    [1515.5, '1515.500000'],
    [0.000001, '0.000001'],
    [1234.123456, '1234.123456'],
    [1, '1.000000'],
  ])('la cotización %d queda como el texto %j', async (MonCotiz, cotizacion) => {
    const { recordFromBillingEmission } = await loadVoucherRecordMapping();

    expect(recordFromBillingEmission(billingResult({ MonCotiz, MonId: 'DOL' }))).toMatchObject({ cotizacion });
  });

  // Solo se guarda lo que tiene CAE: ni la vista previa ni el rechazo (diseño 2.1, punto 5).
  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('la vista previa y el rechazo sin CAE no se guardan; el observado con CAE sí', async () => {
    const { recordFromBillingEmission } = await loadVoucherRecordMapping();
    const base = billingResult();

    expect(recordFromBillingEmission(billingResult({}, { dryRun: true }))).toBeUndefined();
    expect(
      recordFromBillingEmission(
        billingResult({}, { response: { ...base.response, cae: null, resultado: 'R', status: 'rechazado' } }),
      ),
    ).toBeUndefined();
    expect(
      recordFromBillingEmission(
        billingResult(
          {},
          { response: { ...base.response, observaciones: ['Observación de prueba'], status: 'observado' } },
        ),
      ),
    ).toMatchObject({ cae: CAE, observacionesArca: ['Observación de prueba'] });
  });

  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('el lote: cada comprobante lleva el lote_id que recibe; uno suelto no', async () => {
    const { recordFromBillingEmission } = await loadVoucherRecordMapping();

    expect(
      recordFromBillingEmission(billingResult(), { loteId: '3f2c8a51-1111-4222-8333-944444444444' }),
    ).toMatchObject({ loteId: '3f2c8a51-1111-4222-8333-944444444444' });
    expect(recordFromBillingEmission(billingResult())?.loteId).toBeUndefined();
  });

  // Una nota: el asociado y el período, con fechas ISO.
  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('una nota guarda el comprobante asociado y el período', async () => {
    const { recordFromBillingEmission } = await loadVoucherRecordMapping();
    const note = billingResult({
      CbteTipo: 3,
      CbtesAsoc: [{ CbteFch: '20261101', Cuit: '20111111112', Nro: 7, PtoVta: 2, Tipo: 1 }],
      PeriodoAsoc: { FchDesde: '20261001', FchHasta: '20261031' },
    });

    expect(recordFromBillingEmission(note)).toMatchObject({
      asociados: [{ cuit: '20111111112', fecha: '2026-11-01', numero: 7, puntoVenta: 2, tipo: 1 }],
      periodoAsociadoDesde: '2026-10-01',
      periodoAsociadoHasta: '2026-10-31',
      tipo: 3,
    });
  });

  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('los opcionales de la FCE y la misma moneda', async () => {
    const { recordFromBillingEmission } = await loadVoucherRecordMapping();

    expect(
      recordFromBillingEmission(
        billingResult({
          CanMisMonExt: 'S',
          CbteTipo: 201,
          Opcionales: [{ Id: '2101', Valor: '0110599520000012345678' }],
        }),
      ),
    ).toMatchObject({
      mismaMoneda: true,
      opcionales: [{ opcionalId: '2101', valor: '0110599520000012345678' }],
      tipo: 201,
    });
  });

  // Los crudos van a `documentos`; nunca el Auth (token y sign) aunque venga en lo crudo.
  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('guarda la solicitud y la respuesta como documentos, sin token ni sign', async () => {
    const { recordFromBillingEmission } = await loadVoucherRecordMapping();
    const base = billingResult();
    const record = recordFromBillingEmission(
      billingResult(
        {},
        {
          response: {
            ...base.response,
            raw: { Auth: { Cuit: 20111111112, Sign: 'FIRMA-DE-PRUEBA', Token: 'TOKEN-DE-PRUEBA' }, CbteDesde: 15 },
          },
        },
      ),
    );

    expect(record?.documentos?.map(({ clase }) => clase).sort()).toEqual(['respuesta', 'solicitud']);
    expect(JSON.stringify(record?.documentos)).not.toMatch(/TOKEN-DE-PRUEBA|FIRMA-DE-PRUEBA/);
  });
});

describe('recordFromExportEmission: lo emitido en la E (LIBRO-1)', () => {
  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('una Factura E emitida: wsfex, exportación, ítems con 6 decimales, país y actividades', async () => {
    const { recordFromExportEmission } = await loadVoucherRecordMapping();

    expect(recordFromExportEmission(exportResult())).toMatchObject({
      actividades: [620100],
      cae: '76111111111111',
      caeVencimiento: '2026-11-09',
      cotizacion: '1174.500000',
      detalleCompleto: true,
      exportacion: { formaPago: 'Transferencia', idioma: 1, tipoExpo: 2 },
      fecha: '2026-10-30',
      fuente: 'emitido',
      items: [
        {
          bonificacion: '0.000000',
          cantidad: '2.500000',
          codigo: 'S-1',
          descripcion: 'Servicios',
          enviadoAArca: true,
          precioUnitario: '600.000000',
          total: '1500.000000',
          unidad: 7,
        },
      ],
      mismaMoneda: true,
      moneda: 'DOL',
      numero: 12,
      puntoVenta: 4,
      receptorCuitPais: '50000000016',
      receptorDomicilio: '123 Main St',
      receptorIdImpositivo: '12-3456789',
      receptorNombre: 'ACME LLC',
      receptorPais: 212,
      servicio: 'wsfex',
      tipo: 19,
      totalCentavos: 150_000,
    });
  });

  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('los permisos de embarque y el asociado de una nota E', async () => {
    const { recordFromExportEmission } = await loadVoucherRecordMapping();

    expect(
      recordFromExportEmission(
        exportResult({
          Cbte_Tipo: 21,
          Cmps_asoc: { Cmp_asoc: [{ Cbte_cuit: 20111111112, Cbte_nro: 11, Cbte_punto_vta: 4, Cbte_tipo: 19 }] },
          Permiso_existente: 'S',
          Permisos: { Permiso: [{ Dst_merc: 212, Id_permiso: '26001EC01000001A' }] },
          Tipo_expo: 1,
        }),
      ),
    ).toMatchObject({
      asociados: [{ cuit: '20111111112', numero: 11, puntoVenta: 4, tipo: 19 }],
      exportacion: { permisoExistente: 'S', tipoExpo: 1 },
      permisos: [{ destino: 212, permiso: '26001EC01000001A' }],
      tipo: 21,
    });
  });

  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('la vista previa y el rechazo de la E no se guardan', async () => {
    const { recordFromExportEmission } = await loadVoucherRecordMapping();
    const base = exportResult();

    expect(recordFromExportEmission(exportResult({}, { dryRun: true }))).toBeUndefined();
    expect(
      recordFromExportEmission(
        exportResult({}, { response: { ...base.response, cae: null, resultado: 'R', status: 'rechazado' } }),
      ),
    ).toBeUndefined();
  });
});

describe('recordFromIssuedVoucher y recordFromExportIssuedVoucher: lo traído de ARCA (LIBRO-1)', () => {
  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails(
    'un comprobante de FECompConsultar con CAE: fuente arca, con tipo y punto de venta de la consulta',
    async () => {
      const { recordFromIssuedVoucher } = await loadVoucherRecordMapping();

      expect(recordFromIssuedVoucher(issuedVoucher(), { puntoVenta: 3, tipo: 1 })).toMatchObject({
        cae: CAE,
        fecha: '2026-11-26',
        fuente: 'arca',
        numero: 15,
        puntoVenta: 3,
        receptorNumeroDocumento: '20111111112',
        servicio: 'wsfe',
        tipo: 1,
        totalCentavos: 1_245_000,
        tributos: [{ baseCentavos: 1_000_000, descripcion: 'IIBB', importeCentavos: 35_000, tributoId: 2 }],
      });
    },
  );

  // Decisión 3: con CAEA no se guarda; si ARCA no informa el tipo de emisión, tampoco (lo conservador).
  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('con CAEA, sin tipo de emisión o sin CAE, no se guarda', async () => {
    const { recordFromIssuedVoucher } = await loadVoucherRecordMapping();
    const scope = { puntoVenta: 3, tipo: 1 };

    expect(recordFromIssuedVoucher(issuedVoucher({ emissionType: 'CAEA' }), scope)).toBeUndefined();
    expect(recordFromIssuedVoucher(issuedVoucher({ emissionType: undefined }), scope)).toBeUndefined();
    expect(recordFromIssuedVoucher(issuedVoucher({ cae: undefined }), scope)).toBeUndefined();
    // Y el mismo con CAE sí: si no, "no se guarda" pasaría con un mapeo que nunca guarda.
    expect(recordFromIssuedVoucher(issuedVoucher(), scope)).toMatchObject({ cae: CAE });
  });

  // FEXGetCMP no tiene EmisionTipo: WSFEX solo autoriza con CAE, así que la E con CAE se guarda.
  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('un comprobante de FEXGetCMP con CAE se guarda sin tipo de emisión; sin CAE no', async () => {
    const { recordFromExportIssuedVoucher } = await loadVoucherRecordMapping();

    expect(recordFromExportIssuedVoucher(exportIssuedVoucher())).toMatchObject({
      cae: '76111111111111',
      cotizacion: '1174.500000',
      fecha: '2026-10-30',
      fuente: 'arca',
      numero: 12,
      puntoVenta: 4,
      receptorNombre: 'ACME LLC',
      servicio: 'wsfex',
      tipo: 19,
      totalCentavos: 150_000,
    });
    expect(recordFromExportIssuedVoucher(exportIssuedVoucher({ cae: undefined }))).toBeUndefined();
  });
});

describe('issuedVoucherFromRecord y exportIssuedVoucherFromRecord: lo guardado para mostrar (LIBRO-1)', () => {
  // `consultar` muestra lo local con los presenters de siempre: el registro vuelve a la forma de ARCA.
  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('un registro de A/B/C vuelve como IssuedVoucher, con fechas yyyymmdd e importes en pesos', async () => {
    const { issuedVoucherFromRecord } = await loadVoucherRecordMapping();

    expect(issuedVoucherFromRecord(detailedRecord())).toMatchObject({
      caeExpiration: '20261206',
      cae: CAE,
      currency: 'PES',
      date: '20261126',
      documentNumber: 20111111112,
      documentTypeCode: 80,
      exchangeRate: 1,
      ivaAliquots: [{ amount: 2100, base: 10_000, id: 5 }],
      ivaAmount: 2100,
      netAmount: 10_000,
      number: 1,
      paymentDueDate: '20261210',
      receiverIvaConditionCode: 1,
      serviceFrom: '20261101',
      serviceTo: '20261130',
      taxes: [{ amount: 350, base: 10_000, description: 'IIBB', id: 2, rate: 3.5 }],
      total: 12_450,
    });
  });

  // Tests primero (LIBRO-1 PR 1): pasa a it() al implementarlo.
  it.fails('un registro de la E vuelve como ExportIssuedVoucher', async () => {
    const { exportIssuedVoucherFromRecord } = await loadVoucherRecordMapping();

    expect(exportIssuedVoucherFromRecord(detailedExportRecord())).toMatchObject({
      activities: [620100],
      arcaType: 19,
      cae: '76111111111111',
      clientAddress: '123 Main St',
      clientCountryCuit: 50000000016,
      clientName: 'ACME LLC',
      currencyCode: 'DOL',
      date: '20261030',
      destinationCountry: 212,
      exchangeRate: 1174.5,
      exportType: 1,
      incoterm: 'FOB',
      items: [
        {
          code: 'P-1',
          description: 'Producto de prueba',
          discount: 0,
          quantity: 2.5,
          total: 1500,
          unit: 7,
          unitPrice: 600,
        },
      ],
      language: 1,
      number: 12,
      paymentTerms: 'Transferencia',
      pointOfSale: 4,
      sameCurrency: true,
      total: 1500,
    });
  });
});
