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
  // Los A "operación sujeta a retención" (RG 5762/2025).
  51: 'FACTURA',
  52: 'NOTA DE DÉBITO',
  53: 'NOTA DE CRÉDITO',
  54: 'RECIBO',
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
  ['A', [1, 2, 3, 4, 51, 52, 53, 54, 201, 202, 203]],
  ['B', [6, 7, 8, 9, 206, 207, 208]],
  ['C', [11, 12, 13, 15, 211, 212, 213]],
  ['E', [19, 20, 21]],
];

/** Recibos A (también el sujeto a retención), B y C: en vez del detalle llevan "Recibí(mos) la suma de…". */
const RECEIPT_TYPES: ReadonlySet<number> = new Set([4, 9, 15, 54]);
/** Facturas y notas de crédito electrónica MiPyME. */
const FCE_TYPES: ReadonlySet<number> = new Set([201, 202, 203, 206, 207, 208, 211, 212, 213]);

const LOCAL_CURRENCY = 'PES';

interface KnownCurrency {
  readonly iso: string;
  readonly name?: string;
}

/**
 * Las monedas que se imprimen bien aunque quien llama no mande `monedaIso` ni `monedaNombre`: las más usadas de la
 * tabla de ARCA. No es la lista completa a propósito: la tiene quien llama.
 */
const KNOWN_CURRENCIES: ReadonlyMap<string, KnownCurrency> = new Map([
  [LOCAL_CURRENCY, { iso: 'ARS', name: 'Pesos argentinos' }],
  ['DOL', { iso: 'USD', name: 'Dólares estadounidenses' }],
  // "Dólar libre EEUU": es la misma moneda, con otro código en la tabla de ARCA.
  ['002', { iso: 'USD', name: 'Dólares estadounidenses' }],
  ['011', { iso: 'UYU', name: 'Pesos uruguayos' }],
  ['012', { iso: 'BRL', name: 'Reales' }],
  ['021', { iso: 'GBP', name: 'Libras esterlinas' }],
  ['029', { iso: 'PYG', name: 'Guaraníes' }],
  ['031', { iso: 'BOB', name: 'Pesos bolivianos' }],
  ['033', { iso: 'CLP', name: 'Pesos chilenos' }],
  ['060', { iso: 'EUR', name: 'Euros' }],
]);

/** Los campos de `InvoicePdfData` que dicen la moneda. */
export interface CurrencyData {
  readonly moneda?: string;
  readonly monedaIso?: string;
  readonly monedaNombre?: string;
}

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

/** "01/10/2026 al 31/10/2026". */
export function formatPeriod(from: string, to: string): string {
  return `${formatDate(from)} al ${formatDate(to)}`;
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

/** 1234567.891 -> "1.234.567,89"; con `digits`, otra cantidad de decimales. */
function formatNumber(value: number, digits = 2): string {
  const [integer = '0', decimals = '00'] = value.toFixed(digits).split('.');

  return `${integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${decimals}`;
}

function resolveCurrency(data: CurrencyData): KnownCurrency {
  const code = data.moneda || LOCAL_CURRENCY;

  return KNOWN_CURRENCIES.get(code) ?? { iso: data.monedaIso || code, name: data.monedaNombre };
}

export function isForeignCurrency(data: CurrencyData): boolean {
  return Boolean(data.moneda) && data.moneda !== LOCAL_CURRENCY;
}

/** El código ISO de la moneda, o el de ARCA si no se conoce. */
export function currencyIso(data: CurrencyData): string {
  return resolveCurrency(data).iso;
}

/** "$" solo para los pesos argentinos, "US$" para el dólar y el código ISO para las demás. */
export function currencySymbol(data: CurrencyData): string {
  if (!isForeignCurrency(data)) {
    return '$';
  }

  const iso = currencyIso(data);

  return iso === 'USD' ? 'US$' : iso;
}

/** El importe con el símbolo de su moneda; sin `data`, en pesos. */
export function formatMoney(value: number, data: CurrencyData = {}): string {
  return `${currencySymbol(data)} ${formatNumber(value)}`;
}

/** Los decimales de un precio unitario, sin los ceros de más: de 2 a 6. */
export function priceDecimals(value: number): number {
  return Math.max(2, value.toFixed(6).replace(/0+$/, '').split('.')[1]?.length ?? 0);
}

/** Un precio unitario con los decimales que trae: "$ 100,00" o "$ 9,917356". */
export function formatUnitPrice(value: number, data: CurrencyData): string {
  return `${currencySymbol(data)} ${formatNumber(value, priceDecimals(value))}`;
}

/** "DÓLARES ESTADOUNIDENSES" (sin el código), para "Moneda:". */
export function currencyShortName(data: CurrencyData): string {
  const { iso, name } = resolveCurrency(data);

  return name?.toUpperCase() ?? iso;
}

/** "DÓLARES ESTADOUNIDENSES (USD)"; sin nombre, solo el código. */
export function currencyName(data: CurrencyData): string {
  const { iso, name } = resolveCurrency(data);

  return name ? `${name.toUpperCase()} (${iso})` : iso;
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
