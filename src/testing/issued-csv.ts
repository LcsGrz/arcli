/**
 * El CSV de "Mis Comprobantes" de ARCA, inventado: las mismas columnas, separador, fechas e importes que el de verdad,
 * con los comprobantes que pida cada test. Todos los datos son ficticios.
 *
 * Una B o una C viene con el neto y el IVA en 0 y las alícuotas vacías, aunque el total no sea 0: es lo que sale por
 * defecto. Las notas de crédito vienen en positivo.
 */

type AliquotName = '0%' | '2,5%' | '5%' | '10,5%' | '21%' | '27%';

/** Los importes, en centavos. */
export interface CsvVoucher {
  /** Las que no están van vacías. */
  readonly alicuotas?: Partial<Record<AliquotName, { readonly iva?: number; readonly neto: number }>>;
  readonly cae: string;
  readonly cotizacion?: string;
  /** Los tres del emisor, solo en el de recibidos. */
  readonly emisorNombre?: string;
  readonly emisorNumero?: string;
  readonly emisorTipo?: number;
  readonly exento?: number;
  /** `AAAA-MM-DD`. */
  readonly fecha?: string;
  readonly iva?: number;
  readonly moneda?: string;
  readonly neto?: number;
  readonly noGravado?: number;
  readonly numero: number;
  /** Por defecto, el mismo que `numero`. */
  readonly numeroHasta?: number;
  readonly puntoVenta?: number;
  /** Lo que dice la celda de esas columnas, tal cual, en lugar de lo que saldría. */
  readonly raw?: Readonly<Record<string, string>>;
  readonly receptorNombre?: string;
  readonly receptorNumero?: string;
  readonly receptorTipo?: number;
  readonly tipo?: number;
  readonly total: number;
  readonly tributos?: number;
}

export interface CsvOptions {
  readonly bom?: boolean;
  readonly newline?: '\n' | '\r\n';
  /** Las columnas en ese orden; una que ARCA no trae va vacía. */
  readonly reorder?: (columns: readonly string[]) => readonly string[];
}

const ALIQUOTS: readonly AliquotName[] = ['0%', '2,5%', '5%', '10,5%', '21%', '27%'];

const netColumn = (aliquot: AliquotName) => `Imp. Neto Gravado IVA ${aliquot}`;
const vatColumn = (aliquot: AliquotName) => `IVA ${aliquot}`;

const NUMBERING = [
  'Fecha de Emisión',
  'Tipo de Comprobante',
  'Punto de Venta',
  'Número Desde',
  'Número Hasta',
  'Cód. Autorización',
];

const AMOUNTS = [
  'Tipo Cambio',
  'Moneda',
  // La de 0 % no tiene columna de IVA.
  ...ALIQUOTS.flatMap((aliquot) =>
    aliquot === '0%' ? [netColumn(aliquot)] : [vatColumn(aliquot), netColumn(aliquot)],
  ),
  'Imp. Neto Gravado Total',
  'Imp. Neto No Gravado',
  'Imp. Op. Exentas',
  'Otros Tributos',
  'Total IVA',
  'Imp. Total',
];

/** Las 28 columnas de emitidos. */
export const ISSUED_COLUMNS: readonly string[] = [
  ...NUMBERING,
  'Tipo Doc. Receptor',
  'Nro. Doc. Receptor',
  'Denominación Receptor',
  ...AMOUNTS,
];

/** Las 30 de recibidos: el emisor, y del receptor solo el documento. */
const RECEIVED_COLUMNS: readonly string[] = [
  ...NUMBERING,
  'Tipo Doc. Emisor',
  'Nro. Doc. Emisor',
  'Denominación Emisor',
  'Tipo Doc. Receptor',
  'Nro. Doc. Receptor',
  ...AMOUNTS,
];

/** `169210` es `1692,10`: coma decimal y sin separador de miles. */
const amount = (cents: number) => `${Math.trunc(cents / 100)},${String(cents % 100).padStart(2, '0')}`;

function cellsOf(voucher: CsvVoucher): Readonly<Record<string, string>> {
  const { alicuotas = {}, numero } = voucher;

  return {
    'Cód. Autorización': voucher.cae,
    'Denominación Emisor': voucher.emisorNombre ?? 'PROVEEDOR DE PRUEBA SA',
    'Denominación Receptor': voucher.receptorNombre ?? '',
    'Fecha de Emisión': voucher.fecha ?? '2026-10-05',
    'Imp. Neto Gravado Total': amount(voucher.neto ?? 0),
    'Imp. Neto No Gravado': amount(voucher.noGravado ?? 0),
    'Imp. Op. Exentas': amount(voucher.exento ?? 0),
    'Imp. Total': amount(voucher.total),
    Moneda: voucher.moneda ?? '$',
    'Nro. Doc. Emisor': voucher.emisorNumero ?? '30712345671',
    'Nro. Doc. Receptor': voucher.receptorNumero ?? '0',
    'Número Desde': String(numero),
    'Número Hasta': String(voucher.numeroHasta ?? numero),
    'Otros Tributos': amount(voucher.tributos ?? 0),
    'Punto de Venta': String(voucher.puntoVenta ?? 3),
    'Tipo Cambio': voucher.cotizacion ?? '1',
    'Tipo Doc. Emisor': String(voucher.emisorTipo ?? 80),
    'Tipo Doc. Receptor': String(voucher.receptorTipo ?? 99),
    'Tipo de Comprobante': String(voucher.tipo ?? 11),
    'Total IVA': amount(voucher.iva ?? 0),
    ...Object.fromEntries(
      Object.entries(alicuotas).flatMap(([aliquot, { iva, neto }]) => [
        [netColumn(aliquot as AliquotName), amount(neto)],
        ...(iva === undefined ? [] : [[vatColumn(aliquot as AliquotName), amount(iva)]]),
      ]),
    ),
    ...voucher.raw,
  };
}

const quoted = (value: string) => `"${value.replaceAll('"', '""')}"`;
const cell = (value: string) => (/[;"\r\n]/.test(value) ? quoted(value) : value);

function toCsv(
  columns: readonly string[],
  vouchers: readonly CsvVoucher[],
  { bom = false, newline = '\n', reorder = (same) => same }: CsvOptions,
): string {
  const written = reorder(columns);
  const lines = vouchers.map((voucher) => {
    const cells = cellsOf(voucher);

    return written.map((column) => cell(cells[column] ?? '')).join(';');
  });

  return `${bom ? '\uFEFF' : ''}${[written.map(quoted).join(';'), ...lines].map((line) => line + newline).join('')}`;
}

export const issuedCsv = (vouchers: readonly CsvVoucher[], options: CsvOptions = {}): string =>
  toCsv(ISSUED_COLUMNS, vouchers, options);

export const receivedCsv = (vouchers: readonly CsvVoucher[]): string => toCsv(RECEIVED_COLUMNS, vouchers, {});

/** Una Factura A de $ 1.000 + 21 % a una empresa. */
export const invoiceA = (changes: Partial<CsvVoucher> & Pick<CsvVoucher, 'cae' | 'numero'>): CsvVoucher => ({
  alicuotas: { '21%': { iva: 21_000, neto: 100_000 } },
  iva: 21_000,
  neto: 100_000,
  receptorNombre: 'CLIENTE DE PRUEBA SA',
  receptorNumero: '30712345671',
  receptorTipo: 80,
  tipo: 1,
  total: 121_000,
  ...changes,
});
