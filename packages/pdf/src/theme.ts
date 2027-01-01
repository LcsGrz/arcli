import { createRequire } from 'node:module';

/**
 * El tema: todo lo visual del PDF que se puede cambiar sin tocar lo que exige ARCA. Lo obligatorio (letra y código del
 * comprobante, CAE y su vencimiento, QR y leyendas) no sale de acá: tiene medidas y color fijos en `arca.ts`, para que
 * ningún tema lo pueda esconder. Los demás datos (emisor, receptor, número, importes) sí toman su color y su cuerpo del
 * tema, así que `resolveTheme` rechaza el que los deje ilegibles.
 *
 * Las medidas van en puntos (72 por pulgada), salvo los márgenes de la página, en milímetros.
 */
export type FontSource = Buffer | string;

export type PageSize = 'A4' | 'LEGAL' | 'LETTER';

export interface PdfTheme {
  /** En hexadecimal: "#1f4e79" o "#333". */
  readonly colors: {
    /** Bordes de los recuadros y de la tabla. */
    readonly border: string;
    /** El texto "ARCA" y el nombre del organismo junto al QR. */
    readonly secondary: string;
    /** Fondo del encabezado de la tabla del detalle. */
    readonly tableHeader: string;
    /** Línea entre renglones del detalle. */
    readonly rowDivider: string;
    readonly text: string;
  };
  /** TrueType, OpenType o WOFF (ruta o contenido): se incrustan con solo los caracteres usados. */
  readonly fonts: { readonly bold: FontSource; readonly italic: FontSource; readonly regular: FontSource };
  /** Alto de cada renglón, en veces el cuerpo de la letra. */
  readonly lineHeight: number;
  readonly lines: { readonly border: number; readonly footer: number; readonly rowDivider: number };
  readonly logo: { readonly align: 'center' | 'left' | 'right'; readonly width: number };
  readonly page: { readonly bottomMargin: number; readonly margin: number; readonly size: PageSize };
  /** Cuerpo de la letra de cada parte, en puntos. */
  readonly sizes: {
    readonly banner: number;
    readonly footer: number;
    readonly issuerName: number;
    /** Datos del emisor y del receptor que van en letra chica. */
    readonly small: number;
    readonly receiver: number;
    readonly table: number;
    readonly total: number;
    readonly totals: number;
    readonly voucherDate: number;
    readonly voucherNumber: number;
    readonly voucherTitle: number;
    readonly words: number;
  };
  /** Los textos fijos que no exige ARCA. */
  readonly texts: PdfThemeTexts;
}

export interface PdfThemeTexts {
  readonly activityStart: string;
  readonly address: string;
  readonly amountInWords: string;
  readonly associated: string;
  readonly associatedPeriod: string;
  readonly authorized: string;
  readonly columns: {
    readonly bonusAmount: string;
    readonly bonusPercent: string;
    readonly description: string;
    readonly item: string;
    readonly ivaPercent: string;
    readonly product: string;
    readonly quantity: string;
    readonly subtotal: string;
    readonly subtotalWithoutIva: string;
    readonly total: string;
    readonly unit: string;
    readonly unitPrice: string;
  };
  /** Con `{cotizacion}`, que se reemplaza por la del comprobante. */
  readonly conversion: string;
  readonly copy: string;
  readonly disclaimer: string;
  readonly export: {
    readonly countryCuit: string;
    readonly currency: string;
    readonly destination: string;
    readonly exchangeRate: string;
    readonly incoterms: string;
    readonly paymentDate: string;
    readonly paymentMethod: string;
    readonly receiver: string;
    readonly taxId: string;
  };
  readonly fce: {
    readonly alias: string;
    readonly cancellation: string;
    readonly cbu: string;
    readonly title: string;
    readonly transfer: string;
  };
  readonly grossIncome: string;
  readonly issuerName: string;
  readonly ivaCondition: string;
  readonly observations: string;
  readonly page: string;
  /** El recuadro de `cuentaPago`. */
  readonly paymentAccount: {
    readonly account: string;
    readonly alias: string;
    readonly cbu: string;
    readonly title: string;
  };
  /** El vencimiento del pago cuando no hay condición de venta. */
  readonly paymentDue: string;
  readonly receipt: { readonly concept: string; readonly received: string };
  readonly receiverName: string;
  readonly saleCondition: string;
  readonly servicePeriod: string;
  readonly taxes: {
    readonly amount: string;
    readonly description: string;
    readonly detail: string;
    readonly rate: string;
    /** Los que salen siempre, en cero si no vinieron. Uno que vino y no está acá se agrega abajo. */
    readonly rows: readonly string[];
    readonly title: string;
  };
  readonly totals: {
    readonly currency: string;
    readonly exempt: string;
    readonly iva: string;
    readonly netTaxed: string;
    readonly notTaxed: string;
    readonly otherTaxes: string;
    readonly subtotal: string;
    readonly total: string;
  };
}

