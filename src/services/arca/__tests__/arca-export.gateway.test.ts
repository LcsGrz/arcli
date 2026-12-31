import type { Arca } from '@arcasdk/core';
import { describe, expect, it, vi } from 'vitest';

import { missingLastNumberSuggestion } from '../../../lib/errors/query-error';
import type { SalesPoint } from '../../../modules/parameters/parameters';
import { ArcaExportGateway } from '../arca-export.gateway';

const QUERY_SUGGESTION = missingLastNumberSuggestion('consultar', 'el último número');
const EMPTY_RESULT = { FEXErr: { ErrCode: 0, ErrMsg: '' }, FEXEvents: { EventCode: 0, EventMsg: '' } };

function createGateway(service: Record<string, unknown>): ArcaExportGateway {
  return new ArcaExportGateway({ wsfexService: service } as unknown as Arca, async () => AUTH);
}

const AUTH = { Cuit: 20409509763, Sign: 'firma', Token: 'token' };

describe('ArcaExportGateway.getLastVoucherNumber', () => {
  it('manda Pto_venta y Cbte_Tipo dentro de un Auth completo, para que el SDK no lo pise', async () => {
    const getLastCmp = vi.fn(async () => ({
      FEXGetLast_CMPResult: { ...EMPTY_RESULT, FEXResult_LastCMP: { Cbte_fecha: '20261109', Cbte_nro: 2 } },
    }));

    await expect(createGateway({ getLastCmp }).getLastVoucherNumber(20, 4)).resolves.toBe(2);
    expect(getLastCmp).toHaveBeenCalledWith({ Auth: { ...AUTH, Cbte_Tipo: 20, Pto_venta: 4 } });
  });

  it('sin comprobantes es 0', async () => {
    const getLastCmp = vi.fn(async () => ({
      FEXGetLast_CMPResult: { ...EMPTY_RESULT, FEXResult_LastCMP: { Cbte_nro: 0 } },
    }));

    await expect(createGateway({ getLastCmp }).getLastVoucherNumber(19, 3)).resolves.toBe(0);
  });

  it('un error de ARCA se informa', async () => {
    const getLastCmp = vi.fn(async () => ({
      FEXGetLast_CMPResult: { FEXErr: { ErrCode: 1607, ErrMsg: 'Pto_venta invalido' } },
    }));

    await expect(createGateway({ getLastCmp }).getLastVoucherNumber(19, 0)).rejects.toThrow(/Pto_venta invalido/);
  });

  it('un número como texto se lee como número', async () => {
    const getLastCmp = vi.fn(async () => ({
      FEXGetLast_CMPResult: { ...EMPTY_RESULT, FEXResult_LastCMP: { Cbte_nro: '7' } },
    }));

    await expect(createGateway({ getLastCmp }).getLastVoucherNumber(19, 3)).resolves.toBe(7);
  });

  /**
   * ARQ-24: el WSDL hace obligatorio `Cbte_nro`. Sin un entero >= 0 no se sabe cuál es el último: al emitir, pedir el 1
   * lo rechaza ARCA; al consultar, decir "No hay" empuja a reemitir.
   */
  describe('ARCA contesta sin el último número (ARQ-24)', () => {
    const UNREADABLE: ReadonlyArray<[string, Record<string, unknown> | undefined]> = [
      ['sin FEXResult_LastCMP', undefined],
      ['sin Cbte_nro', { Cbte_fecha: '20261109' }],
      ['Cbte_nro vacío', { Cbte_nro: '' }],
      ['Cbte_nro negativo', { Cbte_nro: -2 }],
      ['Cbte_nro decimal', { Cbte_nro: 7.5 }],
      ['Cbte_nro que no es un número', { Cbte_nro: 'siete' }],
    ];

    const answering = (lastCmp: Record<string, unknown> | undefined) =>
      vi.fn(async () => ({
        FEXGetLast_CMPResult: { ...EMPTY_RESULT, ...(lastCmp ? { FEXResult_LastCMP: lastCmp } : {}) },
      }));

    it.each(UNREADABLE)('%s, al emitir: ARCA_EXPORT_ERROR sin errores de ARCA', async (_name, lastCmp) => {
      const error = await createGateway({ getLastCmp: answering(lastCmp) })
        .getLastVoucherNumber(19, 4, 'emitir')
        .then(
          (number) => ({ resolved: number }),
          (caught: unknown) => caught,
        );

      expect(error).toMatchObject({
        code: 'ARCA_EXPORT_ERROR',
        details: { errores: [] },
        message: expect.stringMatching(
          /^ARCA contestó sin el último número de .+ del punto de venta 4 \(sin errores\)\.$/,
        ),
        suggestion:
          'No se emitió nada. ARCA no informó el último número: puede ser un problema pasajero de ARCA; reintentá en unos minutos.',
      });
    });

    it.each(UNREADABLE)(
      '%s, al consultar: ARCA_EXPORT_ERROR con la sugerencia de consultar',
      async (_name, lastCmp) => {
        const error = await createGateway({ getLastCmp: answering(lastCmp) })
          .getLastVoucherNumber(19, 4)
          .then(
            (number) => ({ resolved: number }),
            (caught: unknown) => caught,
          );

        expect(error).toMatchObject({
          code: 'ARCA_EXPORT_ERROR',
          details: { errores: [] },
          message: expect.stringMatching(
            /^ARCA contestó sin el último número de .+ del punto de venta 4 \(sin errores\)\.$/,
          ),
          suggestion: QUERY_SUGGESTION,
        });
      },
    );
  });
});

