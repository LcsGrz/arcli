import { describe, expect, it } from 'vitest';

import { ARCA_MARKS } from '../arca.js';
import { amountToWords, associatedTitle, formatMoney, isReceipt, voucherHeading } from '../format.js';
import { buildArcaQrUrl, generateInvoicePdf } from '../index.js';
import { qrMatrix } from '../qr.js';
import type { InvoicePdfData, InvoicePdfItem, InvoicePdfOptions } from '../types.js';

import { FAMILIES } from './fixtures.js';
import { drawnQr, MISSING_GLYPH, type PdfText, readPdf, squash } from './read-pdf.js';

/** Generar un PDF tarda décimas de segundo; con la máquina cargada, más. */
const PDF_TIMEOUT = 30_000;

const FACTURA_C: InvoicePdfData = {
  cae: '86451064378488',
  caeFechaVencimiento: '20261118',
  cbteDesde: 118,
  cbteFecha: '20261108',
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

async function generate(data: InvoicePdfData, options?: InvoicePdfOptions) {
  return readPdf(await generateInvoicePdf(data, options));
}

function allText(texts: readonly PdfText[]): string {
  return texts.map((entry) => entry.text).join('\n');
}

/** Los pares de textos de la misma página que se pisan. */
function overlaps(texts: readonly PdfText[]): string[] {
  return texts.flatMap((a, index) =>
    texts
      .slice(index + 1)
      .filter(
        (b) =>
          a.page === b.page &&
          Math.abs(a.y - b.y) < Math.min(a.size, b.size) * 0.7 &&
          a.x + a.width > b.x + 0.5 &&
          b.x + b.width > a.x + 0.5,
      )
      .map((b) => `${a.text} / ${b.text}`),
  );
}

const ITEM: InvoicePdfItem = {
  cantidad: 1,
  codigo: 'SRV1',
  descripcion: 'Servicio',
  precioUnitario: 4000,
  subtotal: 4000,
  unidadMedida: 'unidad',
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

  it('el importe va con sus centavos', () => {
    expect(qrJson(buildArcaQrUrl({ ...FACTURA_C, importeTotal: 15000.57 })).importe).toBe(15000.57);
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
  it.each([
    [51, 'FACTURA A'],
    [52, 'NOTA DE DÉBITO A'],
    [53, 'NOTA DE CRÉDITO A'],
    [54, 'RECIBO A'],
  ])('el A sujeto a retención %i se titula %s, también como asociado', (cbteTipo, title) => {
    expect(voucherHeading({ cbteLetra: 'A', cbteTipo })).toBe(title);
    expect(associatedTitle(cbteTipo)).toBe(title);
    expect(isReceipt(cbteTipo)).toBe(cbteTipo === 54);
  });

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
    expect(formatMoney(10, { moneda: 'DOL' })).toBe('US$ 10,00');
  });
});

describe('generateInvoicePdf', () => {
  it(
    'dibuja una factura C de una página, con el QR de sus datos en cada copia',
    async () => {
      const buffer = await generateInvoicePdf(FACTURA_C, { copies: ['ORIGINAL', 'DUPLICADO'] });
      const pdf = readPdf(buffer);
      const json =
        '{"ver":1,"fecha":"2026-11-08","cuit":20111111112,"ptoVta":3,"tipoCmp":11,"nroCmp":118,"importe":15000,' +
        '"moneda":"PES","ctz":1,"tipoDocRec":80,"nroDocRec":30711111117,"tipoCodAut":"E","codAut":86451064378488}';
      const expected = qrMatrix(`https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(json).toString('base64')}`);

      expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.pages).toBe(2);
      expect(drawnQr(pdf, 1)).toEqual(expected);
      expect(drawnQr(pdf, 2)).toEqual(expected);
    },
    PDF_TIMEOUT,
  );

  it(
    'corta un detalle largo en varias páginas, sin perder ni repetir ítems, y repite las copias',
    async () => {
      const items = Array.from({ length: 40 }, (_, index) => ({
        cantidad: 1,
        descripcion: `Ítem ${index + 1} con una descripción bastante larga para que ocupe más de un renglón en la columna`,
        precioUnitario: 100,
        subtotal: 100,
        unidadMedida: 'unidad',
      }));
      const data = { ...FACTURA_C, importeNetoGravado: 4000, importeTotal: 4000, items };
      const single = await generate(data);
      const copies = await generate(data, { copies: ['ORIGINAL', 'DUPLICADO'] });
      const { pages } = single;
      const lastPage = single.texts.filter((entry) => entry.page === pages).map((entry) => entry.text);

      expect(pages).toBeGreaterThan(1);
      expect(copies.pages).toBe(pages * 2);
      expect([...allText(single.texts).matchAll(/Ítem (\d+)/g)].map(([, number]) => Number(number))).toEqual(
        items.map((_, index) => index + 1),
      );
      expect(overlaps(single.texts)).toEqual([]);
      // Totales, CAE y QR juntos en la última página, con el encabezado de la tabla repetido arriba.
      expect(lastPage).toEqual(expect.arrayContaining(['Importe Total:', 'Cantidad', `Pág. ${pages}/${pages}`]));
      expect(lastPage.some((text) => text.startsWith('CAE N°: 86451064378488'))).toBe(true);
      expect(drawnQr(single, pages)).toEqual(qrMatrix(buildArcaQrUrl(data)));
    },
    PDF_TIMEOUT,
  );

  it(
    'un tema cambia lo visual, pero lo obligatorio de ARCA sigue en negro',
    async () => {
      const { texts } = await generate(FACTURA_C, {
        theme: { colors: { text: '#0000ff' }, texts: { totals: { total: 'TOTAL:' } } },
      });
      const colorOf = (start: string) => texts.find((entry) => entry.text.startsWith(start))?.color;

      expect(colorOf('TOTAL:')).toBe('0 0 1');
      expect(texts.find((entry) => entry.text === 'C')?.color).toBe('0 0 0');
      expect(colorOf('COD.11')).toBe('0 0 0');
      expect(colorOf('CAE N°')).toBe('0 0 0');
    },
    PDF_TIMEOUT,
  );

  it('rechaza las letras que no conoce', async () => {
    await expect(generate({ ...FACTURA_C, cbteLetra: 'M', cbteTipo: 51 })).rejects.toThrow(/letra M/);
  });
});

