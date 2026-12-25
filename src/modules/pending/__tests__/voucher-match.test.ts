import { describe, expect, it } from 'vitest';

import { matchVoucher, type VoucherMatch } from '../voucher-match';

import {
  EXPORT_CASES,
  exportRequest,
  exportRow,
  matchExport,
  matchWsfe,
  readExport,
  type Row,
  WSFE_CASES,
  wsfeRequest,
  wsfeRow,
} from './voucher-match.fixtures';

const outcome = (expected: VoucherMatch['outcome'], ...differences: VoucherMatch['differences']) =>
  expect.objectContaining({ differences, notCompared: [], outcome: expected });

/** Una solicitud de cada familia de WSFE. */
const WSFE_FAMILIES = ['fa', 'fb-dni-alicuota', 'fc', 'fcea', 'nca-asociado', 'ndb-periodo', 'ncea', 'ra', 'rb', 'rc'];

describe('matchVoucher en A, B, C, FCE, notas y recibos', () => {
  it.each(WSFE_CASES)('la misma solicitud es propia: %s', async (name) => {
    expect(await matchWsfe(wsfeRequest(name))).toEqual(outcome('propio'));
  });

  describe.each(WSFE_FAMILIES)('%s', (name) => {
    const sent = wsfeRequest(name);
    const against = (changes: object) => matchWsfe(sent, { ...wsfeRow(sent), ...changes });

    it('es otro si difiere el documento, el total o la moneda', async () => {
      expect(await against({ DocNro: 20333333334 })).toEqual(outcome('otro', 'receiver'));
      expect(await against({ DocTipo: 86 })).toEqual(outcome('otro', 'receiver'));
      expect(await against({ ImpTotal: sent.ImpTotal + 0.01 })).toEqual(outcome('otro', 'total'));
      expect(await against({ MonId: '060' })).toEqual(outcome('otro', 'currency'));
    });

    it.each([
      ['la fecha', { CbteFch: '20261107' }, 'date'],
      ['el concepto', { Concepto: 3 }, 'concept'],
      ['el neto', { ImpNeto: 1 }, 'netAmount'],
      ['el IVA', { ImpIVA: 1 }, 'ivaAmount'],
      ['el exento', { ImpOpEx: 1 }, 'exemptAmount'],
      ['el no gravado', { ImpTotConc: 1 }, 'untaxedAmount'],
      ['los tributos', { ImpTrib: 1 }, 'taxesAmount'],
      ['la cotización', { MonCotiz: 2 }, 'exchangeRate'],
      ['la misma moneda', { CanMisMonExt: 'S' }, 'sameCurrency'],
      ['la condición de IVA', { CondicionIVAReceptorId: 15 }, 'receiverIvaCondition'],
      ['el período de servicio', { FchServDesde: '20260901' }, 'servicePeriod'],
      ['el vencimiento del pago', { FchVtoPago: '20270101' }, 'paymentDueDate'],
      ['una alícuota', { Iva: { AlicIva: { BaseImp: 1, Id: 4, Importe: 1 } } }, 'ivaAliquots'],
      ['el asociado', { CbtesAsoc: { CbteAsoc: { Nro: 99, PtoVta: 3, Tipo: 1 } } }, 'associatedVouchers'],
      ['el período asociado', { PeriodoAsoc: { FchDesde: '20260101', FchHasta: '20260131' } }, 'associatedPeriod'],
      ['un opcional', { Opcionales: { Opcional: { Id: '27', Valor: 'ADC' } } }, 'optionals'],
    ] as const)('es dudoso si solo difiere %s', async (_label, changes, field) => {
      expect(await against(changes)).toEqual(outcome('dudoso', field));
    });
  });

  it('con algo principal distinto es otro aunque difiera también lo demás, y dice todo lo que difiere', async () => {
    const sent = wsfeRequest('fa');

    expect(await matchWsfe(sent, { ...wsfeRow(sent), CbteFch: '20261107', ImpTotal: 5 })).toEqual(
      outcome('otro', 'total', 'date'),
    );
  });

  it('consumidor final sin identificar con el mismo importe y fecha es propio, y lo marca', async () => {
    const sent = wsfeRequest('fb-consumidor-final');

    expect(await matchWsfe(sent)).toMatchObject({ outcome: 'propio', unidentifiedReceiver: true });
    expect(await matchWsfe(sent, { ...wsfeRow(sent), CbteFch: '20261107' })).toMatchObject({
      outcome: 'dudoso',
      unidentifiedReceiver: true,
    });
    expect(await matchWsfe(sent, { ...wsfeRow(sent), ImpTotal: 1 })).toMatchObject({
      outcome: 'otro',
      unidentifiedReceiver: false,
    });
    expect(await matchWsfe(wsfeRequest('fb-dni-alicuota'))).toMatchObject({ unidentifiedReceiver: false });
  });

  describe('lo que ARCA no informa no es una diferencia', () => {
    const without = (name: string, ...keys: string[]) => {
      const sent = wsfeRequest(name);
      const row = wsfeRow(sent);

      return matchWsfe(sent, Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key))));
    };

    it.each([
      ['el documento', ['DocNro', 'DocTipo'], 'receiver'],
      ['el número de documento', ['DocNro'], 'receiver'],
      ['el total', ['ImpTotal'], 'total'],
      ['la moneda', ['MonId'], 'currency'],
    ] as const)('sin %s no se puede decir que es propio ni que es otro: dudoso', async (_label, keys, field) => {
      expect(await without('fa', ...keys)).toEqual({
        differences: [],
        notCompared: [field],
        outcome: 'dudoso',
        unidentifiedReceiver: false,
      });
    });

    it('sin un dato secundario es propio, y dice qué no se comparó', async () => {
      const secondary = [
        'Concepto',
        'CondicionIVAReceptorId',
        'FchServDesde',
        'FchVtoPago',
        'ImpIVA',
        'ImpNeto',
        'ImpOpEx',
        'ImpTotConc',
        'ImpTrib',
        'Iva',
        'MonCotiz',
        'Opcionales',
      ];

      expect(await without('fcea', ...secondary)).toEqual({
        differences: [],
        notCompared: [
          'concept',
          'netAmount',
          'ivaAmount',
          'exemptAmount',
          'untaxedAmount',
          'taxesAmount',
          'exchangeRate',
          'receiverIvaCondition',
          'servicePeriod',
          'paymentDueDate',
          'ivaAliquots',
          'optionals',
        ],
        outcome: 'propio',
        unidentifiedReceiver: false,
      });
      expect(await without('nca-asociado', 'CbtesAsoc')).toMatchObject({
        notCompared: ['associatedVouchers'],
        outcome: 'propio',
      });
      expect(await without('ndb-periodo', 'PeriodoAsoc')).toMatchObject({
        notCompared: ['associatedPeriod'],
        outcome: 'propio',
      });
      expect(await without('fc-misma-moneda', 'CanMisMonExt')).toMatchObject({
        notCompared: ['sameCurrency'],
        outcome: 'propio',
      });
    });

    it('un documento que sí vino distinto alcanza para que sea otro, aunque falte su tipo', async () => {
      const sent = wsfeRequest('fa');

      expect(await matchWsfe(sent, { ...wsfeRow(sent), DocNro: 20333333334, DocTipo: undefined })).toEqual(
        outcome('otro', 'receiver'),
      );
    });

    it('consumidor final sin identificar que ARCA sí informó no es lo mismo que sin informar', async () => {
      const sent = wsfeRequest('fa');

      expect(await matchWsfe(sent, { ...wsfeRow(sent), DocNro: 0, DocTipo: 99 })).toEqual(outcome('otro', 'receiver'));
    });
  });

  it('tolera las formas en que contesta ARCA', async () => {
    const products = wsfeRequest('fc-productos');

    // Fechas y listas que no se mandaron, vacías; importes y códigos como texto y con otros decimales.
    expect(
      await matchWsfe(products, {
        ...wsfeRow(products),
        CbtesAsoc: { CbteAsoc: [] },
        Concepto: '1',
        DocNro: '0',
        DocTipo: '99',
        FchServDesde: '',
        FchServHasta: '00000000',
        FchVtoPago: 'NULL',
        ImpNeto: '1000.500',
        ImpTotal: '1000.50',
        Iva: null,
        MonCotiz: '1.000000',
        MonId: ' pes ',
        Opcionales: '',
      }),
    ).toEqual(outcome('propio'));
  });

  it('las alícuotas valen en cualquier orden', async () => {
    const base = wsfeRequest('fa');
    const Iva = [
      { BaseImp: 100, Id: 5, Importe: 21 },
      { BaseImp: 200, Id: 4, Importe: 21 },
    ];
    const sent = { ...base, Iva };

    expect(
      await matchWsfe(sent, {
        ...wsfeRow(sent),
        Iva: {
          AlicIva: [
            { BaseImp: '200.00', Id: '4', Importe: '21.00' },
            { BaseImp: 100, Id: 5, Importe: 21 },
          ],
        },
      }),
    ).toEqual(outcome('propio'));
  });

  it('el asociado vale sin CUIT o sin fecha; con un CUIT o una fecha distintos, es dudoso', async () => {
    const sent = wsfeRequest('ncc-asociado-con-fecha');
    const against = (associated: object) =>
      matchWsfe(sent, { ...wsfeRow(sent), CbtesAsoc: { CbteAsoc: { Nro: '12', PtoVta: 3, Tipo: 11, ...associated } } });

    expect(await against({})).toEqual(outcome('propio'));
    expect(await against({ CbteFch: '', Cuit: '0' })).toEqual(outcome('propio'));
    expect(await against({ CbteFch: '20261101', Cuit: 20123456786 })).toEqual(outcome('propio'));
    expect(await against({ CbteFch: '20261102' })).toEqual(outcome('dudoso', 'associatedVouchers'));
    expect(await against({ Cuit: '30709965812' })).toEqual(outcome('dudoso', 'associatedVouchers'));
  });
});

