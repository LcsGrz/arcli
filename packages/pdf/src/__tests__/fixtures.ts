import type { InvoicePdfData, InvoicePdfIssuer, InvoicePdfItem } from '../types.js';

/** Comprobantes de ejemplo, uno por familia, con datos ficticios. */

const EMISOR: InvoicePdfIssuer = {
  condicionIva: 'IVA Responsable Inscripto',
  cuit: '30711111117',
  domicilioComercial: 'Av. Corrientes 1234, piso 5, CABA',
  fechaInicioActividades: '20180315',
  iibb: '901-123456-7',
  razonSocial: 'Taller Ñandú S.R.L.',
};

const MONOTRIBUTISTA: InvoicePdfIssuer = {
  condicionIva: 'Responsable Monotributo',
  cuit: '20111111112',
  domicilioComercial: 'Av. Siempreviva 742, CABA',
  fechaInicioActividades: '20200301',
  iibb: '-',
  razonSocial: 'Ana Gómez',
};

const BASE = {
  cae: '86451064378488',
  caeFechaVencimiento: '20261118',
  cbteFecha: '20261108',
  concepto: 1,
  moneda: 'PES',
  puntoVenta: 3,
} as const;

function item(descripcion: string, subtotal: number, extra: Partial<InvoicePdfItem> = {}): InvoicePdfItem {
  return { cantidad: 1, descripcion, precioUnitario: subtotal, subtotal, unidadMedida: 'unidad', ...extra };
}

const FACTURA_A: InvoicePdfData = {
  ...BASE,
  cbteDesde: 51,
  cbteLetra: 'A',
  cbteTipo: 1,
  concepto: 3,
  condicionVenta: 'Cuenta Corriente',
  emisor: EMISOR,
  fechaServicioDesde: '20261001',
  fechaServicioHasta: '20261031',
  fechaVtoPago: '20261120',
  importeExento: 500,
  importeNetoGravado: 12000,
  importeNetoNoGravado: 300,
  importeTotal: 15110,
  items: [
    item('Mantenimiento de equipos', 10000, { alicuotaIva: 21 }),
    item('Libros técnicos', 2000, { alicuotaIva: 10.5 }),
    item('Servicio exento', 500),
    item('Concepto no gravado', 300),
  ],
  iva: [
    { descripcion: '21%', id: 5, importe: 2100 },
    { descripcion: '10.5%', id: 4, importe: 210 },
  ],
  receptor: {
    condicionIva: 'IVA Responsable Inscripto',
    documentoNro: '30722222229',
    documentoTipo: 'CUIT',
    domicilio: 'Calle 50 N° 742, La Plata',
    razonSocial: 'Distribuidora Pingüino S.A.',
  },
};

/** La de quien emite A con pago en CBU informada: lleva la leyenda junto a la letra. */
const FACTURA_A_CBU_INFORMADA: InvoicePdfData = {
  ...FACTURA_A,
  cbteDesde: 53,
  leyendaLetra: 'PAGO EN CBU INFORMADA',
};

const FACTURA_A_MONOTRIBUTISTA: InvoicePdfData = {
  ...FACTURA_A,
  cbteDesde: 54,
  leyendas: [
    'El crédito fiscal discriminado en el presente comprobante, sólo podrá ser computado a efectos del Régimen de Sostenimiento e Inclusión Fiscal para Pequeños Contribuyentes de la Ley Nº 27.618',
  ],
  receptor: { ...FACTURA_A.receptor, condicionIva: 'Responsable Monotributo' },
};

const FACTURA_A_DOLARES: InvoicePdfData = {
  ...FACTURA_A,
  cbteDesde: 52,
  cotizacion: 1515.5,
  importeExento: undefined,
  importeNetoGravado: 1000,
  importeNetoNoGravado: undefined,
  importeTotal: 1210,
  items: [item('Licencia anual de software', 1000, { alicuotaIva: 21 })],
  iva: [{ descripcion: '21%', id: 5, importe: 210 }],
  moneda: 'DOL',
};

/** Con ítems: el precio neto lleva los decimales que hacen falta para que cantidad por precio dé el renglón. */
const FACTURA_A_ITEMS: InvoicePdfData = {
  ...FACTURA_A,
  cbteDesde: 55,
  concepto: 1,
  fechaServicioDesde: undefined,
  fechaServicioHasta: undefined,
  importeExento: undefined,
  importeNetoGravado: 49_786.78,
  importeNetoNoGravado: undefined,
  importeTotal: 60_242,
  items: [
    item('Tornillo autoperforante 8 x 1"', 49_586.78, {
      alicuotaIva: 21,
      cantidad: 5000,
      precioUnitario: 9.917356,
      unidadMedida: 'unidades',
    }),
    item('Caja organizadora', 200, { alicuotaIva: 21, cantidad: 2, precioUnitario: 100, unidadMedida: 'unidades' }),
  ],
  iva: [{ descripcion: '21%', id: 5, importe: 10_455.22 }],
};