describe('moneda extranjera', () => {
  /** El único "$" que puede salir: el del total convertido a pesos. */
  const pesos = (texts: readonly PdfText[]) =>
    texts.map((entry) => entry.text).filter((text) => /(?<!US)\$/.test(text));

  it.each([
    ['A', FAMILIES['factura-a']],
    ['B', FAMILIES['factura-b']],
    ['C', FAMILIES['factura-c']],
    ['recibo C', FAMILIES['recibo-c']],
    ['E', { ...FAMILIES['factura-e'], divisa: undefined }],
  ])(
    'la %s en euros dice EUR en cada importe, nunca "$" ni el 060',
    async (_, data) => {
      const { texts } = await generate({ ...data, cotizacion: undefined, moneda: '060' });
      const text = allText(texts);

      expect(pesos(texts)).toEqual([]);
      expect(text).not.toContain('060');
      expect(text).toMatch(/EUR \d/);

      if (data.cbteLetra !== 'E') {
        expect(text).toContain('Moneda: EUROS');
        expect(text).toContain('Son EUROS (EUR) ');
      }
    },
    PDF_TIMEOUT,
  );

  it(
    'con cotización, el total convertido es lo único en pesos',
    async () => {
      const { texts } = await generate({ ...FAMILIES['factura-c'], cotizacion: 1700, moneda: '060' });

      expect(pesos(texts)).toEqual([expect.stringMatching(/^(a: )?\$ 25\.500\.000,00$/)]);
    },
    PDF_TIMEOUT,
  );

  it('el 002 es dólar', () => {
    expect(formatMoney(10, { moneda: '002' })).toBe('US$ 10,00');
  });

  it('una que el paquete no conoce sale con el código ISO y el nombre que mandan', () => {
    expect(formatMoney(10, { moneda: '009', monedaIso: 'CHF' })).toBe('CHF 10,00');
  });

  it('sin el código ISO sale el que vino, sin "$"', () => {
    expect(formatMoney(10, { moneda: 'XYZ' })).toBe('XYZ 10,00');
  });

  it('los pesos son pesos aunque el código ISO diga otra cosa', () => {
    expect(formatMoney(10, { moneda: 'PES', monedaIso: 'EUR' })).toBe('$ 10,00');
  });
});