describe('ArcaExportGateway.getVoucher', () => {
  /** La nota de debito E que devolvio FEXGetCMP en testing, recortada. */
  const DEBIT_NOTE = {
    Actividades: { Actividad: [{ Id: 620100 }] },
    Cae: '76453017205088',
    Fch_venc_Cae: '20261109',
    Cbte_nro: 1,
    Cbte_tipo: 20,
    Cliente: 'ACME LLC',
    Cmps_asoc: { Cmp_asoc: [{ Cbte_cuit: 20409509763, Cbte_nro: 1, Cbte_punto_vta: 4, Cbte_tipo: 19 }] },
    Cuit_pais_cliente: 55000002126,
    Domicilio_cliente: '123 Main St, Miami, FL',
    Dst_cmp: 212,
    Fecha_cbte: '20261109',
    Forma_pago: 'Transferencia Internacional',
    Id_impositivo: '12-3456789',
    Idioma_cbte: 1,
    Imp_total: 200,
    Incoterms: '',
    Incoterms_Ds: '0',
    Moneda_ctz: 1174.605,
    Moneda_Id: 'DOL',
    Punto_vta: 4,
    Resultado: 'A',
    Tipo_expo: 2,
  };

  it('consulta FEXGetCMP y mapea el comprobante, sin el Incoterms_Ds "0" de ARCA', async () => {
    const getCmp = vi.fn(async () => ({ FEXGetCMPResult: { ...EMPTY_RESULT, FEXResultGet: DEBIT_NOTE } }));
    const gateway = createGateway({ getCmp });

    await expect(gateway.getVoucher({ arcaType: 20, number: 1, pointOfSale: 4 })).resolves.toEqual({
      activities: [620100],
      arcaType: 20,
      associatedVoucher: { arcaType: 19, cuit: 20409509763, number: 1, pointOfSale: 4 },
      cae: '76453017205088',
      caeExpiration: '20261109',
      clientAddress: '123 Main St, Miami, FL',
      clientCountryCuit: 55000002126,
      clientName: 'ACME LLC',
      clientTaxId: '12-3456789',
      currencyCode: 'DOL',
      date: '20261109',
      destinationCountry: 212,
      exchangeRate: 1174.605,
      exportType: 2,
      incoterm: undefined,
      incotermDescription: undefined,
      items: [],
      language: 1,
      number: 1,
      paymentTerms: 'Transferencia Internacional',
      permits: [],
      pointOfSale: 4,
      result: 'A',
      total: 200,
    });
    expect(getCmp).toHaveBeenCalledWith({ Cmp: { Cbte_nro: 1, Cbte_tipo: 20, Punto_vta: 4 } });
  });

  it.each([
    [42, 42],
    ['42', 42],
    [0, undefined],
    [undefined, undefined],
  ])('lee el Id de solicitud %j; el 0 y sin informar no son un Id', async (Id, requestId) => {
    const getCmp = vi.fn(async () => ({ FEXGetCMPResult: { ...EMPTY_RESULT, FEXResultGet: { ...DEBIT_NOTE, Id } } }));
    const voucher = await createGateway({ getCmp }).getVoucher({ arcaType: 20, number: 1, pointOfSale: 4 });

    expect(voucher?.requestId).toBe(requestId);
  });

  it.each([0, '0'])('un CUIT de país %j es que no tiene: la E fue solo con el ID impositivo', async (cuit) => {
    const getCmp = vi.fn(async () => ({
      FEXGetCMPResult: { ...EMPTY_RESULT, FEXResultGet: { ...DEBIT_NOTE, Cuit_pais_cliente: cuit } },
    }));
    const voucher = await createGateway({ getCmp }).getVoucher({ arcaType: 20, number: 1, pointOfSale: 4 });

    expect(voucher).toMatchObject({ clientTaxId: '12-3456789' });
    expect(voucher?.clientCountryCuit).toBeUndefined();
  });

  it.each([
    [
      { Fecha_pago: '20261130', Obs: ' Pedido 7 ', Obs_comerciales: 'Sin devolución' },
      { commercialObservations: 'Sin devolución', observations: 'Pedido 7', paymentDate: '20261130' },
    ],
    [
      { Fecha_pago: '', Obs: '', Obs_comerciales: '' },
      { commercialObservations: undefined, observations: undefined, paymentDate: undefined },
    ],
  ])('lee la fecha de pago y las observaciones: %j', async (fields, expected) => {
    const getCmp = vi.fn(async () => ({
      FEXGetCMPResult: { ...EMPTY_RESULT, FEXResultGet: { ...DEBIT_NOTE, ...fields } },
    }));

    await expect(
      createGateway({ getCmp }).getVoucher({ arcaType: 20, number: 1, pointOfSale: 4 }),
    ).resolves.toMatchObject(expected);
  });

  it('mapea los ítems y CanMisMonExt de una factura, para repetirla', async () => {
    const invoice = {
      ...DEBIT_NOTE,
      CanMisMonExt: 'S',
      Cbte_tipo: 19,
      Cmps_asoc: undefined,
      Imp_total: 1500,
      Items: {
        Item: [
          {
            Pro_bonificacion: 0,
            Pro_codigo: '001',
            Pro_ds: 'Consultoría',
            Pro_precio_uni: 500,
            Pro_qty: 2,
            Pro_total_item: 1000,
            Pro_umed: 7,
          },
          { Pro_bonificacion: 0, Pro_codigo: '', Pro_ds: 'Soporte', Pro_precio_uni: 500, Pro_qty: 1, Pro_umed: 7 },
          { Pro_ds: '', Pro_precio_uni: 1, Pro_qty: 1 },
        ],
      },
    };
    const gateway = createGateway({
      getCmp: vi.fn(async () => ({ FEXGetCMPResult: { ...EMPTY_RESULT, FEXResultGet: invoice } })),
    });

    const voucher = await gateway.getVoucher({ arcaType: 19, number: 1, pointOfSale: 4 });

    expect(voucher?.sameCurrency).toBe(true);
    expect(voucher?.items).toEqual([
      { code: '001', description: 'Consultoría', discount: 0, quantity: 2, total: 1000, unit: 7, unitPrice: 500 },
      { code: undefined, description: 'Soporte', discount: 0, quantity: 1, total: 0, unit: 7, unitPrice: 500 },
    ]);
  });

  // Tests primero: FEXGetCMP trae los permisos de embarque y ARCLI no los leía (consultar los mostraba vacíos).
  describe('los permisos de embarque', () => {
    const goods = (permits: unknown) => ({
      FEXGetCMPResult: {
        ...EMPTY_RESULT,
        FEXResultGet: { ...DEBIT_NOTE, Cbte_tipo: 19, Permiso_existente: 'S', Permisos: permits, Tipo_expo: 1 },
      },
    });
    const permitsOf = async (permits: unknown) =>
      (
        await createGateway({ getCmp: vi.fn(async () => goods(permits)) }).getVoucher({
          arcaType: 19,
          number: 1,
          pointOfSale: 4,
        })
      )?.permits;

    it('los lee con su destino, en el orden de ARCA', async () => {
      await expect(
        permitsOf({
          Permiso: [
            { Dst_merc: 212, Id_permiso: '26001EC01000001A' },
            { Dst_merc: 203, Id_permiso: '26001EC01000002B' },
          ],
        }),
      ).resolves.toEqual([
        { destination: 212, permit: '26001EC01000001A' },
        { destination: 203, permit: '26001EC01000002B' },
      ]);
    });

    it('lee uno solo, que llega sin array, y descarta uno sin ID', async () => {
      await expect(permitsOf({ Permiso: { Dst_merc: 212, Id_permiso: '26001EC01000001A' } })).resolves.toEqual([
        { destination: 212, permit: '26001EC01000001A' },
      ]);
      await expect(permitsOf({ Permiso: [{ Dst_merc: 212, Id_permiso: '  ' }] })).resolves.toEqual([]);
    });

    it('sin Permisos es una lista vacía: no tiene', async () => {
      await expect(permitsOf(undefined)).resolves.toEqual([]);
      await expect(permitsOf(null)).resolves.toEqual([]);
    });
  });

  // TEST-23: los huecos de Stryker de la 2.6 en la lectura de FEXGetCMP.
  it('lee los tipos de exportación 1 (bienes) y 4 (otros), no solo servicios', async () => {
    for (const exportType of [1, 4]) {
      const getCmp = vi.fn(async () => ({
        FEXGetCMPResult: { ...EMPTY_RESULT, FEXResultGet: { ...DEBIT_NOTE, Tipo_expo: exportType } },
      }));

      await expect(
        createGateway({ getCmp }).getVoucher({ arcaType: 20, number: 1, pointOfSale: 4 }),
      ).resolves.toMatchObject({ exportType });
    }
  });

  it('un ítem conserva su bonificación y su unidad; sin cantidad o sin precio no sirve y se descarta', async () => {
    const invoice = {
      ...DEBIT_NOTE,
      CanMisMonExt: 'N',
      Items: {
        Item: [
          { Pro_bonificacion: 10, Pro_ds: 'Con bonificación', Pro_precio_uni: 100, Pro_qty: 1, Pro_umed: 1 },
          { Pro_ds: 'Sin cantidad', Pro_precio_uni: 100 },
          { Pro_ds: 'Sin precio', Pro_qty: 1 },
        ],
      },
    };
    const gateway = createGateway({
      getCmp: vi.fn(async () => ({ FEXGetCMPResult: { ...EMPTY_RESULT, FEXResultGet: invoice } })),
    });

    const voucher = await gateway.getVoucher({ arcaType: 19, number: 1, pointOfSale: 4 });

    expect(voucher?.sameCurrency).toBe(false);
    expect(voucher?.items).toEqual([
      {
        code: undefined,
        description: 'Con bonificación',
        discount: 10,
        quantity: 1,
        total: 0,
        unit: 1,
        unitPrice: 100,
      },
    ]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['sin tipo', { Cbte_nro: 1, Cbte_punto_vta: 4 }],
    ['sin número', { Cbte_punto_vta: 4, Cbte_tipo: 19 }],
    ['sin punto de venta', { Cbte_nro: 1, Cbte_tipo: 19 }],
  ])('un asociado %s no se usa', async (_name, associated) => {
    const getCmp = vi.fn(async () => ({
      FEXGetCMPResult: { ...EMPTY_RESULT, FEXResultGet: { ...DEBIT_NOTE, Cmps_asoc: { Cmp_asoc: [associated] } } },
    }));

    const voucher = await createGateway({ getCmp }).getVoucher({ arcaType: 20, number: 1, pointOfSale: 4 });

    expect(voucher?.associatedVoucher).toBeUndefined();
  });

  it('un comprobante inexistente (error 1020) es null', async () => {
    const gateway = createGateway({
      getCmp: vi.fn(async () => ({
        FEXGetCMPResult: {
          FEXErr: { ErrCode: 1020, ErrMsg: 'Comprobante inexistente' },
          FEXResultGet: { Cbte_nro: 0, Tipo_expo: 0 },
        },
      })),
    });

    await expect(gateway.getVoucher({ arcaType: 19, number: 99, pointOfSale: 4 })).resolves.toBeNull();
  });

  it.each<[string, unknown]>([
    ['sin respuesta', undefined],
    ['sin comprobante', { ...EMPTY_RESULT }],
    ['en ceros, sin el 1020', { ...EMPTY_RESULT, FEXResultGet: { Cbte_nro: 0, Tipo_expo: 0 } }],
    ['sin número', { ...EMPTY_RESULT, FEXResultGet: { ...DEBIT_NOTE, Cbte_nro: '' } }],
    ['sin CAE ni moneda', { ...EMPTY_RESULT, FEXResultGet: { ...DEBIT_NOTE, Cae: '', Moneda_Id: ' ' } }],
  ])('%s no es "no existe": VoucherQueryError (ERR-15)', async (_name, FEXGetCMPResult) => {
    const gateway = createGateway({ getCmp: vi.fn(async () => ({ FEXGetCMPResult })) });

    await expect(gateway.getVoucher({ arcaType: 20, number: 1, pointOfSale: 4 })).rejects.toMatchObject({
      code: 'ARCA_VOUCHER_QUERY_ERROR',
      details: { errores: [] },
      name: 'VoucherQueryError',
      reason: 'respuesta inesperada',
    });
  });

  it.each<[string, Record<string, unknown>]>([
    ['un tipo de exportación que no conocemos', { Tipo_expo: 3 }],
    ['sin moneda', { Moneda_Id: ' ' }],
  ])('con su número y su CAE, y %s: existe y no se pudo leer', async (_name, row) => {
    const getCmp = vi.fn(async () => ({
      FEXGetCMPResult: { ...EMPTY_RESULT, FEXResultGet: { ...DEBIT_NOTE, ...row } },
    }));

    await expect(
      createGateway({ getCmp }).getVoucher({ arcaType: 20, number: 1, pointOfSale: 4 }),
    ).rejects.toMatchObject({
      code: 'ARCA_VOUCHER_QUERY_ERROR',
      exists: true,
      reason: 'existe, pero ARCLI no pudo leer sus datos',
    });
  });

  it('otro error de ARCA se informa', async () => {
    const gateway = createGateway({
      getCmp: vi.fn(async () => ({
        FEXGetCMPResult: { FEXErr: { ErrCode: 1510, ErrMsg: 'Punto de venta invalido' } },
      })),
    });

    await expect(gateway.getVoucher({ arcaType: 19, number: 1, pointOfSale: 0 })).rejects.toMatchObject({
      code: 'ARCA_EXPORT_ERROR',
      exists: false,
      message: expect.stringContaining('no se sabe si existe: 1510 Punto de venta invalido'),
      name: 'VoucherQueryError',
      reason: '1510 Punto de venta invalido',
      suggestion: expect.stringContaining('no la reintentes'),
    });
  });
});

describe('ArcaExportGateway', () => {
  it('mapea los paises de destino, ignorando codigos invalidos', async () => {
    const gateway = createGateway({
      getParamDstPais: vi.fn(async () => ({
        FEXGetPARAM_DST_paisResult: {
          ...EMPTY_RESULT,
          FEXResultGet: {
            ClsFEXResponse_DST_pais: [
              { DST_Codigo: '203', DST_Ds: 'Brasil' },
              { DST_Codigo: 'sin codigo', DST_Ds: 'Narnia' },
              { DST_Codigo: '212', DST_Ds: ' Chile ' },
            ],
          },
        },
      })),
    });

    await expect(gateway.getDestinationCountries()).resolves.toEqual([
      { code: 203, name: 'Brasil' },
      { code: 212, name: 'Chile' },
    ]);
  });

  it('acepta un solo elemento donde el WSDL promete un array', async () => {
    const gateway = createGateway({
      getParamUMed: vi.fn(async () => ({
        FEXGetPARAM_UMedResult: {
          ...EMPTY_RESULT,
          FEXResultGet: { ClsFEXResponse_UMed: { Umed_Id: 7, Umed_Ds: 'Unidad' } },
        },
      })),
    });

    await expect(gateway.getUnits()).resolves.toEqual([{ id: 7, name: 'Unidad' }]);
  });

  it('mapea incoterms, idiomas y CUIT de paises', async () => {
    const gateway = createGateway({
      getParamDstCuit: vi.fn(async () => ({
        FEXGetPARAM_DST_CUITResult: {
          ...EMPTY_RESULT,
          FEXResultGet: { ClsFEXResponse_DST_cuit: [{ DST_CUIT: 50000000016, DST_Ds: 'Brasil' }] },
        },
      })),
      getParamIdiomas: vi.fn(async () => ({
        FEXGetPARAM_IdiomasResult: {
          ...EMPTY_RESULT,
          FEXResultGet: { ClsFEXResponse_Idi: [{ Idi_Id: 1, Idi_Ds: 'Espanol' }] },
        },
      })),
      getParamIncoterms: vi.fn(async () => ({
        FEXGetPARAM_IncotermsResult: {
          ...EMPTY_RESULT,
          FEXResultGet: { ClsFEXResponse_Inc: [{ Inc_Id: 'FOB', Inc_Ds: 'Free on Board' }] },
        },
      })),
    });

    await expect(gateway.getDestinationCountryCuits()).resolves.toEqual([{ countryName: 'Brasil', cuit: 50000000016 }]);
    await expect(gateway.getLanguages()).resolves.toEqual([{ id: 1, name: 'Espanol' }]);
    await expect(gateway.getIncoterms()).resolves.toEqual([{ code: 'FOB', name: 'Free on Board' }]);
  });

  // TEST-23: como en los países, una fila sin código no entra en ninguna tabla.
  it('ignora las filas sin código en CUIT de países, incoterms, idiomas, unidades y actividades', async () => {
    const answer = (key: string, FEXResultGet: unknown) =>
      vi.fn(async () => ({ [key]: { ...EMPTY_RESULT, FEXResultGet } }));
    const gateway = createGateway({
      getParamActividades: answer('FEXGetPARAM_ActividadesResult', {
        ClsFEXResponse_ActividadTipo: [
          { Desc: 'CERO', Id: 0 },
          { Desc: 'OK', Id: 620100 },
        ],
      }),
      getParamDstCuit: answer('FEXGetPARAM_DST_CUITResult', {
        ClsFEXResponse_DST_cuit: [
          { DST_CUIT: 'x', DST_Ds: 'Sin CUIT' },
          { DST_CUIT: 50000000016, DST_Ds: '' },
          { DST_CUIT: 50000000024, DST_Ds: 'Uruguay' },
        ],
      }),
      getParamIdiomas: answer('FEXGetPARAM_IdiomasResult', {
        ClsFEXResponse_Idi: [
          { Idi_Ds: 'Sin id', Idi_Id: 'x' },
          { Idi_Ds: 'Ingles', Idi_Id: 2 },
        ],
      }),
      getParamIncoterms: answer('FEXGetPARAM_IncotermsResult', {
        ClsFEXResponse_Inc: [
          { Inc_Ds: 'Sin código', Inc_Id: '' },
          { Inc_Ds: 'Cost', Inc_Id: 'CIF' },
        ],
      }),
      getParamUMed: answer('FEXGetPARAM_UMedResult', {
        ClsFEXResponse_UMed: [
          { Umed_Ds: 'Sin id', Umed_Id: 'x' },
          { Umed_Ds: 'Kilos', Umed_Id: 1 },
        ],
      }),
    });

    await expect(gateway.getActivities()).resolves.toEqual([{ id: 620100, name: 'OK' }]);
    await expect(gateway.getDestinationCountryCuits()).resolves.toEqual([
      { countryName: 'Uruguay', cuit: 50000000024 },
    ]);
    await expect(gateway.getLanguages()).resolves.toEqual([{ id: 2, name: 'Ingles' }]);
    await expect(gateway.getIncoterms()).resolves.toEqual([{ code: 'CIF', name: 'Cost' }]);
    await expect(gateway.getUnits()).resolves.toEqual([{ id: 1, name: 'Kilos' }]);
  });

  it('lee los tipos de exportación y hasta cuándo vale cada valor', async () => {
    const answer = (key: string, FEXResultGet: unknown) =>
      vi.fn(async () => ({ [key]: { ...EMPTY_RESULT, FEXResultGet } }));
    const gateway = createGateway({
      getParamIdiomas: answer('FEXGetPARAM_IdiomasResult', {
        ClsFEXResponse_Idi: { Idi_Ds: 'Español', Idi_Id: 1, Idi_vig_hasta: 'NULL' },
      }),
      getParamIncoterms: answer('FEXGetPARAM_IncotermsResult', {
        ClsFEXResponse_Inc: [{ Inc_Ds: 'DAF', Inc_Id: 'DAF', Inc_vig_hasta: '20101231' }],
      }),
      getParamTipoExpo: answer('FEXGetPARAM_Tipo_ExpoResult', {
        ClsFEXResponse_Tex: [
          { Tex_Ds: ' Servicios ', Tex_Id: '2', Tex_vig_hasta: 'NULL' },
          { Tex_Ds: 'Viejo', Tex_Id: 3, Tex_vig_hasta: '20101231' },
          { Tex_Ds: 'Sin código', Tex_Id: null },
        ],
      }),
      getParamUMed: answer('FEXGetPARAM_UMedResult', {
        ClsFEXResponse_UMed: [{ Umed_Ds: 'Kilos', Umed_Id: 1, Umed_vig_hasta: '20101231' }],
      }),
    });

    expect(await gateway.getExportTypes()).toEqual([
      { id: 2, name: 'Servicios' },
      { id: 3, name: 'Viejo', validTo: '20101231' },
    ]);
    expect(await gateway.getIncoterms()).toEqual([{ code: 'DAF', name: 'DAF', validTo: '20101231' }]);
    expect(await gateway.getLanguages()).toEqual([{ id: 1, name: 'Español' }]);
    expect(await gateway.getUnits()).toEqual([{ id: 1, name: 'Kilos', validTo: '20101231' }]);
  });

  it('mapea la tabla de actividades de WSFEX, que trae los codigos en Desc', async () => {
    const gateway = createGateway({
      getParamActividades: vi.fn(async () => ({
        FEXGetPARAM_ActividadesResult: {
          ...EMPTY_RESULT,
          FEXResultGet: {
            ClsFEXResponse_ActividadTipo: [
              { Desc: 'SERVICIOS DE CONSULTORES EN INFORMATICA', Id: 620100, Orden: 123 },
              { Desc: 'SIN CODIGO', Id: 'x', Orden: 124 },
            ],
          },
        },
      })),
    });

    await expect(gateway.getActivities()).resolves.toEqual([
      { id: 620100, name: 'SERVICIOS DE CONSULTORES EN INFORMATICA' },
    ]);
  });

  it('traduce FEXErr a un error de ARCA con el codigo de WSFEX', async () => {
    const gateway = createGateway({
      getParamIncoterms: vi.fn(async () => ({
        FEXGetPARAM_IncotermsResult: {
          FEXErr: { ErrCode: 1501, ErrMsg: 'Servicio no autorizado' },
          FEXEvents: { EventCode: 0, EventMsg: '' },
        },
      })),
    });

    await expect(gateway.getIncoterms()).rejects.toThrow(/Servicio no autorizado/);
  });

  it('lee la tabla de monedas con su nombre', async () => {
    const gateway = createGateway({
      getParamMon: vi.fn(async () => ({
        FEXGetPARAM_MONResult: {
          ...EMPTY_RESULT,
          FEXResultGet: {
            ClsFEXResponse_Mon: [
              { Mon_Ds: 'Dólar Estadounidense', Mon_Id: 'DOL' },
              { Mon_Ds: 'Euro', Mon_Id: ' 060 ' },
              { Mon_Ds: 'Sin codigo', Mon_Id: '' },
            ],
          },
        },
      })),
    });

    await expect(gateway.getCurrencies()).resolves.toEqual([
      { code: 'DOL', name: 'Dólar Estadounidense' },
      { code: '060', name: 'Euro' },
    ]);
  });

  // ARQ-24: hasta aca, sin `Id` daba 0 y se pedia el 1. El WSDL lo hace obligatorio (minOccurs="1"), como `Cbte_nro`.
  it.each<[string, unknown, number]>([
    ['0', 0, 0],
    ['un número', 41, 41],
    ['un número como texto', '41', 41],
  ])('lee el ultimo ID de solicitud: %s', async (_name, Id, expected) => {
    const gateway = createGateway({
      getLastId: vi.fn(async () => ({ FEXGetLast_IDResult: { ...EMPTY_RESULT, FEXResultGet: { Id } } })),
    });

    await expect(gateway.getLastRequestId()).resolves.toBe(expected);
  });

  it.each<[string, Record<string, unknown> | undefined]>([
    ['sin FEXResultGet', undefined],
    ['sin Id', {}],
    ['Id vacío', { Id: '' }],
    ['Id negativo', { Id: -1 }],
    ['Id decimal', { Id: 7.5 }],
    ['Id que no es un número', { Id: 'siete' }],
  ])('%s: ARCA_EXPORT_ERROR sin errores de ARCA, antes de emitir (ARQ-24)', async (_name, resultGet) => {
    const gateway = createGateway({
      getLastId: vi.fn(async () => ({
        FEXGetLast_IDResult: { ...EMPTY_RESULT, ...(resultGet ? { FEXResultGet: resultGet } : {}) },
      })),
    });

    await expect(gateway.getLastRequestId()).rejects.toMatchObject({
      code: 'ARCA_EXPORT_ERROR',
      details: { errores: [] },
      message: 'ARCA contestó sin el último ID de solicitud de WSFEX (sin errores).',
      suggestion:
        'No se emitió nada. ARCA no informó el último ID de solicitud: puede ser un problema pasajero de ARCA; reintentá en unos minutos.',
    });
  });

  it('explica que el certificado no esta autorizado a wsfex', async () => {
    const gateway = createGateway({
      getParamDstPais: vi.fn(async () => {
        throw new Error('ns1:coe.notAuthorized: Computador no autorizado a acceder al servicio');
      }),
    });

    await expect(gateway.getDestinationCountries()).rejects.toMatchObject({
      code: 'WSFEX_SERVICE_NOT_AUTHORIZED',
      message: expect.stringMatching(/no está autorizado para el servicio wsfex/),
    });
  });

  it('pide las cotizaciones de aduana con la fecha en yyyymmdd y normaliza el dia de cada moneda', async () => {
    const getParamMonConCotizacion = vi.fn(async () => ({
      FEXGetPARAM_MON_CON_COTIZACIONResult: {
        ...EMPTY_RESULT,
        FEXResultGet: {
          ClsFEXResponse_Mon_CON_Cotizacion: [
            { Fecha_ctz: '27/10/2026', Mon_Id: 'DOL', Mon_ctz: '1174' },
            { Fecha_ctz: '27/10/2026', Mon_Id: ' PES ', Mon_ctz: '0' },
            { Fecha_ctz: '', Mon_Id: '060', Mon_ctz: '1300.5' },
          ],
        },
      },
    }));
    const gateway = createGateway({ getParamMonConCotizacion });

    // Fecha_CTZ va en yyyymmdd: con guiones ARCA contesta "El campo Fecha_CTZ ... YYYYMMDD" (2054).
    await expect(gateway.getQuotations('20261028')).resolves.toEqual([
      { code: 'DOL', date: '20261027', rate: 1174 },
      { code: '060', date: undefined, rate: 1300.5 },
    ]);
    expect(getParamMonConCotizacion).toHaveBeenCalledWith({ Fecha_CTZ: '20261028' });
  });

  it('acepta una sola moneda donde el WSDL promete un array', async () => {
    const gateway = createGateway({
      getParamMonConCotizacion: vi.fn(async () => ({
        FEXGetPARAM_MON_CON_COTIZACIONResult: {
          ...EMPTY_RESULT,
          FEXResultGet: {
            ClsFEXResponse_Mon_CON_Cotizacion: { Fecha_ctz: '27/10/2026', Mon_Id: 'DOL', Mon_ctz: '1174' },
          },
        },
      })),
    });

    await expect(gateway.getQuotations('20261028')).resolves.toEqual([{ code: 'DOL', date: '20261027', rate: 1174 }]);
  });

  // TEST-23: día y mes de un dígito, y una fila sin moneda.
  it('completa el día y el mes de un dígito e ignora una cotización sin moneda', async () => {
    const gateway = createGateway({
      getParamMonConCotizacion: vi.fn(async () => ({
        FEXGetPARAM_MON_CON_COTIZACIONResult: {
          ...EMPTY_RESULT,
          FEXResultGet: {
            ClsFEXResponse_Mon_CON_Cotizacion: [
              { Fecha_ctz: '5/1/2027', Mon_Id: 'DOL', Mon_ctz: '1180' },
              { Fecha_ctz: '5/1/2027', Mon_Id: '', Mon_ctz: '10' },
            ],
          },
        },
      })),
    });

    await expect(gateway.getQuotations('20270105')).resolves.toEqual([{ code: 'DOL', date: '20270105', rate: 1180 }]);
  });

  it('devuelve una lista vacia si ARCA no tiene cotizaciones para esa fecha', async () => {
    const gateway = createGateway({
      getParamMonConCotizacion: vi.fn(async () => ({
        FEXGetPARAM_MON_CON_COTIZACIONResult: { ...EMPTY_RESULT, FEXResultGet: {} },
      })),
    });

    await expect(gateway.getQuotations('20270105')).resolves.toEqual([]);
  });

  it('informa el error de ARCA cuando no puede consultar las cotizaciones', async () => {
    const gateway = createGateway({
      getParamMonConCotizacion: vi.fn(async () => ({
        FEXGetPARAM_MON_CON_COTIZACIONResult: {
          ...EMPTY_RESULT,
          FEXErr: {
            ErrCode: 2054,
            ErrMsg: 'El campo Fecha_CTZ es de integracion obligatoria y debe tener el siguiente formato: YYYYMMDD',
          },
        },
      })),
    });

    await expect(gateway.getQuotations('20261028')).rejects.toThrow(
      /al consultar las cotizaciones al 28\/10\/2026: El campo Fecha_CTZ/,
    );
  });

  it('manda el Cmp de authorize tal cual y devuelve la respuesta cruda, la misma', async () => {
    const output = { FEXAuthorizeResult: { FEXErr: { ErrCode: 0, ErrMsg: '' }, FEXEvents: {} } };
    const authorize = vi.fn(async () => output);
    const gateway = createGateway({ authorize });
    const payload = { Cbte_Tipo: 19, Id: 1 } as never;

    expect((await gateway.authorize(payload)).raw).toBe(output);
    expect(authorize).toHaveBeenCalledWith({ Cmp: payload });
  });
});

describe('ArcaExportGateway: ARCA_EXPORT_ERROR en cada tabla', () => {
  const FAILURE = {
    FEXErr: { ErrCode: 1000, ErrMsg: 'Error interno de la aplicacion' },
    FEXEvents: { EventCode: 0, EventMsg: '' },
  };

  it.each([
    ['getActivities', 'getParamActividades', 'FEXGetPARAM_ActividadesResult', 'las actividades'],
    ['getCurrencies', 'getParamMon', 'FEXGetPARAM_MONResult', 'las monedas'],
    ['getDestinationCountries', 'getParamDstPais', 'FEXGetPARAM_DST_paisResult', 'los países de destino'],
    ['getDestinationCountryCuits', 'getParamDstCuit', 'FEXGetPARAM_DST_CUITResult', 'los CUIT de países'],
    ['getExportTypes', 'getParamTipoExpo', 'FEXGetPARAM_Tipo_ExpoResult', 'los tipos de exportación'],
    ['getIncoterms', 'getParamIncoterms', 'FEXGetPARAM_IncotermsResult', 'los incoterms'],
    ['getLanguages', 'getParamIdiomas', 'FEXGetPARAM_IdiomasResult', 'los idiomas'],
    ['getUnits', 'getParamUMed', 'FEXGetPARAM_UMedResult', 'las unidades de medida'],
    ['getLastRequestId', 'getLastId', 'FEXGetLast_IDResult', 'el último ID de solicitud'],
  ] as const)('%s: código, mensaje y detalles.errores', async (method, sdkMethod, resultKey, operation) => {
    const gateway = createGateway({ [sdkMethod]: vi.fn(async () => ({ [resultKey]: FAILURE })) });

    await expect(gateway[method]()).rejects.toMatchObject({
      code: 'ARCA_EXPORT_ERROR',
      details: { errores: [{ codigo: 1000, mensaje: 'Error interno de la aplicacion' }] },
      message: `ARCA devolvió un error al consultar ${operation}: Error interno de la aplicacion`,
    });
  });

  it('las cotizaciones nombran la fecha consultada', async () => {
    const gateway = createGateway({
      getParamMonConCotizacion: vi.fn(async () => ({ FEXGetPARAM_MON_CON_COTIZACIONResult: FAILURE })),
    });

    await expect(gateway.getQuotations('20261028')).rejects.toMatchObject({
      code: 'ARCA_EXPORT_ERROR',
      details: { errores: [{ codigo: 1000 }] },
      message: expect.stringMatching(/al consultar las cotizaciones al 28\/10\/2026/),
    });
  });

  it('sin mensaje, el error nombra el código', async () => {
    const gateway = createGateway({
      getParamMon: vi.fn(async () => ({ FEXGetPARAM_MONResult: { FEXErr: { ErrCode: 1600 } } })),
    });

    await expect(gateway.getCurrencies()).rejects.toMatchObject({
      code: 'ARCA_EXPORT_ERROR',
      details: { errores: [{ codigo: 1600, mensaje: '' }] },
      message: 'ARCA devolvió un error al consultar las monedas: 1600',
    });
  });
});

describe('ArcaExportGateway.checkPermit', () => {
  it('manda el permiso y el destino y devuelve el Status en mayúsculas', async () => {
    const checkPermiso = vi.fn(async () => ({
      FEXCheck_PermisoResult: { ...EMPTY_RESULT, FEXResultGet: { Status: ' ok ' } },
    }));

    await expect(createGateway({ checkPermiso }).checkPermit('26001EC01000123A', 203)).resolves.toBe('OK');
    expect(checkPermiso).toHaveBeenCalledWith({ Dst_merc: 203, ID_Permiso: '26001EC01000123A' });
  });

  it('sin FEXResultGet devuelve vacío', async () => {
    const checkPermiso = vi.fn(async () => ({ FEXCheck_PermisoResult: EMPTY_RESULT }));

    await expect(createGateway({ checkPermiso }).checkPermit('X', 203)).resolves.toBe('');
  });

  it('un FEXErr se informa como error de ARCA', async () => {
    // Lo que contesto testing con un destino fuera de la tabla.
    const checkPermiso = vi.fn(async () => ({
      FEXCheck_PermisoResult: {
        FEXErr: { ErrCode: 1810, ErrMsg: 'Dst_merc: debe ser alguno de los habilitados a la fecha de autorizacion.' },
      },
    }));

    await expect(createGateway({ checkPermiso }).checkPermit('X', 9999)).rejects.toMatchObject({
      code: 'ARCA_EXPORT_ERROR',
      message: expect.stringContaining('el permiso de embarque X'),
    });
  });
});

/**
 * TUI-38, criterio 11: los puntos de venta de la E (`FEXGetPARAM_PtoVenta`), con el mismo `SalesPoint` que WSFE. WSFEX
 * no informa el tipo de emisión: el adaptador decide cuál poner, así que acá solo se pide que sea un texto.
 */
describe('ArcaExportGateway.getSalesPoints (TUI-38)', () => {
  type WithSalesPoints = ArcaExportGateway & { getSalesPoints?: () => Promise<SalesPoint[]> };

  /** El método nuevo, o un error de aserción si todavía no existe. */
  function salesPointsOf(service: Record<string, unknown>): Promise<SalesPoint[]> {
    const gateway: WithSalesPoints = createGateway(service);

    expect(typeof gateway.getSalesPoints).toBe('function');

    return (gateway.getSalesPoints as () => Promise<SalesPoint[]>).call(gateway);
  }

  const answering = (result: Record<string, unknown>) =>
    vi.fn(async () => ({ FEXGetPARAM_PtoVentaResult: { ...EMPTY_RESULT, ...result } }));

  it('mapea habilitado, bloqueado y de baja; "NULL" no es fecha de baja', async () => {
    const getParamPtoVenta = answering({
      FEXResultGet: {
        ClsFEXResponse_PtoVenta: [
          { Pve_Bloqueado: 'N', Pve_FchBaja: 'NULL', Pve_Nro: 4 },
          { Pve_Bloqueado: 'S', Pve_FchBaja: 'NULL', Pve_Nro: 8 },
          { Pve_Bloqueado: 'N', Pve_FchBaja: '20250301', Pve_Nro: 9 },
        ],
      },
    });

    const points = await salesPointsOf({ getParamPtoVenta });

    expect(getParamPtoVenta).toHaveBeenCalledWith({});
    expect(points).toEqual([
      { blocked: false, closedOn: undefined, number: 4 },
      { blocked: true, closedOn: undefined, number: 8 },
      { blocked: false, closedOn: '20250301', number: 9 },
    ]);
  });

  it('un solo punto de venta viene sin array (SOAP) y es una fila', async () => {
    const getParamPtoVenta = answering({
      FEXResultGet: { ClsFEXResponse_PtoVenta: { Pve_Bloqueado: 'N', Pve_FchBaja: 'NULL', Pve_Nro: '4' } },
    });

    await expect(salesPointsOf({ getParamPtoVenta })).resolves.toMatchObject([{ blocked: false, number: 4 }]);
  });

  it('va sin tipo de emisión, que WSFEX no informa', async () => {
    const getParamPtoVenta = answering({
      FEXResultGet: { ClsFEXResponse_PtoVenta: [{ Pve_Bloqueado: 'N', Pve_FchBaja: 'NULL', Pve_Nro: 4 }] },
    });
    const [point] = await salesPointsOf({ getParamPtoVenta });

    expect(point).toEqual({ blocked: false, number: 4 });
    expect(point).not.toHaveProperty('emissionType');
  });

  it('descarta filas sin número válido', async () => {
    const getParamPtoVenta = answering({
      FEXResultGet: {
        ClsFEXResponse_PtoVenta: [
          { Pve_Bloqueado: 'N', Pve_FchBaja: 'NULL', Pve_Nro: 0 },
          { Pve_Bloqueado: 'N', Pve_FchBaja: 'NULL' },
          { Pve_Bloqueado: 'N', Pve_FchBaja: 'NULL', Pve_Nro: 'x' },
          { Pve_Bloqueado: 'N', Pve_FchBaja: 'NULL', Pve_Nro: 5 },
        ],
      },
    });

    await expect(salesPointsOf({ getParamPtoVenta })).resolves.toMatchObject([{ number: 5 }]);
  });

  it.each([
    ['sin FEXResultGet', {}],
    ['FEXResultGet vacío', { FEXResultGet: null }],
    ['sin filas', { FEXResultGet: { ClsFEXResponse_PtoVenta: [] } }],
  ])('%s es una lista vacía, no un error', async (_name, result) => {
    await expect(salesPointsOf({ getParamPtoVenta: answering(result) })).resolves.toEqual([]);
  });

  it('un FEXErr se informa como error de ARCA', async () => {
    const getParamPtoVenta = vi.fn(async () => ({
      FEXGetPARAM_PtoVentaResult: { FEXErr: { ErrCode: 1000, ErrMsg: 'Error interno' } },
    }));

    await expect(salesPointsOf({ getParamPtoVenta })).rejects.toMatchObject({
      code: expect.stringMatching(/^ARCA_(EXPORT|PARAMETERS)_ERROR$/),
      message: expect.stringContaining('Error interno'),
    });
  });

  it('sin autorización a wsfex lo explica, como las otras tablas', async () => {
    const getParamPtoVenta = vi.fn(async () => {
      throw new Error('ns1:coe.notAuthorized: Computador no autorizado a acceder al servicio');
    });

    await expect(salesPointsOf({ getParamPtoVenta })).rejects.toMatchObject({ code: 'WSFEX_SERVICE_NOT_AUTHORIZED' });
  });
});