/** Un tema parcial: cada parte que falta sale del tema por defecto. */
export type PdfThemeOverrides = DeepPartial<PdfTheme>;

type DeepPartial<T> = {
  readonly [K in keyof T]?: T[K] extends readonly unknown[] | Buffer | string
    ? T[K]
    : T[K] extends object
      ? DeepPartial<T[K]>
      : T[K];
};

const require = createRequire(import.meta.url);

export const DEFAULT_THEME: PdfTheme = {
  colors: { border: '#000000', rowDivider: '#eeeeee', secondary: '#3d3d3d', tableHeader: '#f2f2f2', text: '#000000' },
  // Arimo (OFL-1.1): misma métrica que Arial, la fuente de los comprobantes de ARCA, con latin-ext.
  fonts: {
    bold: require.resolve('@expo-google-fonts/arimo/700Bold/Arimo_700Bold.ttf'),
    italic: require.resolve('@expo-google-fonts/arimo/400Regular_Italic/Arimo_400Regular_Italic.ttf'),
    regular: require.resolve('@expo-google-fonts/arimo/400Regular/Arimo_400Regular.ttf'),
  },
  lineHeight: 1.35,
  lines: { border: 1, footer: 0.75, rowDivider: 0.5 },
  logo: { align: 'left', width: 45 },
  page: { bottomMargin: 18, margin: 10, size: 'A4' },
  sizes: {
    banner: 12,
    footer: 6.75,
    issuerName: 10,
    receiver: 8,
    small: 7.5,
    table: 7.5,
    total: 11,
    totals: 8,
    voucherDate: 9,
    voucherNumber: 11,
    voucherTitle: 13,
    words: 7,
  },
  texts: {
    activityStart: 'Fecha de Inicio de Actividades:',
    address: 'Domicilio:',
    amountInWords: 'Son',
    associated: 'Comprobantes asociados:',
    associatedPeriod: 'Período asociado:',
    authorized: 'Comprobante Autorizado',
    columns: {
      bonusAmount: '$ Bonif.',
      bonusPercent: '%Bonif.',
      description: 'Descripción',
      item: 'Ítem',
      ivaPercent: '%IVA',
      product: 'Producto / Servicio',
      quantity: 'Cantidad',
      subtotal: 'Subtotal',
      subtotalWithoutIva: 'Subtotal s/IVA',
      total: 'Total por ítem',
      unit: 'U. Medida',
      unitPrice: 'Precio unit',
    },
    conversion:
      'El total de este comprobante expresado en moneda de curso legal - Pesos Argentinos - considerándose un tipo de cambio consignado de {cotizacion} asciende a:',
    copy: 'ORIGINAL',
    disclaimer:
      'Esta Administración Federal no se responsabiliza por los datos ingresados en el detalle de la operación.',
    export: {
      countryCuit: 'CUIT País:',
      currency: 'Divisa:',
      destination: 'Destino del Comprobante:',
      exchangeRate: 'Tipo de Cambio:',
      incoterms: 'Incoterms:',
      paymentDate: 'Fecha de Pago:',
      paymentMethod: 'Forma de Pago:',
      receiver: 'Señor(es):',
      taxId: 'ID Impositivo:',
    },
    fce: {
      alias: 'Alias CBU:',
      cancellation: 'Anulación:',
      cbu: 'CBU del Emisor:',
      title: 'Factura de Crédito Electrónica MiPyME (Ley 27.440)',
      transfer: 'Opción de Transferencia:',
    },
    grossIncome: 'Ingresos Brutos:',
    issuerName: 'Razón social:',
    ivaCondition: 'Condición frente al IVA:',
    observations: 'Observaciones:',
    page: 'Pág.',
    paymentAccount: { account: 'Cuenta:', alias: 'Alias:', cbu: 'CBU:', title: 'Para pagar por transferencia' },
    paymentDue: 'Vencimiento de pago:',
    receipt: { concept: 'en concepto de:', received: 'Recibí(mos) la suma de' },
    receiverName: 'Apellido y nombre / Razón Social:',
    saleCondition: 'Cond. Venta:',
    servicePeriod: 'Período facturado:',
    taxes: {
      amount: 'Importe',
      description: 'Descripción',
      detail: 'Detalle',
      rate: 'Alíc. %',
      rows: [
        'Per./Ret. de Impuesto a las Ganancias',
        'Per./Ret. de IVA',
        'Per./Ret. Ingresos Brutos',
        'Impuestos Internos',
        'Impuestos Municipales',
      ],
      title: 'Otros Tributos',
    },
    totals: {
      currency: 'Moneda:',
      exempt: 'Importe Exento:',
      iva: 'IVA',
      netTaxed: 'Importe Neto Gravado:',
      notTaxed: 'Importe Neto No Gravado:',
      otherTaxes: 'Importe Otros Tributos:',
      subtotal: 'Subtotal:',
      total: 'Importe Total:',
    },
  },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !Buffer.isBuffer(value);
}