describe('textos largos en el detalle', () => {
  const FACTURA_E = FAMILIES['factura-e'];
  const words = Array.from({ length: 600 }, (_, index) => `palabra${index + 1}`).join(' ');

  /** Lo que quedó impreso en la columna de la descripción, sin el encabezado, y lo de las demás columnas. */
  async function detail(descripcion: string) {
    const pdf = await generate({ ...FACTURA_E, items: [{ ...ITEM, descripcion }] });
    const header = pdf.texts.find((entry) => entry.text === 'Descripción');
    const column = pdf.texts.filter((entry) => entry.x === header?.x && entry.text !== 'Descripción');

    return { column: column.map((entry) => entry.text), pdf };
  }

  it(
    'una descripción más alta que una página sigue en las siguientes, entera y con los importes una sola vez',
    async () => {
      const { column, pdf } = await detail(words);
      const count = (text: string) => pdf.texts.filter((entry) => entry.text === text).length;

      expect(squash(column.join(''))).toBe(squash(words));
      expect(pdf.pages).toBe(3);
      expect(count('Descripción')).toBe(3);
      expect([count('SRV1'), count('4000,000000'), count('US$ 4.000,00')]).toEqual([1, 1, 1]);
      expect(overlaps(pdf.texts)).toEqual([]);
      // Nada invade el pie de página.
      expect(pdf.texts.filter((entry) => entry.y > 791 && !entry.text.startsWith('Pág.'))).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it.each([
    [
      'párrafos',
      'Primer párrafo del servicio.\n\nSegundo párrafo, más largo, que ocupa más de un renglón.\r\nTercero.',
    ],
    ['guiones y barras', `${'desarrollo/mantenimiento-preventivo/correctivo '.repeat(12)}fin`],
    ['una palabra larguísima', `Código ${'ABCDEFGHIJ0123456789'.repeat(30)} fin`],
    ['4.000 caracteres sin espacios', 'x'.repeat(4000)],
    [
      '4.000 caracteres en párrafos',
      Array.from({ length: 100 }, (_, i) => `Renglón ${i} de cuarenta letras ....`).join('\n'),
    ],
  ])(
    'no pierde nada con %s',
    async (_, descripcion) => {
      const { column, pdf } = await detail(descripcion);

      expect(squash(column.join(''))).toBe(squash(descripcion));
      expect(overlaps(pdf.texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it(
    'la última palabra de cada renglón no se pierde con ningún ancho',
    async () => {
      // De a una letra más por palabra, para que el corte caiga en todos los lugares posibles.
      const items = Array.from({ length: 40 }, (_, index) => ({
        ...ITEM,
        descripcion: `${'i'.repeat(index)} uno dos-tres/cuatro cinco ${'m'.repeat(index % 7)} seis siete ocho\nnueve diez`,
      }));
      const pdf = await generate({ ...FACTURA_E, items });
      const header = pdf.texts.find((entry) => entry.text === 'Descripción');
      const column = pdf.texts.filter((entry) => entry.x === header?.x && entry.text !== 'Descripción');

      expect(squash(column.map((entry) => entry.text).join(''))).toBe(
        squash(items.map((item) => item.descripcion).join('')),
      );
    },
    PDF_TIMEOUT,
  );

  it(
    'el concepto de un recibo tampoco se corta',
    async () => {
      const recibo = FAMILIES['recibo-c'];
      const { texts } = await generate({
        ...recibo,
        items: [{ ...ITEM, descripcion: `${words} ${words}` }],
      });

      expect(squash(allText(texts))).toContain('palabra600palabra1palabra2');
      expect(allText(texts).match(/palabra\d+/g)).toHaveLength(1200);
    },
    PDF_TIMEOUT,
  );
});

describe('ítems con cantidad y precio', () => {
  const RECIBO = FAMILIES['recibo-c-items'];
  /** Lo escrito en el renglón de `text`, de izquierda a derecha. */
  const rowOf = (texts: readonly PdfText[], text: string) => {
    const found = texts.find((entry) => entry.text === text);

    return texts.filter(({ page, y }) => page === found?.page && y === found.y).map((entry) => entry.text);
  };

  it(
    'en la A el precio va con sus decimales, dos como mínimo, sin partirse ni pisarse con importes grandes',
    async () => {
      const items = [
        { ...ITEM, descripcion: 'Con seis', precioUnitario: 1_234_567_890.123456, subtotal: 9_876_543_210_123.45 },
        { ...ITEM, descripcion: 'Con dos', precioUnitario: 1234.5 },
      ];
      const { texts } = await generate({ ...FAMILIES['factura-a-items'], items, moneda: 'DOL' });

      expect(rowOf(texts, 'Con seis')).toEqual(
        expect.arrayContaining(['US$ 1.234.567.890,123456', 'US$ 9.876.543.210.123,45']),
      );
      expect(rowOf(texts, 'Con dos')).toContain('US$ 1.234,50');
      expect(overlaps(texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it(
    'con dos decimales, la columna del precio de la A mide lo de siempre',
    async () => {
      const { texts } = await generate(FAMILIES['factura-a']);
      const header = texts.find((entry) => entry.text === 'Precio unit');

      // Termina en el 48 % del ancho útil (A4 con márgenes de 10 mm), menos el aire de la celda.
      expect((header?.x ?? 0) + (header?.width ?? 0)).toBeCloseTo(28.35 + 0.48 * 538.58 - 3, 0);
    },
    PDF_TIMEOUT,
  );

  it(
    'un recibo dice cada ítem con cantidad, precio y total, uno por renglón y con los totales alineados',
    async () => {
      const { texts } = await generate(RECIBO);
      const right = (text: string) => {
        const found = texts.find((entry) => entry.text === text);

        return (found?.x ?? 0) + (found?.width ?? 0);
      };

      expect(rowOf(texts, 'Cuota del taller de cerámica')).toEqual([
        'Cuota del taller de cerámica',
        '2 unidades × $ 12.500,00',
        '$ 25.000,00',
      ]);
      expect(rowOf(texts, 'Arcilla')).toEqual(['Arcilla', '2,5 kg × $ 3.000,20', '$ 7.500,50']);
      expect(right('$ 25.000,00')).toBeCloseTo(right('$ 7.500,50'), 1);
      expect(overlaps(texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it(
    'un recibo con muchos ítems sigue en otras páginas sin perder ninguno',
    async () => {
      const items = Array.from({ length: 120 }, (_, index) => ({ ...ITEM, descripcion: `Ítem número ${index + 1}` }));
      const { pages, texts } = await generate({ ...RECIBO, items });

      expect(pages).toBeGreaterThan(2);
      expect(texts.filter((entry) => entry.text.startsWith('Ítem número')).map((entry) => entry.text)).toEqual(
        items.map((entry) => entry.descripcion),
      );
      expect(texts.filter((entry) => entry.text === '1 unidad × $ 4.000,00')).toHaveLength(120);
      expect(texts.filter((entry) => entry.y > 791 && !entry.text.startsWith('Pág.'))).toEqual([]);
      expect(overlaps(texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );
});

describe('datos que no pueden faltar ni pisarse', () => {
  it(
    'el vencimiento de pago sale también sin condición de venta',
    async () => {
      const { texts } = await generate({ ...FAMILIES['factura-c'], condicionVenta: undefined });

      expect(squash(allText(texts))).toContain('Vencimientodepago:18/11/2026');
    },
    PDF_TIMEOUT,
  );

  it(
    'la fecha de pago y el incoterm de la E salen también sin forma de pago',
    async () => {
      const text = allText((await generate({ ...FAMILIES['factura-e'], formaPago: undefined })).texts);

      expect(text).toContain('08/12/2026');
      expect(text).toContain('FOB - Free On Board');
    },
    PDF_TIMEOUT,
  );

  it(
    'una cantidad con decimales va con coma, como los importes',
    async () => {
      const items = [{ ...ITEM, cantidad: 2.5, codigo: undefined, precioUnitario: 6000, unidadMedida: 'horas' }];
      const { texts } = await generate({ ...FACTURA_C, items });

      expect(squash(allText(texts))).toContain(squash('2,5 horas'));
    },
    PDF_TIMEOUT,
  );

  it(
    'unos Ingresos Brutos largos ocupan dos renglones sin pisar el inicio de actividades',
    async () => {
      const data = FAMILIES['factura-c'];
      const iibb = 'Convenio Multilateral 901-123456-7, jurisdicciones CABA, Buenos Aires, Córdoba, Santa Fe y Mendoza';
      const { texts } = await generate({ ...data, emisor: { ...data.emisor, iibb } });

      expect(squash(allText(texts))).toContain(squash(iibb));
      // El renglón de abajo es solo del inicio de actividades.
      const y = texts.find((entry) => entry.text.startsWith('Fecha de Inicio'))?.y;

      expect(texts.filter((entry) => entry.y === y).map((entry) => entry.text.trim())).toEqual([
        'Fecha de Inicio de Actividades:',
        '01/03/2020',
      ]);
      expect(overlaps(texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it(
    'un total muy grande no se parte ni pisa su etiqueta',
    async () => {
      const importeTotal = 123_456_789_012.34;
      const { texts } = await generate({ ...FAMILIES['factura-c'], importeTotal, moneda: '029' });

      expect(texts.map((entry) => entry.text)).toContain('PYG 123.456.789.012,34');
      expect(overlaps(texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it(
    'un tributo sale aunque el tema saque su renglón o venga repetido',
    async () => {
      const { texts } = await generate(
        {
          ...FAMILIES['factura-a'],
          importeTributos: 60,
          tributos: [
            { descripcion: 'Impuestos Internos', importe: 10 },
            { descripcion: 'Impuestos Internos', importe: 20 },
            { descripcion: 'Tasa municipal', importe: 30 },
          ],
        },
        { theme: { texts: { taxes: { rows: [] } } } },
      );

      expect(texts.map((entry) => entry.text)).toEqual(
        expect.arrayContaining(['$ 10,00', '$ 20,00', 'Tasa municipal', '$ 30,00', '$ 60,00']),
      );
    },
    PDF_TIMEOUT,
  );

  it(
    'un carácter que la fuente no tiene sale como un recuadro, sin correr ni pisar lo demás',
    async () => {
      const data = FAMILIES['factura-e'];
      const razonSocial = '李明 Trading 😀 Иван';
      const { texts } = await generate({ ...data, receptor: { ...data.receptor, razonSocial } });

      expect(squash(allText(texts))).toContain(squash(`${MISSING_GLYPH.repeat(2)}Trading${MISSING_GLYPH}Иван`));
      expect(overlaps(texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );
});

describe('importes que tienen que cerrar', () => {
  const FACTURA_A = FAMILIES['factura-a'];

  /** Los renglones de los importes, con la etiqueta y lo que tiene a su derecha. */
  function amounts(texts: readonly PdfText[]): string[] {
    return texts.flatMap((label) => {
      const amount = texts.find((entry) => entry.y === label.y && entry.x > label.x && entry.text.startsWith('$ '));

      return label.text.endsWith(':') && amount ? [`${label.text} ${amount.text}`] : [];
    });
  }

  it(
    'cada alícuota de la A sale por su código de ARCA, diga lo que diga su descripción',
    async () => {
      const iva = [
        { descripcion: '27 %', id: 6, importe: 27 },
        { descripcion: '21 %', id: 5, importe: 21 },
        { descripcion: '10,5%', id: 4, importe: 10.5 },
        { descripcion: 'cinco', id: 8, importe: 5 },
        { descripcion: '2,50', id: 9, importe: 2.5 },
        { descripcion: 'IVA 0', id: 3, importe: 0 },
      ];

      expect(amounts((await generate({ ...FACTURA_A, iva })).texts).filter((row) => row.startsWith('IVA'))).toEqual([
        'IVA 27%: $ 27,00',
        'IVA 21%: $ 21,00',
        'IVA 10.5%: $ 10,50',
        'IVA 5%: $ 5,00',
        'IVA 2.5%: $ 2,50',
        'IVA 0%: $ 0,00',
      ]);
    },
    PDF_TIMEOUT,
  );

  it(
    'una alícuota que no se reconoce sale con su descripción, y una repetida, las dos veces',
    async () => {
      const iva = [
        { descripcion: '21%', id: 5, importe: 100 },
        { descripcion: '21%', id: 5, importe: 200 },
        { descripcion: '13,5%', id: 77, importe: 135 },
      ];
      const { texts } = await generate({ ...FACTURA_A, iva });

      expect(amounts(texts)).toEqual(
        expect.arrayContaining(['IVA 21%: $ 100,00', 'IVA 21%: $ 200,00', 'IVA 13,5%: $ 135,00']),
      );
      expect(overlaps(texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it.each(['factura-c', 'nota-credito-c', 'recibo-c'] as const)(
    'la %s con tributos los muestra: subtotal, tributos y total cierran',
    async (family) => {
      const data = FAMILIES[family];
      const { pages, texts } = await generate({
        ...data,
        importeNetoGravado: 15000,
        importeTotal: 15450,
        importeTributos: 450,
        tributos: [{ alicuota: 3, descripcion: 'Per./Ret. Ingresos Brutos', detalle: 'CABA', importe: 450 }],
      });

      expect(pages).toBe(1);
      expect(amounts(texts)).toEqual(
        expect.arrayContaining([
          'Subtotal: $ 15.000,00',
          'Importe Otros Tributos: $ 450,00',
          'Importe Total: $ 15.450,00',
        ]),
      );
      expect(texts.map((entry) => entry.text)).toEqual(expect.arrayContaining(['Otros Tributos', 'CABA', '3,00']));
      expect(overlaps(texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it.each(['factura-a', 'factura-b', 'factura-c'] as const)(
    'en la %s sin importeTributos, el importe es la suma de los tributos',
    async (family) => {
      const { texts } = await generate({
        ...FAMILIES[family],
        tributos: [
          { descripcion: 'Impuestos Internos', importe: 10 },
          { descripcion: 'Tasa municipal', importe: 30 },
        ],
      });

      expect(amounts(texts)).toContain('Importe Otros Tributos: $ 40,00');
    },
    PDF_TIMEOUT,
  );
});

describe('período asociado', () => {
  it.each(['nota-debito-a', 'factura-b', 'nota-credito-c'] as const)(
    'la nota que ajusta un período dice desde y hasta cuándo (datos de %s)',
    async (family) => {
      const { texts } = await generate({
        ...FAMILIES[family],
        cbtesAsociados: undefined,
        fechaServicioDesde: undefined,
        fechaServicioHasta: undefined,
        periodoAsociado: { desde: '20261001', hasta: '20261031' },
      });

      expect(squash(allText(texts))).toContain(squash('Período asociado: 01/10/2026 al 31/10/2026'));
      expect(allText(texts)).not.toContain('Comprobantes asociados');
      expect(overlaps(texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );
});

describe('la leyenda junto a la letra', () => {
  const LEYENDA = 'PAGO EN CBU INFORMADA';
  const RETENCION = 'OPERACIÓN SUJETA A RETENCIÓN';
  const data = FAMILIES['factura-a-cbu-informada'];
  const LARGA = 'Compañía Sudamericana de Mantenimiento Industrial y Servicios Generales del Litoral S.A.';
  // Un PNG de un punto: con el logo a la derecha y lo más ancho que se puede, llena su columna.
  const LOGO =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  /** El código del comprobante y los renglones que se dibujan después: los de la leyenda, y su texto en uno solo. */
  function legendOf({ texts }: Awaited<ReturnType<typeof generate>>, legend = LEYENDA) {
    const code = texts.findIndex((entry) => entry.text.startsWith('COD.'));
    const lines = texts.slice(code + 1, code + (legend === LEYENDA ? 3 : 4));

    return { code: texts[code], lines, text: lines.map((entry) => entry.text.trim()).join(' ') };
  }

  it.each([
    ...[1, 2, 3, 4, 201, 202, 203].map((cbteTipo) => [cbteTipo, LEYENDA] as const),
    ...[51, 52, 53, 54].map((cbteTipo) => [cbteTipo, RETENCION] as const),
  ])(
    'en el tipo %i sale debajo del código, en la cabecera: %s',
    async (cbteTipo, leyendaLetra) => {
      const pdf = await generate({ ...data, cbteTipo, leyendaLetra });
      const { code, lines, text } = legendOf(pdf, leyendaLetra);

      expect(text).toBe(leyendaLetra);
      expect(code?.text).toBe(`COD.${cbteTipo}`);
      expect(lines.every((entry) => entry.y > (code?.y ?? 0) && entry.y < (code?.y ?? 0) + 33)).toBe(true);
      expect(overlaps(pdf.texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it(
    'sin logo y con una razón social corta, la cabecera crece para que entre',
    async () => {
      const pdf = await generate(data);
      const last = legendOf(pdf).lines.at(-1);
      // La línea que cierra la columna de la letra: la única suelta con su ancho.
      const dividers = pdf.lines.filter(
        ({ from, to }) => from.y === to.y && Math.abs(to.x - from.x - ARCA_MARKS.letterLegend.column) < 0.01,
      );

      expect(dividers).toHaveLength(1);
      // `y` es la línea de base: la leyenda va en mayúsculas, sin nada debajo.
      expect(last?.y).toBeLessThan(dividers[0]?.from.y ?? 0);
    },
    PDF_TIMEOUT,
  );

  it.each([LEYENDA, RETENCION])(
    'ningún tema la saca, la achica ni la pinta, y no se encima con el logo ni con una razón social larga: %s',
    async (leyendaLetra) => {
      const page = 595.28;

      for (const theme of [
        undefined,
        { colors: { text: '#0000ff' }, lineHeight: 1, sizes: { issuerName: 6, small: 6, voucherTitle: 6 } },
        { lineHeight: 2, logo: { align: 'right', width: 900 }, sizes: { issuerName: 15, voucherTitle: 19.5 } },
      ] as const) {
        const pdf = await generate(
          { ...data, emisor: { ...data.emisor, razonSocial: LARGA }, leyendaLetra },
          { logo: LOGO, theme },
        );
        const { lines, text } = legendOf(pdf, leyendaLetra);
        const { column, size } = ARCA_MARKS.letterLegend;

        expect(text).toBe(leyendaLetra);
        expect(overlaps(pdf.texts)).toEqual([]);

        for (const line of lines) {
          expect(line).toMatchObject({ color: '0 0 0', size });
          // En la columna de la letra, donde no llegan el logo ni los datos del emisor.
          expect(line.x).toBeGreaterThan((page - column) / 2);
          expect(line.x + line.width).toBeLessThan((page + column) / 2);
        }

        // Lo que sigue a la cabecera arranca debajo.
        const iva = pdf.texts.find((entry) => entry.text.startsWith('Condición frente al IVA'));

        expect(iva?.y).toBeGreaterThan(lines.at(-1)?.y ?? Infinity);
      }
    },
    PDF_TIMEOUT,
  );
});

describe('la cuenta para cobrar', () => {
  const TITULO = 'Para pagar por transferencia';
  const cuentaPago = { alias: 'un.alias.de.veinte.x', cbu: '0070054220000001234569', nombre: 'galicia' };

  it.each(['factura-a', 'factura-b', 'factura-c', 'nota-debito-a', 'factura-a-cbu-informada'] as const)(
    'en %s va en la primera página, entre el receptor y el detalle, sin pisar nada',
    async (family) => {
      const before = await generate(FAMILIES[family]);
      const pdf = await generate({ ...FAMILIES[family], cuentaPago });
      const title = pdf.texts.filter((entry) => entry.text.includes(TITULO));
      const cae = pdf.texts.find((entry) => entry.text.includes('CAE N°'));

      expect(allText(before.texts)).not.toContain(TITULO);
      expect(title).toHaveLength(1);
      expect(title[0]?.page).toBe(1);
      expect(squash(allText(pdf.texts))).toContain(
        squash(`Alias: ${cuentaPago.alias} CBU: ${cuentaPago.cbu} Cuenta: galicia`),
      );
      // Lejos del CAE, que está al pie junto al QR: más de un tercio de la hoja.
      expect((cae?.y ?? 0) - (title[0]?.y ?? Infinity)).toBeGreaterThan(280);
      expect(overlaps(pdf.texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it(
    'con muchos ítems sale una sola vez, y un nombre largo sigue en otro renglón dentro de la hoja',
    async () => {
      const nombre = 'cuenta corriente especial en pesos del banco de la provincia de buenos aires sucursal la plata';
      const pdf = await generate({
        ...FAMILIES['factura-b'],
        cuentaPago: { ...cuentaPago, nombre },
        items: Array.from({ length: 90 }, () => ITEM),
      });

      expect(pdf.pages).toBeGreaterThan(1);
      expect(allText(pdf.texts).split(TITULO)).toHaveLength(2);
      expect(squash(allText(pdf.texts))).toContain(squash(nombre));
      expect(overlaps(pdf.texts)).toEqual([]);
      expect(pdf.texts.every((entry) => entry.x + entry.width < 595.28 - 28)).toBe(true);
    },
    PDF_TIMEOUT,
  );

  it(
    'sin alias ni nombre, solo el CBU',
    async () => {
      const text = allText((await generate({ ...FACTURA_C, cuentaPago: { cbu: cuentaPago.cbu } })).texts);

      expect(text).toContain(cuentaPago.cbu);
      expect(text).not.toContain('Alias:');
      expect(text).not.toContain('Cuenta:');
    },
    PDF_TIMEOUT,
  );
});

describe('transparencia fiscal y leyendas', () => {
  const FACTURA_B = FAMILIES['factura-b'];
  const TITULO = 'Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)';
  const ROWS = [TITULO, 'IVA Contenido: $ 2.100,00', 'Otros Impuestos Nacionales Indirectos: $ 0,00'];
  const items = (count: number) => Array.from({ length: count }, () => ({ ...ITEM, codigo: undefined }));

  it.each([
    ['una B común', FACTURA_B, 1],
    [
      'una B con tributos y observaciones',
      {
        ...FACTURA_B,
        importeTributos: 60,
        observaciones: 'Entregar por la tarde.',
        tributos: [
          { alicuota: 3, descripcion: 'Per./Ret. Ingresos Brutos', detalle: 'CABA', importe: 40 },
          { descripcion: 'Tasa municipal', importe: 20 },
        ],
      },
      1,
    ],
    ['una B en dólares, con su conversión', { ...FACTURA_B, cotizacion: 1500, moneda: 'DOL' }, 1],
    ['una B de varias páginas', { ...FACTURA_B, items: items(90) }, 3],
    ['un recibo B', { ...FACTURA_B, cbteDescripcion: 'RECIBO', cbteTipo: 9 }, 1],
  ] satisfies [string, InvoicePdfData, number][])(
    '%s la lleva una vez, un renglón por dato, entre los totales y el QR y sin encimarse',
    async (_, data: InvoicePdfData, pages) => {
      const pdf = await generate(data);
      const start = pdf.texts.findIndex((entry) => entry.text === TITULO);
      const rows = pdf.texts.slice(start, start + ROWS.length);
      // Lo que hay adentro de cada recuadro de su página.
      const boxes = pdf.boxes
        .filter((box) => box.page === pages)
        .map(({ height, width, x, y }) =>
          pdf.texts.filter(
            (entry) =>
              entry.page === pages &&
              entry.x > x &&
              entry.x + entry.width < x + width &&
              entry.y - entry.size * 0.7 > y &&
              entry.y < y + height,
          ),
        );
      const rest = pdf.texts.filter((entry) => entry.page === pages && !rows.includes(entry));
      const [top = 0, bottom = 0] = [rows[0]?.y, rows.at(-1)?.y];

      expect(pdf.pages).toBe(pages);
      expect(rows.map((entry) => entry.text)).toEqual(
        data.moneda === 'DOL' ? ROWS.map((row) => row.replaceAll('$', 'US$')) : ROWS,
      );
      expect(allText(pdf.texts).split(TITULO)).toHaveLength(2);
      expect(rows.every((entry) => entry.page === pages)).toBe(true);
      // Un recuadro con los tres renglones y ningún otro texto.
      expect(boxes.filter((texts) => texts.includes(rows[0] as PdfText))).toEqual([rows]);
      // Ningún otro texto a la altura del recuadro: lo de antes termina arriba y el QR y el CAE empiezan abajo.
      expect(rest.filter((entry) => entry.y > top - 10 && entry.y < bottom + 6)).toEqual([]);
      expect(rest.find((entry) => entry.text === 'ARCA')?.y).toBeGreaterThan(bottom);
      expect(overlaps(pdf.texts)).toEqual([]);
    },
    PDF_TIMEOUT,
  );

  it(
    'si el recuadro no entra debajo del detalle, los totales pasan enteros a otra página',
    async () => {
      const pagesWith = async (data: InvoicePdfData) => (await generate(data)).pages;
      const without = { ...FACTURA_B, transparenciaFiscal: undefined };
      const counts = Array.from({ length: 40 }, (_, index) => index + 1);
      let moved: ReturnType<typeof readPdf> | undefined;

      for (const count of counts) {
        const pdf = await generate({ ...FACTURA_B, items: items(count) });

        if (pdf.pages === 2 && (await pagesWith({ ...without, items: items(count) })) === 1) {
          moved = pdf;
          break;
        }
      }

      const pageOf = (start: string) => moved?.texts.find((entry) => entry.text.startsWith(start))?.page;

      expect([TITULO, 'Importe Total:', 'CAE N°'].map(pageOf)).toEqual([2, 2, 2]);
    },
    PDF_TIMEOUT,
  );

  it(
    '"Observaciones:" va solo adelante de las observaciones, no de las leyendas',
    async () => {
      const data = FAMILIES['factura-a-monotributista'];
      const [leyenda = ''] = data.leyendas ?? [];
      const alone = squash(allText((await generate(data)).texts));
      const both = squash(allText((await generate({ ...data, observaciones: 'Pedido 7' })).texts));

      expect(alone).toContain(squash(leyenda));
      expect(alone).not.toContain('Observaciones');
      expect(both).toContain(squash(`${leyenda} Observaciones: Pedido 7`));
      expect(allText((await generate(FACTURA_B)).texts)).not.toContain('Observaciones');
    },
    PDF_TIMEOUT,
  );
});

describe('contrato', () => {
  /** Los datos, anotando en `read` el camino de cada campo que se lee. */
  function watch<T extends object>(value: T, read: Set<string>, path = ''): T {
    return new Proxy(value, {
      get(target, key, receiver) {
        const entry: unknown = Reflect.get(target, key, receiver);
        const field = Array.isArray(target) ? path : `${path}.${String(key)}`;

        if (!Array.isArray(target)) {
          read.add(field);
        }

        return typeof entry === 'object' && entry !== null ? watch(entry, read, field) : entry;
      },
    });
  }

  function fieldsOf(value: unknown, path = ''): string[] {
    if (Array.isArray(value)) {
      return value.flatMap((entry) => fieldsOf(entry, path));
    }

    return typeof value === 'object' && value !== null
      ? Object.entries(value).flatMap(([key, entry]) =>
          entry === undefined ? [] : [`${path}.${key}`, ...fieldsOf(entry, `${path}.${key}`)],
        )
      : [];
  }

  it(
    'todo campo de los datos se lee al dibujar alguna de las familias',
    async () => {
      const read = new Set<string>();
      const families: readonly InvoicePdfData[] = Object.values(FAMILIES);

      for (const data of families) {
        await generateInvoicePdf(watch(data, read));
      }

      expect([...new Set(families.flatMap((data) => fieldsOf(data)))].filter((field) => !read.has(field))).toEqual([]);
    },
    PDF_TIMEOUT,
  );
});
