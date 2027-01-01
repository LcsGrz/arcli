import { describe, expect, it } from 'vitest';

import { billingAnswer } from '../../../testing/arca-answers';
import { first } from '../../../testing/indices';
import type { BillingExecutionResult } from '../../billing/billing.types.internal';
import type { UnnumberedVoucherRequest } from '../../billing/voucher-request';
import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { getVoucherKindByArcaType, getVoucherKindByShortcut, VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import { type FacturaA, facturaASchema } from '../../catalog/voucher-values';
import type { ExportExecutionResult } from '../../export/export.types';
import { mapBillingResultToPdfData, mapExportResultToPdfData } from '../pdf-data.mapper';
import { resolvePdfIssuer } from '../pdf-issuer';

const ISSUER = resolvePdfIssuer(
  {
    cuit: '20123456786',
    emisor: { domicilio: 'Calle 123, CABA', inicioActividades: '20200301', razonSocial: 'Ana Gomez' },
  },
  'a',
);

function createResult(shortcut: string, payload: Partial<UnnumberedVoucherRequest>): BillingExecutionResult {
  const voucherKind = getVoucherKindByShortcut(shortcut);

  if (!voucherKind) {
    throw new Error(`Atajo desconocido: ${shortcut}`);
  }

  return {
    dryRun: false,
    environment: 'testing',
    payload: {
      CantReg: 1,
      CbteFch: '20261003',
      CbteTipo: voucherKind.arcaType,
      Concepto: 1,
      CondicionIVAReceptorId: 1,
      DocNro: 30712345671,
      DocTipo: 80,
      ImpIVA: 0,
      ImpNeto: 0,
      ImpOpEx: 0,
      ImpTotConc: 0,
      ImpTotal: 0,
      ImpTrib: 0,
      MonCotiz: 1,
      MonId: 'PES',
      PtoVta: 3,
      ...payload,
    },
    response: {
      arcaNumber: 125,
      cae: '76123456789012',
      caeVencimiento: '20261013',
      errors: [],
      events: [],
      observaciones: [],
      observacion: null,
      raw: {
        cae: '76123456789012',
        caeFchVto: '20261013',
        response: { FeDetResp: { FECAEDetResponse: [{ CbteDesde: 125 }] } },
      },
      resultado: 'A',
      suggestions: [],
      status: 'aprobado',
    },
    voucherKind,
  };
}

// Factura A con IVA, exento y no gravado: el total no es el neto gravado.
const FACTURA_A = {
  ImpIVA: 210,
  ImpNeto: 1000,
  ImpOpEx: 100,
  ImpTotConc: 50,
  ImpTotal: 1360,
  Iva: [{ BaseImp: 1000, Id: 5, Importe: 210 }],
} satisfies Partial<UnnumberedVoucherRequest>;

describe('mapBillingResultToPdfData: la leyenda junto a la letra', () => {
  const legendOf = (shortcut: string, facturaA?: FacturaA) =>
    mapBillingResultToPdfData(createResult(shortcut, FACTURA_A), ISSUER, { facturaA }).leyendaLetra;

  it('con pago en CBU informada va en todos los A y en ningún B ni C', () => {
    const kinds = Object.entries(VOUCHER_KIND_MAP);
    const withLegend = kinds.filter(([shortcut]) => legendOf(shortcut, 'cbu-informada') !== undefined);

    expect(withLegend.map(([, kind]) => kind.arcaType).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 201, 202, 203]);
    expect(new Set(withLegend.map(([shortcut]) => legendOf(shortcut, 'cbu-informada')))).toEqual(
      new Set(['PAGO EN CBU INFORMADA']),
    );
  });

  it('con otro valor o sin configurar, no va', () => {
    expect(legendOf('fa')).toBeUndefined();
    expect(legendOf('fa', 'comun')).toBeUndefined();
    expect(legendOf('fa', 'sujeta-a-retencion')).toBeUndefined();
  });

  it.each([51, 52, 53, 54])('el %i lleva la de la retención y nunca la del CBU, diga lo que diga la config', (type) => {
    const voucherKind = getVoucherKindByArcaType(type)!;
    const result = { ...createResult(voucherKind.shortcut, FACTURA_A), voucherKind };

    for (const facturaA of [undefined, ...facturaASchema.options]) {
      expect(mapBillingResultToPdfData(result, ISSUER, { facturaA })).toMatchObject({
        cbteLetra: 'A',
        cbteTipo: type,
        leyendaLetra: 'OPERACIÓN SUJETA A RETENCIÓN',
      });
    }
  });
});