function merge<T>(base: T, overrides: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(overrides)) {
    return overrides === undefined ? base : (overrides as T);
  }

  const result: Record<string, unknown> = { ...base };

  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) {
      result[key] = merge(base[key], value);
    }
  }

  return result as T;
}

/** Contraste mínimo de un texto con su fondo: el nivel AA de WCAG 2 (1.4.3) para texto normal. */
const MIN_CONTRAST = 4.5;
/** Cuerpo mínimo de la letra, en puntos: apenas menos que el más chico del tema por defecto. */
const MIN_FONT_SIZE = 6;
/** Hasta cuánto se puede agrandar cada cuerpo: más, y los importes se parten. */
const MAX_FONT_SCALE = 1.5;
const PAPER = '#ffffff';

function themeError(message: string): never {
  throw new Error(`El tema del PDF no se puede usar: ${message}`);
}

/** Luminancia relativa de un color hexadecimal (WCAG 2). */
function luminance(color: string): number {
  const digits = color.slice(1);
  const full = digits.length === 3 ? digits.replace(/./g, '$&$&') : digits;
  const [red = 0, green = 0, blue = 0] = [0, 2, 4].map((start) => {
    const channel = Number.parseInt(full.slice(start, start + 2), 16) / 255;

    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(left: string, right: string): number {
  const [light = 0, dark = 0] = [luminance(left), luminance(right)].sort((a, b) => b - a);

  return (light + 0.05) / (dark + 0.05);
}

function assertReadable(name: string, color: string, backgroundName: string, background: string): void {
  const value = contrast(color, background);

  if (value < MIN_CONTRAST) {
    // Truncado, no redondeado: 4,49 no puede decir "4.5 y hace falta 4.5".
    themeError(
      `${name} (${color}) no se lee sobre ${backgroundName} (${background}): el contraste es ${Math.floor(value * 10) / 10} y hace falta ${MIN_CONTRAST} o más.`,
    );
  }
}

function assertRange(name: string, value: number, min: number, max: number): void {
  if (!(value >= min && value <= max)) {
    themeError(`${name} es ${value} y tiene que estar entre ${min} y ${max}.`);
  }
}

/** Rechaza un tema que deje ilegible o saque de la hoja algún dato del comprobante. */
function assertLegible(theme: PdfTheme): void {
  const { colors, lines, page, sizes } = theme;

  for (const [name, color] of Object.entries(colors)) {
    if (!/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color)) {
      themeError(`colors.${name} es "${color}" y tiene que ser un color hexadecimal, como "#1f4e79".`);
    }
  }

  assertReadable('colors.text', colors.text, 'el papel', PAPER);
  assertReadable('colors.secondary', colors.secondary, 'el papel', PAPER);
  assertReadable('colors.text', colors.text, 'colors.tableHeader', colors.tableHeader);

  for (const [name, size] of Object.entries(sizes)) {
    assertRange(
      `sizes.${name}`,
      size,
      MIN_FONT_SIZE,
      DEFAULT_THEME.sizes[name as keyof PdfTheme['sizes']] * MAX_FONT_SCALE,
    );
  }

  for (const [name, width] of Object.entries(lines)) {
    assertRange(`lines.${name}`, width, 0, 3);
  }

  assertRange('lineHeight', theme.lineHeight, 1, 2);
  assertRange('page.margin', page.margin, 5, 25);
  // El pie ("Pág. 1/1") ocupa los últimos 9 mm.
  assertRange('page.bottomMargin', page.bottomMargin, 10, 50);

  if (!theme.texts.conversion.includes('{cotizacion}')) {
    themeError('texts.conversion tiene que incluir {cotizacion}, el tipo de cambio del comprobante.');
  }
}

/**
 * El tema por defecto con lo que traiga `overrides` encima, parte por parte. Falla si el resultado deja algo ilegible:
 * un color de texto sin contraste, un cuerpo demasiado chico o un texto que saca la cotización.
 */
export function resolveTheme(overrides?: PdfThemeOverrides): PdfTheme {
  const theme = merge(DEFAULT_THEME, overrides);

  assertLegible(theme);

  return theme;
}