const FACTURA_B: InvoicePdfData = {
  ...BASE,
  cbteDesde: 230,
  cbteLetra: 'B',
  cbteTipo: 6,
  condicionVenta: 'Contado',
  emisor: EMISOR,
  importeNetoGravado: 12100,
  importeTotal: 12100,
  items: [item('Reparación de heladera', 12100)],
  receptor: {
    condicionIva: 'Consumidor Final',
    documentoNro: '30111222',
    documentoTipo: 'DNI',
    domicilio: 'Mitre 450, Rosario',
    razonSocial: 'José Pérez',
  },
  transparenciaFiscal: { ivaContenido: 2100, otrosImpuestosNacionalesIndirectos: 0 },
};

const FACTURA_C: InvoicePdfData = {
  ...BASE,
  cbteDesde: 118,
  cbteLetra: 'C',
  cbteTipo: 11,
  concepto: 2,
  condicionVenta: 'Contado',
  emisor: MONOTRIBUTISTA,
  fechaServicioDesde: '20261001',
  fechaServicioHasta: '20261031',
  fechaVtoPago: '20261118',
  importeNetoGravado: 15000,
  importeTotal: 15000,
  items: [item('Desarrollo de software - octubre', 15000)],
  receptor: {
    condicionIva: 'Consumidor Final',
    documentoNro: '-',
    documentoTipo: 'Documento',
    domicilio: 'Calle Falsa 123, CABA',
    razonSocial: 'Juan Pérez',
  },
};

const NOTA_CREDITO_C: InvoicePdfData = {
  ...FACTURA_C,
  cbteDesde: 7,
  cbteTipo: 13,
  cbtesAsociados: [{ fecha: '20261108', numero: 118, puntoVenta: 3, tipo: 11 }],
  importeNetoGravado: 5000,
  importeTotal: 5000,
  items: [item('Descuento por pago anticipado', 5000)],
};

/** Ajusta un período en vez de un comprobante. */
const NOTA_CREDITO_C_PERIODO: InvoicePdfData = {
  ...NOTA_CREDITO_C,
  cbteDesde: 8,
  cbtesAsociados: undefined,
  items: [item('Descuento por lo facturado en octubre', 5000)],
  periodoAsociado: { desde: '20261001', hasta: '20261031' },
};

const FACTURA_C_TRIBUTOS: InvoicePdfData = {
  ...FACTURA_C,
  cbteDesde: 120,
  importeTotal: 15450,
  importeTributos: 450,
  tributos: [{ alicuota: 3, descripcion: 'Per./Ret. Ingresos Brutos', detalle: 'CABA', importe: 450 }],
};

const RECIBO_C: InvoicePdfData = {
  ...FACTURA_C,
  cbteDescripcion: 'RECIBO',
  cbteDesde: 40,
  cbteTipo: 15,
  importeNetoGravado: 25000,
  importeTotal: 25000,
  items: [item('Cuota de noviembre del taller de cerámica', 25000)],
};

const RECIBO_C_ITEMS: InvoicePdfData = {
  ...RECIBO_C,
  cbteDesde: 41,
  conceptoDetallado: true,
  importeNetoGravado: 32_500.5,
  importeTotal: 32_500.5,
  items: [
    item('Cuota del taller de cerámica', 25_000, { cantidad: 2, precioUnitario: 12_500, unidadMedida: 'unidades' }),
    item('Arcilla', 7500.5, { cantidad: 2.5, precioUnitario: 3000.2, unidadMedida: 'kg' }),
  ],
};

const FCE_A: InvoicePdfData = {
  ...FACTURA_A,
  cbteDesde: 12,
  cbteTipo: 201,
  concepto: 1,
  fce: {
    cbu: '0170099220000067797370',
    cbuAlias: 'TALLER.NANDU.CUENTA',
    transferencia: 'SCA - Sistema de Circulación Abierta',
  },
  fechaServicioDesde: undefined,
  fechaServicioHasta: undefined,
  importeExento: undefined,
  importeNetoGravado: 2500000,
  importeNetoNoGravado: undefined,
  importeTotal: 3025000,
  items: [item('Provisión de equipos industriales', 2500000, { alicuotaIva: 21 })],
  iva: [{ descripcion: '21%', id: 5, importe: 525000 }],
};

const NOTA_CREDITO_FCE_A: InvoicePdfData = {
  ...FCE_A,
  cbteDesde: 3,
  cbteTipo: 203,
  cbtesAsociados: [{ fecha: '20261108', numero: 12, puntoVenta: 3, tipo: 201 }],
  fce: { anulacion: false },
};