describe('matchVoucher en la E', () => {
  it.each(EXPORT_CASES)('la misma solicitud es propia: %s', async (name) => {
    expect(await matchExport(exportRequest(name))).toEqual({
      differences: [],
      notCompared: [],
      outcome: 'propio',
      unidentifiedReceiver: false,
    });
  });

  describe.each(['fe', 'fe-bienes-permisos', 'nce', 'nde'])('%s', (name) => {
    const sent = exportRequest(name);
    const against = (changes: object) => matchExport(sent, { ...exportRow(sent), ...changes });

    it.each([
      ['el país', { Dst_cmp: 203 }, 'country'],
      ['el total', { Imp_total: 1 }, 'total'],
      ['la moneda', { Moneda_Id: '060' }, 'currency'],
    ] as const)('es otro si difiere %s', async (_label, changes, field) => {
      expect(await against(changes)).toEqual(outcome('otro', field));
    });

    it.each([
      ['la fecha', { Fecha_cbte: '20261107' }, 'date'],
      ['la cotización', { Moneda_ctz: 2 }, 'exchangeRate'],
      ['la misma moneda', { CanMisMonExt: 'S' }, 'sameCurrency'],
      ['el tipo de exportación', { Tipo_expo: 4 }, 'exportType'],
      ['el domicilio', { Domicilio_cliente: 'Otro' }, 'clientAddress'],
      ['el ID impositivo', { Id_impositivo: 'X' }, 'clientTaxId'],
      ['el CUIT del país', { Cuit_pais_cliente: 1 }, 'clientCountryCuit'],
      ['el incoterm', { Incoterms: 'CIF' }, 'incoterm'],
      ['la forma de pago', { Forma_pago: 'Cheque' }, 'paymentTerms'],
      ['el idioma', { Idioma_cbte: 2 }, 'language'],
      ['la actividad', { Actividades: { Actividad: { Id: 1 } } }, 'activities'],
      ['el permiso', { Permisos: { Permiso: { Dst_merc: 212, Id_permiso: 'X' } } }, 'permits'],
      [
        'el asociado',
        { Cmps_asoc: { Cmp_asoc: { Cbte_nro: 9, Cbte_punto_vta: 3, Cbte_tipo: 19 } } },
        'associatedVouchers',
      ],
      ['un ítem', { Items: { Item: { Pro_ds: 'Otro', Pro_precio_uni: 1, Pro_qty: 1 } } }, 'items'],
    ] as const)('es dudoso si solo difiere %s', async (_label, changes, field) => {
      expect(await against(changes)).toEqual(outcome('dudoso', field));
    });
  });

  describe('el cliente y el Id de solicitud son indicios: uno solo no alcanza para que sea otro', () => {
    const sent = exportRequest('fe');
    const against = (changes: object) => matchExport(sent, { ...exportRow(sent), ...changes });

    it('con el nombre alterado y el mismo Id es dudoso', async () => {
      expect(await against({ Cliente: 'ACME &amp; LLC' })).toEqual(outcome('dudoso', 'client'));
    });

    describe('las letras que ARCA cambia por ¿ (testing, 22/12/2026)', () => {
      const [item] = sent.Items.Item;
      const written = {
        ...sent,
        Cliente: 'Łódź Жук 🙂',
        Domicilio_cliente: 'ul. Świętego 5',
        Forma_pago: 'Akredytywa ł',
        Id_impositivo: 'PLŁ1',
        Items: { Item: [{ ...item!, Pro_codigo: 'Ż1', Pro_ds: 'Usługa' }] },
      };
      const stored = {
        ...exportRow(written),
        Cliente: '¿ód¿ ¿¿¿ ¿¿',
        Domicilio_cliente: 'ul. ¿wi¿tego 5',
        Forma_pago: 'Akredytywa ¿',
        Id_impositivo: 'PL¿1',
        Items: { Item: [{ ...item!, Pro_codigo: '¿1', Pro_ds: 'Us¿uga' }] },
      };

      it('es propia si lo demás coincide', async () => {
        expect(await matchExport(written, stored)).toEqual(outcome('propio'));
      });

      it.each([
        ['otra letra del nombre', { Cliente: '¿ód¿ ¿¿¿ ¿' }, 'client'],
        ['un ¿ en una letra que ARCA sí guarda', { Domicilio_cliente: 'ul. ¿wi¿tego ¿' }, 'clientAddress'],
        ['el ítem', { Items: { Item: [{ ...item!, Pro_codigo: '¿1', Pro_ds: 'Us¿ugi' }] } }, 'items'],
        ['la fecha', { Fecha_cbte: '20261107' }, 'date'],
      ] as const)('es dudosa si además difiere %s', async (_name, changes, field) => {
        expect(await matchExport(written, { ...stored, ...changes })).toEqual(outcome('dudoso', field));
      });

      describe('con un nombre del que ARCA no guardó ninguna letra', () => {
        const onlyLost = { ...written, Cliente: 'Жук 株式会社' };
        const row = { ...stored, Cliente: '¿¿¿ ¿¿¿¿' };

        it('es propia con el mismo Id de solicitud', async () => {
          expect(await matchExport(onlyLost, row)).toEqual(outcome('propio'));
        });

        it('es dudosa si ARCA no informa el Id: puede ser de otro cliente', async () => {
          expect(await matchExport(onlyLost, { ...row, Id: 0 })).toEqual({
            differences: [],
            notCompared: ['requestId', 'client'],
            outcome: 'dudoso',
            unidentifiedReceiver: false,
          });
        });

        it('es dudosa con otro Id', async () => {
          expect((await matchExport(onlyLost, { ...row, Id: written.Id + 1 })).outcome).toBe('dudoso');
        });
      });

      it('sin Id informado es propia si del nombre quedó alguna letra', async () => {
        expect(await matchExport(written, { ...stored, Id: 0 })).toMatchObject({ outcome: 'propio' });
      });
    });

    it('con el nombre alterado y sin Id informado es dudoso', async () => {
      expect(await against({ Cliente: 'ACME ?LC', Id: 0 })).toEqual({
        differences: ['client'],
        notCompared: ['requestId'],
        outcome: 'dudoso',
        unidentifiedReceiver: false,
      });
    });

    it('con otro Id es dudoso, también si difiere algo secundario', async () => {
      expect(await against({ Id: 43 })).toEqual(outcome('dudoso', 'requestId'));
      expect(await against({ Fecha_cbte: '20261107', Id: 43 })).toEqual(outcome('dudoso', 'requestId', 'date'));
    });

    it('con otro Id y otro cliente es otro', async () => {
      expect(await against({ Cliente: 'Otro SA', Id: 43 })).toEqual(outcome('otro', 'requestId', 'client'));
    });

    it('si se mandó más de una vez, otro Id no es indicio de que sea de otro', async () => {
      const arca = (changes: Row) => readExport(sent, { ...exportRow(sent), ...changes });
      const resent = { previousId: 42 };
      const match = async (changes: Row, how: { readonly previousId?: number } = resent) =>
        matchVoucher({ arca: await arca(changes), resent: how, sent: { ...sent, Id: 50 }, service: 'wsfex' });

      expect(await match({ Id: 42 })).toMatchObject({ differences: [], outcome: 'propio' });
      expect(await match({ Cliente: 'Otro SA', Id: 42 })).toMatchObject({ outcome: 'dudoso' });
      expect(await match({ Cliente: 'Otro SA', Id: 43 })).toMatchObject({ outcome: 'dudoso' });
      expect(await match({ Id: 42 }, {})).toMatchObject({ differences: ['requestId'], outcome: 'dudoso' });
      expect(await match({ Id: 42, Imp_total: 1 })).toMatchObject({ outcome: 'otro' });
    });

    it('con el mismo Id y otro total es otro', async () => {
      expect(await against({ Id: sent.Id, Imp_total: 1 })).toEqual(outcome('otro', 'total'));
    });
  });

  it('sin el Id de solicitud se compara por contenido, y lo dice', async () => {
    const sent = exportRequest('fe');

    for (const Id of [undefined, 0, '']) {
      expect(await matchExport(sent, { ...exportRow(sent), Id })).toMatchObject({
        differences: [],
        notCompared: ['requestId'],
        outcome: 'propio',
      });
    }

    expect(await matchExport(sent, { ...exportRow(sent), Fecha_cbte: '20261107', Id: 0 })).toMatchObject({
      outcome: 'dudoso',
    });
  });

  it.each([
    ['el cliente', 'Cliente', '', 'client'],
    ['el país', 'Dst_cmp', 0, 'country'],
    ['el total', 'Imp_total', undefined, 'total'],
  ] as const)('sin %s es dudoso, nunca otro', async (_label, key, value, field) => {
    const sent = exportRequest('fe');

    expect(await matchExport(sent, { ...exportRow(sent), [key]: value })).toMatchObject({
      differences: [],
      notCompared: [field],
      outcome: 'dudoso',
    });
  });

  it('sin los datos secundarios es propio, y dice qué no se comparó', async () => {
    const sent = exportRequest('nce');

    expect(
      await matchExport(sent, {
        ...exportRow(sent),
        Actividades: undefined,
        Cmps_asoc: null,
        Domicilio_cliente: '',
        Fecha_cbte: '',
        Items: undefined,
        Moneda_ctz: 0,
      }),
    ).toEqual({
      differences: [],
      notCompared: ['date', 'exchangeRate', 'clientAddress', 'activities', 'associatedVouchers', 'items'],
      outcome: 'propio',
      unidentifiedReceiver: false,
    });
  });

  it('tolera números como texto, otros decimales, mayúsculas y espacios', async () => {
    const sent = exportRequest('fe-otros-completa');
    const [first, second] = sent.Items.Item;

    expect(
      await matchExport(sent, {
        ...exportRow(sent),
        Cliente: ' Acme  LLC',
        Dst_cmp: '212',
        Id: '77',
        Imp_total: '1500.000',
        Items: {
          Item: [
            { ...second, Pro_ds: 'CAPACITACION' },
            { ...first, Pro_precio_uni: '500.0000' },
          ],
        },
        Moneda_ctz: '1450.250000',
      }),
    ).toEqual(outcome('propio'));
  });
});
