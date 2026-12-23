import { describe, expect, it } from 'vitest';

import { fakeExportGateway } from '../../../testing/arca-gateways';
import { memoryVoucherRecordStore, storedRecord } from '../../../testing/voucher-record-stores';
import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND, EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { arcliConfigSchema } from '../../config/config.schemas';
import { exportResult } from '../../vouchers/__tests__/voucher-record.fixtures';
import { recordFromExportEmission, recordFromExportIssuedVoucher } from '../../vouchers/voucher-record.mapping';
import type { StoredVoucherRecord, VoucherRecordStore } from '../../vouchers/voucher-record-store';
import { previewExport } from '../export.emission';
import type { ExportIssuedVoucher, ExportVoucherInput } from '../export.types';

/*
 * WSFEX guarda los textos en Latin-1 y cambia por `¿` lo demás sin avisar (testing, 22/12/2026): los signos con un
 * equivalente exacto se cambian antes de mandar, las otras letras se avisan y la nota toma los textos guardados.
 */

const SAVED_AT = '2026-12-22T15:00:00.000Z';
const CAE = '76443017205075';

/** La factura como la devuelve ARCA: se mandó "Łódź O’Neill". */
const FROM_ARCA: ExportIssuedVoucher = {
  activities: [],
  arcaType: 19,
  cae: CAE,
  clientAddress: 'ul. ¿wi¿tego 5',
  clientCountryCuit: 55000002126,
  clientName: '¿ód¿ O¿Neill',
  clientTaxId: 'PL-1',
  currencyCode: 'PES',
  date: '20261220',
  destinationCountry: 212,
  exchangeRate: 1,
  exportType: 2,
  items: [{ description: 'Us¿uga', discount: 0, quantity: 1, total: 1500, unit: 7, unitPrice: 1500 }],
  language: 1,
  number: 12,
  paymentTerms: 'Transferencia Internacional',
  pointOfSale: 3,
  result: 'A',
  total: 1500,
};

/** La misma, guardada al emitirla con una versión que mandaba el apóstrofo tipográfico. */
function emitted(cae = CAE): StoredVoucherRecord {
  const { payload, response } = exportResult();

  return storedRecord(
    recordFromExportEmission(
      exportResult(
        {
          Cbte_nro: 12,
          Cliente: 'Łódź O’Neill',
          Domicilio_cliente: 'ul. Świętego 5',
          Id_impositivo: 'PL-1',
          Items: { Item: [{ ...payload.Items.Item[0]!, Pro_ds: 'Usługa', Pro_total_item: 1500 }] },
          Punto_vta: 3,
        },
        { response: { ...response, arcaNumber: 12, cae } },
      ),
    ),
    SAVED_AT,
  );
}

const INVOICE: ExportVoucherInput = {
  amount: 1500,
  clientAddress: '123 Main St',
  clientName: 'ACME LLC',
  currencyCode: 'PES',
  destinationCountry: '212',
  emit: false,
  voucherKind: EXPORT_VOUCHER_KIND,
};
const NOTE: ExportVoucherInput = {
  amount: 500,
  associatedVoucher: { number: 12 },
  emit: false,
  voucherDate: '22/12/2026',
};
const NOTES = [
  ['nce', { ...NOTE, voucherKind: EXPORT_CREDIT_NOTE_KIND }],
  ['nde', { ...NOTE, voucherKind: EXPORT_DEBIT_NOTE_KIND }],
] as const;

async function preview(
  input: ExportVoucherInput,
  {
    fromArca = FROM_ARCA,
    ...options
  }: {
    readonly fromArca?: ExportIssuedVoucher;
    readonly namesOptions?: boolean;
    readonly records?: VoucherRecordStore;
  } = {},
) {
  const { resolved, warnings } = await previewExport({
    clock: { now: () => new Date('2026-12-22T15:00:00.000Z') },
    gateway: fakeExportGateway({ getVoucher: async () => fromArca }),
    input,
    runtime: {
      config: arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 3 }),
      cuit: 20111111112,
      environment: 'testing',
    },
    ...options,
  });

  return { payload: resolved.payload, warnings: warnings.filter((warning) => warning.includes('¿')) };
}