describe('mapBillingResultToPdfData: importes por letra (TEST-18)', () => {
  it('en la A, el neto gravado es ImpNeto, no el total, y exento y no gravado van aparte', () => {
    const data = mapBillingResultToPdfData(createResult('fa', FACTURA_A), ISSUER);

    expect(data.importeNetoGravado).toBe(1000);
    expect(data.importeExento).toBe(100);
    expect(data.importeNetoNoGravado).toBe(50);
    expect(data.iva).toEqual([{ descripcion: '21%', id: 5, importe: 210 }]);
    expect(data.importeTotal).toBe(1360);
    expect(data.items).toEqual([
      expect.objectContaining({ alicuotaIva: 21, descripcion: 'Según detalle', subtotal: 1000 }),
      expect.objectContaining({ alicuotaIva: undefined, descripcion: 'Según detalle (exento)', subtotal: 100 }),
      expect.objectContaining({ alicuotaIva: undefined, descripcion: 'Según detalle (no gravado)', subtotal: 50 }),
    ]);
  });

  it('sin exento ni no gravado no manda esos importes ni sus renglones', () => {
    const data = mapBillingResultToPdfData(
      createResult('fa', { ...FACTURA_A, ImpOpEx: 0, ImpTotConc: 0, ImpTotal: 1210 }),
      ISSUER,
    );

    expect(data.importeExento).toBeUndefined();
    expect(data.importeNetoNoGravado).toBeUndefined();
    expect(data.items).toHaveLength(1);
  });

  it('una A sin alícuotas (solo exenta) no repite el total como renglón', () => {
    const data = mapBillingResultToPdfData(createResult('fa', { ImpOpEx: 500, ImpTotal: 500, Iva: undefined }), ISSUER);

    expect(data.items).toEqual([expect.objectContaining({ descripcion: 'Según detalle (exento)', subtotal: 500 })]);
    expect(data.iva).toBeUndefined();
  });

  it('una A sin alícuotas, exento ni no gravado sale con un renglón por el total', () => {
    const data = mapBillingResultToPdfData(createResult('fa', { ImpTotal: 0, Iva: undefined }), ISSUER);

    expect(data.items).toEqual([expect.objectContaining({ descripcion: 'Según detalle', subtotal: 0 })]);
  });

  it('en la C no hay IVA aunque el payload lo traiga: neto gravado = total, un solo renglón', () => {
    const data = mapBillingResultToPdfData(
      createResult('fc', {
        CondicionIVAReceptorId: 5,
        ImpIVA: 210,
        ImpNeto: 1000,
        ImpTotal: 1210,
        Iva: [{ BaseImp: 1000, Id: 5, Importe: 210 }],
      }),
      ISSUER,
    );

    expect(data.iva).toBeUndefined();
    expect(data.importeNetoGravado).toBe(1210);
    expect(data.items).toEqual([expect.objectContaining({ alicuotaIva: undefined, subtotal: 1210 })]);
  });

  it('en la B el subtotal es el total sin tributos', () => {
    const data = mapBillingResultToPdfData(
      createResult('fb', { ImpIVA: 210, ImpNeto: 1000, ImpTotal: 1260, ImpTrib: 50, Iva: FACTURA_A.Iva }),
      ISSUER,
    );

    expect(data.importeNetoGravado).toBe(1210);
  });
});

describe('PDF sin CAE (TEST-18)', () => {
  it('rechaza un comprobante con CAE pero sin vencimiento del CAE', () => {
    const result = createResult('fa', FACTURA_A);

    expect(() =>
      mapBillingResultToPdfData({ ...result, response: { ...result.response, caeVencimiento: null } }, ISSUER),
    ).toThrow(/no informó el vencimiento del CAE.*está emitido/);
  });

  it('con el detalle suelto, sin lista, el número es el que se mandó (ERR-16)', async () => {
    const result = createResult('fa', FACTURA_A);
    const { raw, voucherNumber: arcaNumber } = await billingAnswer({
      cae: '',
      caeFchVto: '',
      response: { FeDetResp: { FECAEDetResponse: { CbteDesde: 1 } } },
    });

    expect(
      mapBillingResultToPdfData(
        { ...result, response: { ...result.response, arcaNumber, raw }, voucherNumber: 77 },
        ISSUER,
      ),
    ).toMatchObject({ cae: result.response.cae, cbteDesde: 77 });
  });

  it('sin la tabla de unidades, una que no es la de por defecto sale con su código (ARQ-22)', () => {
    const result = createExportResult();
    const item = first(result.payload.Items.Item);
    const unitOf = (Pro_umed: number) =>
      mapExportResultToPdfData(
        { ...result, payload: { ...result.payload, Items: { Item: [{ ...item, Pro_umed }] } } },
        ISSUER,
      ).items?.[0]?.unidadMedida;

    expect([unitOf(7), unitOf(1)]).toEqual(['unidad', '1']);
  });

  it('la bonificación (99) y el anticipo (97) salen con su importe negativo, y el total es el de ARCA', () => {
    const result = createExportResult();
    const item = first(result.payload.Items.Item);
    const special = { ...item, Pro_precio_uni: 0, Pro_qty: 0 };
    const data = mapExportResultToPdfData(
      {
        ...result,
        display: { unitNames: { 7: 'unidades', 97: 'seña/anticipo', 99: 'bonificación' } },
        payload: {
          ...result.payload,
          Imp_total: 1470,
          Items: {
            Item: [
              item,
              { ...item, Pro_ds: 'Muestra', Pro_precio_uni: 0, Pro_total_item: 0 },
              { ...special, Pro_ds: 'Descuento', Pro_total_item: -10, Pro_umed: 99 },
              { ...special, Pro_ds: 'Anticipo', Pro_total_item: -20, Pro_umed: 97 },
            ],
          },
        },
      },
      ISSUER,
    );

    expect(data.items?.slice(1)).toEqual([
      expect.objectContaining({ cantidad: 1, descripcion: 'Muestra', precioUnitario: 0, subtotal: 0 }),
      expect.objectContaining({ descripcion: 'Descuento', subtotal: -10, unidadMedida: 'bonificación' }),
      expect.objectContaining({ descripcion: 'Anticipo', subtotal: -20, unidadMedida: 'seña/anticipo' }),
    ]);
    expect(data.importeTotal).toBe(1470);
    expect(data.items?.reduce((sum, row) => sum + row.subtotal, 0)).toBe(data.importeTotal);
  });

  it('rechaza una E sin CAE o sin vencimiento del CAE', () => {
    const result = createExportResult();

    expect(() => mapExportResultToPdfData({ ...result, response: { ...result.response, cae: null } }, ISSUER)).toThrow(
      /no tiene CAE/,
    );
    expect(() =>
      mapExportResultToPdfData({ ...result, response: { ...result.response, caeVencimiento: null } }, ISSUER),
    ).toThrow(/no informó el vencimiento del CAE/);
    expect(mapExportResultToPdfData(result, ISSUER).cae).toBe('76123456789012');
  });
});

