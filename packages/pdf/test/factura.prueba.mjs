// Pruebas del paquete con node:test, sobre dist/ (`npm test` compila antes). No se llaman *.test.* para que el vitest
// de la raíz no las tome: este paquete tiene sus propias dependencias.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildArcaQrUrl, generateInvoicePdf } from '../dist/index.js';
import { amountToWords, formatMoney } from '../dist/format.js';
import { qrMatrix } from '../dist/qr.js';

const FACTURA_C = {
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

function qrJson(url) {
  return JSON.parse(Buffer.from(new URL(url).searchParams.get('p') ?? '', 'base64').toString('utf8'));
}

function pageCount(pdf) {
  return pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0;
}

describe('QR', () => {
  it('lleva los datos del comprobante en el mismo orden que @arcasdk/pdf', () => {
    const url = buildArcaQrUrl(FACTURA_C);

    assert.ok(url.startsWith('https://www.afip.gob.ar/fe/qr/?p='));
    assert.deepEqual(Object.entries(qrJson(url)), [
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

    assert.equal(json.tipoDocRec, 99);
    assert.equal(json.nroDocRec, 0);
  });

  it('arma una matriz cuadrada con los patrones de posición', () => {
    const matrix = qrMatrix(buildArcaQrUrl(FACTURA_C));

    assert.equal(matrix.length, matrix[0].length);
    assert.deepEqual(matrix[0].slice(0, 7), Array(7).fill(true));
  });
});

describe('textos', () => {
  it('escribe el importe en letras como los comprobantes de ARCA', () => {
    assert.equal(amountToWords(15000), 'QUINCE MIL CON 00/100');
    assert.equal(amountToWords(1), 'UN CON 00/100');
    assert.equal(amountToWords(21000.5), 'VEINTIÚN MIL CON 50/100');
    assert.equal(
      amountToWords(1234567.89),
      'UN MILLÓN DOSCIENTOS TREINTA Y CUATRO MIL QUINIENTOS SESENTA Y SIETE CON 89/100',
    );
    assert.equal(amountToWords(2_000_000_000), 'DOS MIL MILLONES CON 00/100');
    assert.equal(amountToWords(0.1 + 0.2), 'CERO CON 30/100');
  });

  it('formatea los importes con punto de miles y coma decimal', () => {
    assert.equal(formatMoney(1234567.891), '$ 1.234.567,89');
    assert.equal(formatMoney(10, 'DOL'), 'US$ 10,00');
  });
});

describe('generateInvoicePdf', () => {
  it('dibuja una factura C de una página', async () => {
    const pdf = await generateInvoicePdf(FACTURA_C);

    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.equal(pageCount(pdf), 1);
  });

  it('corta un detalle largo en varias páginas y repite las copias', async () => {
    const items = Array.from({ length: 60 }, (_, index) => ({
      cantidad: 1,
      descripcion: `Ítem ${index + 1} con una descripción bastante larga para que ocupe más de un renglón en la columna`,
      precioUnitario: 100,
      subtotal: 100,
      unidadMedida: 'unidad',
    }));
    const data = { ...FACTURA_C, importeNetoGravado: 6000, importeTotal: 6000, items };
    const single = pageCount(await generateInvoicePdf(data));
    const copies = pageCount(await generateInvoicePdf(data, { copies: ['ORIGINAL', 'DUPLICADO'] }));

    assert.ok(single > 1, `esperaba más de una página y salieron ${single}`);
    assert.equal(copies, single * 2);
  });

  it('rechaza las letras que todavía no dibuja', async () => {
    await assert.rejects(
      generateInvoicePdf({ ...FACTURA_C, cbteLetra: 'A', cbteTipo: 1 }),
      /solo dibuja comprobantes C/,
    );
  });
});