const TEXTS = {
  clientAddress: '5–7 O’Connell St',
  clientName: 'O’Neill',
  clientTaxId: 'IE‑1',
  commercialObservations: 'Ref. “A”',
  items: [{ code: 'A–1', description: 'Caño 12″', quantity: 1, unitPrice: 1500 }],
  observations: 'x\u2009y',
  paymentTerms: 'Net 30 – wire',
};
const SENT = {
  Cliente: "O'Neill",
  Domicilio_cliente: "5-7 O'Connell St",
  Forma_pago: 'Net 30 - wire',
  Id_impositivo: 'IE-1',
  Items: { Item: [expect.objectContaining({ Pro_codigo: 'A-1', Pro_ds: 'Caño 12"' })] },
  Obs: 'x y',
  Obs_comerciales: 'Ref. "A"',
};

describe('lo que se manda a ARCA', () => {
  it.each([
    ['fe', { ...INVOICE, ...TEXTS }],
    ['nce', { ...NOTES[0][1], ...TEXTS, amount: 1500 }],
    ['nde', { ...NOTES[1][1], ...TEXTS, amount: 1500 }],
  ] as const)(
    '%s: los signos con equivalente exacto se cambian en todos los textos, sin aviso',
    async (_kind, input) => {
      const { payload, warnings } = await preview(input);

      expect(payload).toMatchObject(SENT);
      expect(warnings).toEqual([]);
    },
  );

  it('la descripción de la forma rápida y la del incoterm, también', async () => {
    const { payload } = await preview({
      ...INVOICE,
      description: 'Children’s books',
      exportType: 1,
      incoterm: 'FOB',
      incotermDescription: 'Port d’Oran',
    });

    expect(payload).toMatchObject({ Incoterms_Ds: "Port d'Oran", Items: { Item: [{ Pro_ds: "Children's books" }] } });
  });

  it('tildes, eñe, ü, ° y & van igual; una tilde suelta (NFD), compuesta', async () => {
    const latin1 = 'Muñoz & Pérez Güiraldes 5°';

    expect((await preview({ ...INVOICE, clientName: latin1 })).payload.Cliente).toBe(latin1);
    expect((await preview({ ...INVOICE, clientName: latin1.normalize('NFD') })).payload.Cliente).toBe(latin1);
  });

  it('el largo se mide sobre lo que se manda', async () => {
    const name = `${'n\u0303'.repeat(199)}\u200bx`;

    expect((await preview({ ...INVOICE, clientName: name })).payload.Cliente).toBe(`${'ñ'.repeat(199)}x`);
    await expect(preview({ ...INVOICE, clientName: `${name}xx` })).rejects.toThrow('tiene 202');
  });

  it('un nombre que solo tiene espacios de ancho cero falta', async () => {
    await expect(preview({ ...INVOICE, clientName: '\u200b' })).rejects.toThrow('Falta el nombre del cliente');
  });
});

describe('las letras que ARCA no guarda', () => {
  it('un solo aviso con cada letra y su dato; la solicitud conserva las originales', async () => {
    const { payload, warnings } = await preview({
      ...INVOICE,
      clientName: 'Łódź O’Neill',
      items: [
        { description: 'Flete', quantity: 1, unitPrice: 500 },
        { description: 'Costo € …', quantity: 1, unitPrice: 1000 },
      ],
    });

    expect(payload.Cliente).toBe("Łódź O'Neill");
    expect(warnings).toEqual([
      'ARCA no guarda algunas letras y las cambia por "¿": "Ł" y "ź" en el nombre del receptor; "€" y "…" en la descripción del ítem 2. Se puede emitir igual; si no querés que cambien, escribilas de otra forma.',
    ]);
  });

  it('de un texto largo en otro alfabeto nombra las primeras', async () => {
    const { warnings } = await preview({ ...INVOICE, observations: 'абвгдежзийклм' });

    expect(warnings[0]).toContain('"и", "й" y 3 más en las observaciones');
  });

  it('un ¿ escrito no avisa', async () => {
    expect((await preview({ ...INVOICE, observations: '¿Dudas? Escribinos.' })).warnings).toEqual([]);
  });
});