function createExportResult(): ExportExecutionResult {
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
      Domicilio_cliente: '123 Main St',
      Dst_cmp: 212,
      Fecha_cbte: '20261030',
      Fecha_pago: '20261115',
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
            Pro_codigo: '',
            Pro_ds: 'Servicios',
            Pro_precio_uni: 1500,
            Pro_qty: 1,
            Pro_total_item: 1500,
            Pro_umed: 7,
          },
        ],
      },
      Moneda_ctz: 1174,
      Moneda_Id: 'DOL',
      Obs: '',
      Obs_comerciales: '',
      Permiso_existente: '',
      Punto_vta: 4,
      Tipo_expo: 2,
    },
    response: {
      cae: '76123456789012',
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
  };
}

describe('mapBillingResultToPdfData: la unidad de cada ítem', () => {
  const unitOf = (quantity: number, unit?: string) =>
    mapBillingResultToPdfData(
      {
        ...createResult('fc', { ImpNeto: 100, ImpTotal: 100 }),
        items: [{ description: 'Clase', quantity, unit, unitPrice: 100 }],
      },
      ISSUER,
    ).items?.[0]?.unidadMedida;

  it('una común concuerda con la cantidad y una escrita a mano sale como se escribió', () => {
    expect([unitOf(1, 'horas'), unitOf(2, 'hora'), unitOf(1.5, 'kg'), unitOf(1, 'sesiones')]).toEqual([
      'hora',
      'horas',
      'kg',
      'sesiones',
    ]);
    expect([unitOf(1), unitOf(2), unitOf(1, 'unidades')]).toEqual(['unidad', 'unidades', 'unidad']);
  });
});

describe('mapBillingResultToPdfData: la cuenta para cobrar', () => {
  const ACCOUNT = { alias: 'mi.alias.galicia', cbu: '0070054220000001234569', nombre: 'galicia' };
  const FCE_CBU = { Id: '2101', Valor: '0110599520000012345678' };
  const map = (shortcut: string, payload: Partial<UnnumberedVoucherRequest> = {}) =>
    mapBillingResultToPdfData(createResult(shortcut, { ...FACTURA_A, ...payload }), ISSUER, {
      cuenta: { account: ACCOUNT },
    });

  it('va en las facturas y las notas de débito; en notas de crédito y recibos, no', () => {
    const withAccount = Object.keys(VOUCHER_KIND_MAP).filter((shortcut) => map(shortcut).cuentaPago !== undefined);

    expect(withAccount.sort()).toEqual(
      ['fa', 'fb', 'fc', 'fcea', 'fceb', 'fcec', 'nda', 'ndb', 'ndc', 'ndea', 'ndeb', 'ndec'].sort(),
    );
    expect(map('fc').cuentaPago).toEqual(ACCOUNT);
  });

  it('también en la A sujeta a retención (la que era M)', () => {
    const voucherKind = getVoucherKindByArcaType(51)!;
    const result = { ...createResult('fa', FACTURA_A), voucherKind };

    expect(mapBillingResultToPdfData(result, ISSUER, { cuenta: { account: ACCOUNT } }).cuentaPago).toEqual(ACCOUNT);
  });

  it('la FCE que ya dice su CBU no cambia', () => {
    const data = map('fcea', { Opcionales: [FCE_CBU] });

    expect(data).not.toHaveProperty('cuentaPago');
    expect(data.fce?.cbu).toBe(FCE_CBU.Valor);
  });

  it('sin elegir una, o si ya no está guardada, el dato no va', () => {
    for (const cuenta of [undefined, { missing: 'galicia' }]) {
      expect(mapBillingResultToPdfData(createResult('fc', {}), ISSUER, { cuenta })).not.toHaveProperty('cuentaPago');
    }
  });
});
