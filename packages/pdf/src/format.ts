/** Formatos de los textos del comprobante, iguales a los de la plantilla de `@arcasdk/pdf` 0.2.x. */

const VOUCHER_TYPE_NAMES: Readonly<Record<number, string>> = {
  1: 'FACTURA',
  4: 'RECIBO',
  9: 'RECIBO',
  15: 'RECIBO',
  2: 'NOTA DE DÉBITO',
  3: 'NOTA DE CRÉDITO',
  6: 'FACTURA',
  7: 'NOTA DE DÉBITO',
  8: 'NOTA DE CRÉDITO',
  11: 'FACTURA',
  12: 'NOTA DE DÉBITO',
  13: 'NOTA DE CRÉDITO',
  19: 'FACTURA',
  20: 'NOTA DE DÉBITO',
  21: 'NOTA DE CRÉDITO',
  201: 'FACTURA DE CRÉDITO ELECTRÓNICA MiPyME',
  202: 'NOTA DE DÉBITO ELECTRÓNICA MiPyME',
  203: 'NOTA DE CRÉDITO ELECTRÓNICA MiPyME',
  206: 'FACTURA DE CRÉDITO ELECTRÓNICA MiPyME',
  207: 'NOTA DE DÉBITO ELECTRÓNICA MiPyME',
  208: 'NOTA DE CRÉDITO ELECTRÓNICA MiPyME',
  211: 'FACTURA DE CRÉDITO ELECTRÓNICA MiPyME',
  212: 'NOTA DE DÉBITO ELECTRÓNICA MiPyME',
  213: 'NOTA DE CRÉDITO ELECTRÓNICA MiPyME',
};

/** La letra de cada código de comprobante, para nombrar los asociados ("FACTURA C 00003-00000118"). */
const VOUCHER_LETTERS: readonly (readonly [string, readonly number[]])[] = [
  ['A', [1, 2, 3, 4, 201, 202, 203]],
  ['B', [6, 7, 8, 9, 206, 207, 208]],
  ['C', [11, 12, 13, 15, 211, 212, 213]],
  ['E', [19, 20, 21]],
];

/** Recibos A, B y C: en vez del detalle llevan "Recibí(mos) la suma de…". */
const RECEIPT_TYPES: ReadonlySet<number> = new Set([4, 9, 15]);
/** Facturas y notas de crédito electrónica MiPyME. */
const FCE_TYPES: ReadonlySet<number> = new Set([201, 202, 203, 206, 207, 208, 211, 212, 213]);

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = { DOL: 'US$', PES: '$' };
const CURRENCY_NAMES: Readonly<Record<string, string>> = {
  DOL: 'DÓLARES ESTADOUNIDENSES (USD)',
  PES: 'PESOS ARGENTINOS (ARS)',
};
const CURRENCY_ISO: Readonly<Record<string, string>> = { DOL: 'USD', PES: 'ARS' };

export function isReceipt(type: number): boolean {
  return RECEIPT_TYPES.has(type);
}

export function isFce(type: number): boolean {
  return FCE_TYPES.has(type);
}

function voucherTitle(type: number, description?: string): string {
  return description || VOUCHER_TYPE_NAMES[type] || 'COMPROBANTE';
}

/** El título con la letra ("FACTURA C"); la E de ARCA lo muestra sin letra ("FACTURA DE EXPORTACIÓN"). */
export function voucherHeading(data: { cbteDescripcion?: string; cbteLetra: string; cbteTipo: number }): string {
  const title = voucherTitle(data.cbteTipo, data.cbteDescripcion);

  return data.cbteLetra === 'E' ? title : `${title} ${data.cbteLetra}`;
}

/** El nombre de un comprobante asociado, con su letra si se conoce el código. */
export function associatedTitle(type: number): string {
  const letter = VOUCHER_LETTERS.find(([, types]) => types.includes(type))?.[0];

  return letter ? `${voucherTitle(type)} ${letter}` : voucherTitle(type);
}

/** yyyymmdd (o yyyy-mm-dd) -> dd/mm/yyyy; cualquier otra cosa sale tal cual. */
export function formatDate(date: string): string {
  const clean = date.replaceAll('-', '');

  return clean.length === 8 ? `${clean.slice(6, 8)}/${clean.slice(4, 6)}/${clean.slice(0, 4)}` : date;
}

