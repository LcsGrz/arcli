import { describe, expect, it } from 'vitest';

import { amountToWords, formatMoney } from '../format.js';
import { buildArcaQrUrl } from '../index.js';
import { qrMatrix } from '../qr.js';
import type { InvoicePdfData } from '../types.js';

import { generateAndRecord, pageCount } from './recorder.js';

/** Generar un PDF tarda décimas de segundo; con la máquina cargada, más. */
const PDF_TIMEOUT = 30_000;

const FACTURA_C: InvoicePdfData = {
  cae: '86451064378488',
  caeFechaVencimiento: '20261118',
  cbteDesde: 118,
  cbteFecha: '20261108',
  cbteHasta: 118,
  cbteLetra: 'C',
  cbteTipo: 11,
  concepto: 1,
  emisor: {
    condicionIva: 'Responsable Monotributo',
    cuit: '20111111112',
    domicilioComercial: 'Av. Siempreviva 742, CABA',
    fechaInicioActividades: '20200301',
    iibb: '-',
    razonSocial: 'Ana Gómez',
  },
  importeIva: 0,
  importeNetoGravado: 15000,
  importeTotal: 15000,
  items: [{ cantidad: 1, descripcion: 'Clase', precioUnitario: 15000, subtotal: 15000, unidadMedida: 'unidad' }],
  moneda: 'PES',
  puntoVenta: 3,
  receptor: {
    condicionIva: 'IVA Responsable Inscripto',
    documentoNro: '30711111117',
    documentoTipo: 'CUIT',
    razonSocial: 'ACME SA',
  },
};

function qrJson(url: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(new URL(url).searchParams.get('p') ?? '', 'base64').toString('utf8')) as Record<
    string,
    unknown
  >;
}

describe('QR', () => {
  it('lleva los datos del comprobante en el mismo orden que @arcasdk/pdf', () => {
    const url = buildArcaQrUrl(FACTURA_C);

    expect(url.startsWith('https://www.afip.gob.ar/fe/qr/?p=')).toBe(true);
    expect(Object.entries(qrJson(url))).toEqual([
      ['ver', 1],
      ['fecha', '2026-11-08'],
      ['cuit', 20111111112],
      ['ptoVta', 3],
      ['tipoCmp', 11],
      ['nroCmp', 118],
      ['importe', 15000],
      ['moneda', 'PES'],
      ['ctz', 1],
      ['tipoDocRec', 80],
      ['nroDocRec', 30711111117],
      ['tipoCodAut', 'E'],
      ['codAut', 86451064378488],
    ]);
  });

  it('un consumidor final sin documento va como 99 y 0', () => {
    const json = qrJson(
      buildArcaQrUrl({
        ...FACTURA_C,
        receptor: { ...FACTURA_C.receptor, documentoNro: '-', documentoTipo: 'Documento' },
      }),
    );

    expect([json.tipoDocRec, json.nroDocRec]).toEqual([99, 0]);
  });

  it('arma una matriz cuadrada con los patrones de posición', () => {
    const matrix = qrMatrix(buildArcaQrUrl(FACTURA_C));

    expect(matrix[0]).toHaveLength(matrix.length);
    expect(matrix[0]?.slice(0, 7)).toEqual(Array(7).fill(true));
  });
});

describe('textos', () => {
  it('escribe el importe en letras como los comprobantes de ARCA', () => {
    expect(amountToWords(15000)).toBe('QUINCE MIL CON 00/100');
    expect(amountToWords(1)).toBe('UN CON 00/100');
    expect(amountToWords(21000.5)).toBe('VEINTIÚN MIL CON 50/100');
    expect(amountToWords(1234567.89)).toBe(
      'UN MILLÓN DOSCIENTOS TREINTA Y CUATRO MIL QUINIENTOS SESENTA Y SIETE CON 89/100',
    );
    expect(amountToWords(2_000_000_000)).toBe('DOS MIL MILLONES CON 00/100');
    expect(amountToWords(0.1 + 0.2)).toBe('CERO CON 30/100');
  });

  it('formatea los importes con punto de miles y coma decimal', () => {
    expect(formatMoney(1234567.891)).toBe('$ 1.234.567,89');
    expect(formatMoney(10, 'DOL')).toBe('US$ 10,00');
  });
});

describe('generateInvoicePdf', () => {
  it(
    'dibuja una factura C de una página',
    async () => {
      const { pdf } = await generateAndRecord(FACTURA_C);

      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pageCount(pdf)).toBe(1);
    },
    PDF_TIMEOUT,
  );

  it(
    'corta un detalle largo en varias páginas y repite las copias',
    async () => {
      const items = Array.from({ length: 40 }, (_, index) => ({
        cantidad: 1,
        descripcion: `Ítem ${index + 1} con una descripción bastante larga para que ocupe más de un renglón en la columna`,
        precioUnitario: 100,
        subtotal: 100,
        unidadMedida: 'unidad',
      }));
      const data = { ...FACTURA_C, importeNetoGravado: 4000, importeTotal: 4000, items };
      const single = await generateAndRecord(data);
      const copies = await generateAndRecord(data, { copies: ['ORIGINAL', 'DUPLICADO'] });
      const pages = pageCount(single.pdf);
      const lastPage = single.texts.filter((entry) => entry.page === pages).map((entry) => entry.text);

      expect(pages).toBeGreaterThan(1);
      expect(pageCount(copies.pdf)).toBe(pages * 2);
      // Totales, CAE y QR juntos en la última página, con el encabezado de la tabla repetido arriba.
      expect(lastPage).toEqual(expect.arrayContaining(['Importe Total:', 'Cantidad', `Pág. ${pages}/${pages}`]));
      expect(lastPage.some((text) => text.startsWith('CAE N°: 86451064378488'))).toBe(true);
    },
    PDF_TIMEOUT,
  );

  it(
    'un tema cambia lo visual, pero lo obligatorio de ARCA sigue en negro',
    async () => {
      const { texts } = await generateAndRecord(FACTURA_C, {
        theme: { colors: { text: '#ffffff' }, texts: { totals: { total: 'TOTAL:' } } },
      });
      const colorOf = (predicate: (text: string) => boolean) => texts.find((entry) => predicate(entry.text))?.color;

      expect(colorOf((text) => text === 'TOTAL:')).toBe('#ffffff');
      expect(colorOf((text) => text === 'C')).toBe('#000000');
      expect(colorOf((text) => text === 'COD.11')).toBe('#000000');
      expect(colorOf((text) => text.startsWith('CAE N°'))).toBe('#000000');
    },
    PDF_TIMEOUT,
  );

  it('rechaza las letras que no conoce', async () => {
    await expect(generateAndRecord({ ...FACTURA_C, cbteLetra: 'M', cbteTipo: 51 })).rejects.toThrow(/letra M/);
  });
});
