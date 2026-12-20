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

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = { DOL: 'US$', PES: '$' };
const CURRENCY_NAMES: Readonly<Record<string, string>> = {
  DOL: 'DÓLARES ESTADOUNIDENSES (USD)',
  PES: 'PESOS ARGENTINOS (ARS)',
};
const CURRENCY_ISO: Readonly<Record<string, string>> = { DOL: 'USD', PES: 'ARS' };

export function voucherTitle(type: number, description?: string): string {
  return description || VOUCHER_TYPE_NAMES[type] || 'COMPROBANTE';
}

/** El título con la letra ("FACTURA C"); la E de ARCA lo muestra sin letra ("FACTURA DE EXPORTACIÓN"). */
export function voucherHeading(data: { cbteDescripcion?: string; cbteLetra: string; cbteTipo: number }): string {
  const title = voucherTitle(data.cbteTipo, data.cbteDescripcion);

  return data.cbteLetra === 'E' ? title : `${title} ${data.cbteLetra}`;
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