describe.each(NOTES)('%s: los textos que toma del asociado', (_kind, input) => {
  it('salen de lo guardado, con los signos cambiados, y solo se avisa por sus letras', async () => {
    const { payload, warnings } = await preview(input, { records: memoryVoucherRecordStore([emitted()]) });

    expect(payload).toMatchObject({ Cliente: "Łódź O'Neill", Domicilio_cliente: 'ul. Świętego 5' });
    expect(warnings).toEqual([expect.stringMatching(/^ARCA no guarda algunas letras/)]);
  });

  it.each([
    ['sin base', undefined],
    ['sin guardar', memoryVoucherRecordStore()],
    ['con otro CAE en ese número', memoryVoucherRecordStore([emitted('76443017205076')])],
    ['con la base ilegible', memoryVoucherRecordStore([], { findByNumber: new Error('rota') })],
    [
      'con un registro que no se puede convertir',
      memoryVoucherRecordStore([{ ...emitted(), fecha: undefined } as unknown as StoredVoucherRecord]),
    ],
    [
      'guardada desde ARCA',
      memoryVoucherRecordStore([
        storedRecord(recordFromExportIssuedVoucher(FROM_ARCA, { puntoVenta: 3, tipo: 19 }), SAVED_AT),
      ]),
    ],
  ])('%s, van los de ARCA y avisa con la opción de cada uno', async (_name, records) => {
    const { payload, warnings } = await preview(input, { records });

    expect(payload).toMatchObject({ Cliente: '¿ód¿ O¿Neill', Domicilio_cliente: 'ul. ¿wi¿tego 5' });
    expect(warnings).toEqual([
      'La nota toma de la factura de exportación E 00003-00000012 el nombre del receptor ("¿ód¿ O¿Neill") y el domicilio del receptor ("ul. ¿wi¿tego 5"): ARCA puede haber cambiado letras por "¿". Si falta alguna, pasá el texto correcto con `--receptor-nombre` o `--receptor-domicilio`.',
    ]);
  });

  it('en el asistente no nombra opciones y mira también los ítems copiados', async () => {
    const items = [{ description: 'Us¿uga', quantity: 1, unitPrice: 500 }];
    const { warnings } = await preview({ ...input, items }, { namesOptions: false });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('y la descripción del ítem ("Us¿uga")');
    expect(warnings[0]).toContain('Fijate si falta alguna antes de emitir.');
    expect(warnings[0]).not.toContain('--');
  });

  it.each([
    ['sin la factura guardada', undefined, 'ul. ¿wi¿tego 5'],
    ['con la factura guardada', memoryVoucherRecordStore([emitted()]), 'ul. Świętego 5'],
  ])(
    'con el nombre corregido conserva el domicilio y el ID impositivo, y no avisa por el nombre: %s',
    async (_name, records, address) => {
      const { payload, warnings } = await preview({ ...input, clientName: "Lodz O'Neill" }, { records });

      // "Lodz" no es "¿ód¿" letra por letra, pero se comparan sin tildes.
      expect(payload).toMatchObject({ Cliente: "Lodz O'Neill", Domicilio_cliente: address, Id_impositivo: 'PL-1' });
      expect(warnings).toEqual([expect.not.stringMatching(/--receptor-nombre|nombre del receptor/)]);
    },
  );

  it.each([
    ['sin la factura guardada', undefined],
    ['con la factura guardada', memoryVoucherRecordStore([emitted()])],
  ])('con otro cliente no hereda su domicilio: %s', async (_name, records) => {
    await expect(preview({ ...input, clientName: 'Otro SA' }, { records })).rejects.toThrow('Falta el domicilio');
  });

  it.each(['¿¿¿¿', '¿¿ ¿¿¿'])(
    'un nombre que ARCA devolvió como "%s" no es el de cualquiera del mismo largo',
    async (name) => {
      const fromArca = { ...FROM_ARCA, clientName: name };
      const written = { ...input, clientName: name.length === 4 ? 'ACME' : 'AB CDE' };

      await expect(preview(written, { fromArca })).rejects.toThrow('Falta el domicilio');
      // Sin escribir el nombre, es el mismo cliente.
      expect((await preview(input, { fromArca })).payload).toMatchObject({ Cliente: name, Id_impositivo: 'PL-1' });
    },
  );
});
