// Dibuja una factura C con datos de ejemplo (o los de un JSON con la forma de InvoicePdfData) y mide cuánto tarda.
// Uso: node scripts/ejemplo.mjs <salida.pdf> [datos.json] [--copias ORIGINAL,DUPLICADO] [--pie "texto"]
//   [--fuentes normal.ttf,negrita.ttf,cursiva.ttf]
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const start = performance.now();
const { generateInvoicePdf } = await import('../dist/index.js');
const loaded = performance.now();

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { copias: { type: 'string' }, fuentes: { type: 'string' }, pie: { type: 'string' } },
});
const [output, input] = positionals;

if (!output) {
  throw new Error('Falta la ruta del PDF de salida.');
}

const sample = {
  cae: '86451064378488',
  caeFechaVencimiento: '20261118',
  cbteDesde: 118,
  cbteFecha: '20261108',
  cbteHasta: 118,
  cbteLetra: 'C',
  cbteTipo: 11,
  concepto: 2,
  condicionVenta: 'Contado',
  cotizacion: 1,
  emisor: {
    condicionIva: 'Responsable Monotributo',
    cuit: '20111111112',
    domicilioComercial: 'Av. Siempreviva 742, CABA',
    fechaInicioActividades: '20200301',
    iibb: '-',
    razonSocial: 'Ana Gómez',
  },
  fechaServicioDesde: '20261001',
  fechaServicioHasta: '20261031',
  fechaVtoPago: '20261118',
  importeIva: 0,
  importeNetoGravado: 15000,
  importeTotal: 15000,
  items: [
    {
      cantidad: 1,
      descripcion: 'Desarrollo de software - octubre',
      precioUnitario: 15000,
      subtotal: 15000,
      unidadMedida: 'unidad',
    },
  ],
  moneda: 'PES',
  puntoVenta: 3,
  receptor: {
    condicionIva: 'Consumidor Final',
    documentoNro: '-',
    documentoTipo: 'Documento',
    domicilio: 'Calle Falsa 123, CABA',
    razonSocial: 'Juan Pérez',
  },
};
const data = input ? JSON.parse(readFileSync(input, 'utf8')) : sample;
const [regular, bold, italic] = values.fuentes?.split(',') ?? [];
const options = {
  copies: values.copias?.split(','),
  footerText: values.pie,
  theme: regular && bold && italic ? { fonts: { bold, italic, regular } } : undefined,
};

const first = await generateInvoicePdf(data, options);
const cold = performance.now();
const second = await generateInvoicePdf(data, options);
const warm = performance.now();

writeFileSync(output, first);
console.log(
  JSON.stringify({
    bytes: first.length,
    coldMs: Math.round(cold - start),
    importMs: Math.round(loaded - start),
    warmMs: Math.round(warm - cold),
    sameSize: first.length === second.length,
  }),
);