const FACTURA_E: InvoicePdfData = {
  ...BASE,
  cbteDescripcion: 'FACTURA DE EXPORTACIÓN',
  cbteDesde: 9,
  cbteLetra: 'E',
  cbteTipo: 19,
  concepto: 2,
  condicionIvaExportacion: 'IVA EXENTO OPERACIÓN DE EXPORTACIÓN',
  cotizacion: 1515.5,
  destinoComprobante: 'POLONIA',
  divisa: 'USD - Dólar Estadounidense',
  emisor: EMISOR,
  fechaPago: '20261208',
  formaPago: 'Transferencia bancaria',
  importeNetoGravado: 4250,
  importeTotal: 4250,
  incoterms: 'FOB - Free On Board',
  items: [
    item('Consultoría en sistemas de facturación', 4000, { cantidad: 1, codigo: 'SRV1' }),
    item('Soporte mensual', 250, { cantidad: 1 }),
  ],
  moneda: 'DOL',
  observaciones: 'Pago a 30 días.',
  receptor: {
    condicionIva: 'Cliente del exterior',
    cuitPais: '55000004242 (POLONIA - Persona Jurídica)',
    documentoNro: '55000004242',
    documentoTipo: 'CUIT',
    domicilio: 'ul. Świętokrzyska 12, Łódź',
    idImpositivo: 'PL5260250995',
    razonSocial: 'Żółć Spółka z o.o.',
  },
};

const NOTA_DEBITO_A: InvoicePdfData = {
  ...FACTURA_A,
  cbteDesde: 4,
  cbteTipo: 2,
  cbtesAsociados: [{ fecha: '20261108', numero: 51, puntoVenta: 3, tipo: 1 }],
};

const FACTURA_B_EUROS: InvoicePdfData = {
  ...FACTURA_B,
  cbteDesde: 231,
  cotizacion: 1700,
  moneda: '060',
  transparenciaFiscal: undefined,
};

/** Una moneda que el paquete no conoce: el código ISO y el nombre los manda quien llama. */
const FACTURA_C_FRANCOS: InvoicePdfData = {
  ...FACTURA_C,
  cbteDesde: 119,
  cotizacion: 1810.25,
  moneda: '009',
  monedaIso: 'CHF',
  monedaNombre: 'Francos suizos',
};

const FCE_B: InvoicePdfData = {
  ...FACTURA_B,
  cbteDesde: 5,
  cbteTipo: 206,
  condicionVenta: undefined,
  fce: { cbu: '0170099220000067797370', transferencia: 'ADC - Agente de Depósito Colectivo' },
  fechaVtoPago: '20261220',
};

const NOTA_CREDITO_E: InvoicePdfData = {
  ...FACTURA_E,
  cbteDescripcion: 'NOTA DE CRÉDITO DE EXPORTACIÓN',
  cbteDesde: 2,
  cbteTipo: 21,
  cbtesAsociados: [{ fecha: '20261108', numero: 9, puntoVenta: 3, tipo: 19 }],
};

const NOTA_DEBITO_E: InvoicePdfData = {
  ...NOTA_CREDITO_E,
  cbteDescripcion: 'NOTA DE DÉBITO DE EXPORTACIÓN',
  cbteDesde: 1,
  cbteTipo: 20,
};

/** Con la cuenta para cobrar, que no es un dato fiscal. */
const FACTURA_A_CUENTA: InvoicePdfData = {
  ...FACTURA_A_CBU_INFORMADA,
  cbteDesde: 54,
  cuentaPago: { alias: 'taller.nandu.cobros', cbu: '0070054220000001234569', nombre: 'galicia' },
};

/** Todas, por nombre de archivo. */
export const FAMILIES = {
  'factura-a': FACTURA_A,
  'factura-a-cbu-informada': FACTURA_A_CBU_INFORMADA,
  'factura-a-cuenta': FACTURA_A_CUENTA,
  'factura-a-dolares': FACTURA_A_DOLARES,
  'factura-a-items': FACTURA_A_ITEMS,
  'factura-a-monotributista': FACTURA_A_MONOTRIBUTISTA,
  'factura-b': FACTURA_B,
  'factura-b-euros': FACTURA_B_EUROS,
  'factura-c': FACTURA_C,
  'factura-c-francos': FACTURA_C_FRANCOS,
  'factura-c-tributos': FACTURA_C_TRIBUTOS,
  'factura-e': FACTURA_E,
  'fce-a': FCE_A,
  'fce-b': FCE_B,
  'nota-credito-c': NOTA_CREDITO_C,
  'nota-credito-c-periodo': NOTA_CREDITO_C_PERIODO,
  'nota-credito-e': NOTA_CREDITO_E,
  'nota-credito-fce-a': NOTA_CREDITO_FCE_A,
  'nota-debito-a': NOTA_DEBITO_A,
  'nota-debito-e': NOTA_DEBITO_E,
  'recibo-c': RECIBO_C,
  'recibo-c-items': RECIBO_C_ITEMS,
} as const satisfies Readonly<Record<string, InvoicePdfData>>;