export function formatVoucherNumber(pointOfSale: number, number: number): string {
  return `${String(pointOfSale).padStart(5, '0')}-${String(number).padStart(8, '0')}`;
}

export function formatCuit(cuit: string): string {
  const clean = cuit.replaceAll('-', '');

  return clean.length === 11 ? `${clean.slice(0, 2)}-${clean.slice(2, 10)}-${clean.slice(10)}` : cuit;
}

/** Un documento de 11 dígitos se muestra como CUIT. */
export function formatDocument(number: string): string {
  return number.length === 11 ? formatCuit(number) : number;
}

/** 1234567.891 -> "1.234.567,89" */
function formatNumber(value: number): string {
  const [integer = '0', decimals = '00'] = value.toFixed(2).split('.');

  return `${integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${decimals}`;
}

export function formatMoney(value: number, currency?: string): string {
  return `${(currency && CURRENCY_SYMBOLS[currency]) || '$'} ${formatNumber(value)}`;
}

export function currencyName(currency?: string): string {
  return (currency && CURRENCY_NAMES[currency]) || (currency ? currency : 'PESOS ARGENTINOS (ARS)');
}

/** "DÓLARES ESTADOUNIDENSES" (sin el código), para "Moneda:". */
export function currencyShortName(currency?: string): string {
  return currencyName(currency).split(' (')[0] ?? '';
}

/** El código ISO de la moneda de ARCA, o el código de ARCA si no se conoce. */
export function currencyIso(currency?: string): string {
  return (currency && CURRENCY_ISO[currency]) || currency || 'ARS';
}

/** Un número con coma decimal, sin separador de miles y con `digits` decimales: "1515,500000", como la E de ARCA. */
export function formatDecimal(value: number, digits: number): string {
  return value.toFixed(digits).replace('.', ',');
}

const UNITS = [
  '',
  'un',
  'dos',
  'tres',
  'cuatro',
  'cinco',
  'seis',
  'siete',
  'ocho',
  'nueve',
  'diez',
  'once',
  'doce',
  'trece',
  'catorce',
  'quince',
  'dieciséis',
  'diecisiete',
  'dieciocho',
  'diecinueve',
  'veinte',
  'veintiún',
  'veintidós',
  'veintitrés',
  'veinticuatro',
  'veinticinco',
  'veintiséis',
  'veintisiete',
  'veintiocho',
  'veintinueve',
];
const TENS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const HUNDREDS = [
  '',
  'ciento',
  'doscientos',
  'trescientos',
  'cuatrocientos',
  'quinientos',
  'seiscientos',
  'setecientos',
  'ochocientos',
  'novecientos',
];

function below1000(n: number): string {
  if (n < 30) {
    return UNITS[n] ?? '';
  }

  if (n < 100) {
    const unit = n % 10;

    return unit === 0 ? (TENS[n / 10] ?? '') : `${TENS[Math.floor(n / 10)]} y ${UNITS[unit]}`;
  }

  if (n === 100) {
    return 'cien';
  }

  const rest = n % 100;

  return `${HUNDREDS[Math.floor(n / 100)]}${rest === 0 ? '' : ` ${below1000(rest)}`}`;
}

function integerToWords(n: number): string {
  if (n < 1000) {
    return below1000(n);
  }

  if (n < 1_000_000) {
    const thousands = Math.floor(n / 1000);
    const rest = n % 1000;
    const head = thousands === 1 ? 'mil' : `${below1000(thousands)} mil`;

    return rest === 0 ? head : `${head} ${below1000(rest)}`;
  }

  const millions = Math.floor(n / 1_000_000);
  const rest = n % 1_000_000;
  const head = millions === 1 ? 'un millón' : `${integerToWords(millions)} millones`;

  return rest === 0 ? head : `${head} ${integerToWords(rest)}`;
}

/** 15000.5 -> "QUINCE MIL CON 50/100", como el "Son ..." de los comprobantes de ARCA. */
export function amountToWords(value: number): string {
  const cents = Math.round(Math.abs(value) * 100);
  const integer = Math.floor(cents / 100);
  const fraction = `${String(cents % 100).padStart(2, '0')}/100`;

  return `${integer === 0 ? 'CERO' : integerToWords(integer).toUpperCase()} CON ${fraction}`;
}
