import { ArcaError } from '../../arca/transport/errors.js';

import { distribute, divideHalfEven, fromCents, multiply, readDecimal, toCents } from './decimal.js';

/** Un importe: `1500.5` o `'1500.50'`. Con texto no hay sorpresas de punto flotante si viene de una cuenta. */
export type Importe = number | string;

/** En por ciento. Las que admite ARCA. */
export type AlicuotaIva = 0 | 2.5 | 5 | 10.5 | 21 | 27;

export type Descuento =
  | { readonly importe: Importe; readonly porcentaje?: never }
  | { readonly importe?: never; readonly porcentaje: Importe };

interface ItemSinIva {
  /** 1 si no va. Hasta 6 decimales. */
  readonly cantidad?: Importe;
  /** Para el PDF: ARCA no la recibe. */
  readonly descripcion?: string;
  /** Sobre este ítem. */
  readonly descuento?: Descuento;
  /** El de una unidad. Hasta 6 decimales. */
  readonly precio: Importe;
  /** Para el PDF, como `hora` o `kg`. */
  readonly unidad?: string;
}

interface ItemConIva extends ItemSinIva {
  readonly iva: AlicuotaIva | 'exento' | 'no gravado';
}

interface VentaBase<Item> {
  /** Sobre el total. Con varias alícuotas se reparte según lo que pesa cada una. */
  readonly descuento?: Descuento;
  readonly items: readonly Item[];
}

/** Un comprobante que discrimina el IVA. */
export interface VentaConIva extends VentaBase<ItemConIva> {
  readonly letra: 'A' | 'B' | 'M';
  /** Si los precios y los descuentos en pesos ya tienen el IVA adentro. */
  readonly preciosConIva: boolean;
}

/** Una C no lleva IVA, exento ni no gravado: todo va como neto. */
export interface VentaSinIva extends VentaBase<ItemSinIva> {
  readonly letra: 'C';
}

export interface Importes {
  /** Una por alícuota, de menor a mayor. Vacía si no hay nada gravado. */
  readonly alicuotas: readonly { readonly importe: number; readonly iva: AlicuotaIva; readonly neto: number }[];
  readonly exento: number;
  /** El importe de cada ítem, en el orden en que vinieron y antes del descuento sobre el total. */
  readonly items: readonly number[];
  readonly iva: number;
  readonly neto: number;
  readonly noGravado: number;
  readonly total: number;
}

type Destination = ItemConIva['iva'] | 'sin IVA';

/** La tasa en milésimos: 10,5 % es 105. */
const RATES: readonly (readonly [rate: AlicuotaIva, thousandths: bigint])[] = [
  [0, 0n],
  [2.5, 25n],
  [5, 50n],
  [10.5, 105n],
  [21, 210n],
  [27, 270n],
];
const DESTINATIONS: ReadonlySet<unknown> = new Set([...RATES.map(([rate]) => rate), 'exento', 'no gravado']);
const DECIMALS = { amount: 2, factor: 6 } as const;
/** ARCA admite 13 enteros y 2 decimales. */
const MAX_CENTS = 10n ** 15n;

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });
const sum = (values: readonly bigint[]): bigint => values.reduce((total, value) => total + value, 0n);

/** Cuánto se descuenta de `cents`, en centavos. */
function discountOf(discount: Descuento | undefined, cents: bigint, of: string): bigint {
  if (!discount) {
    return 0n;
  }

  if ((discount.importe === undefined) === (discount.porcentaje === undefined)) {
    throw invalid(`El descuento ${of} lleva \`importe\` o \`porcentaje\`, uno de los dos.`);
  }

  if (discount.importe !== undefined) {
    const amount = toCents(readDecimal(discount.importe, `El descuento ${of}`, DECIMALS.amount));

    if (amount > cents) {
      throw invalid(`El descuento ${of} es más que su importe.`);
    }

    return amount;
  }

  const percentage = readDecimal(discount.porcentaje, `El descuento ${of}`, DECIMALS.factor);

  if (percentage.units > 100n * 10n ** BigInt(percentage.scale)) {
    throw invalid(`El descuento ${of} no puede pasar el 100 %.`);
  }

  const { scale, units } = multiply({ scale: 2, units: cents }, percentage);

  return toCents({ scale: scale + 2, units });
}

function readItem({ cantidad = 1, descuento, precio }: ItemSinIva, index: number): bigint {
  const of = `del ítem ${index + 1}`;
  const cents = toCents(
    multiply(
      readDecimal(precio, `El precio ${of}`, DECIMALS.factor),
      readDecimal(cantidad, `La cantidad ${of}`, DECIMALS.factor),
    ),
  );

  return cents - discountOf(descuento, cents, of);
}

function destinationOf(venta: VentaConIva | VentaSinIva, item: ItemConIva | ItemSinIva, index: number): Destination {
  const iva = 'iva' in item ? item.iva : undefined;

  if (venta.letra === 'C') {
    if (iva !== undefined) {
      throw invalid(`El ítem ${index + 1} no puede llevar \`iva\`: una C no lo discrimina.`);
    }

    return 'sin IVA';
  }

  // Los tipos ya lo piden; desde JavaScript, un ítem sin alícuota saldría mal declarado.
  if (iva === undefined || !DESTINATIONS.has(iva)) {
    throw invalid(`El \`iva\` del ítem ${index + 1} tiene que ser 0, 2.5, 5, 10.5, 21, 27, 'exento' o 'no gravado'.`);
  }

  return iva;
}

/** El neto y el IVA de lo vendido con una alícuota. Con el IVA adentro, las dos partes suman siempre `cents`. */
function splitIva(
  cents: bigint,
  thousandths: bigint,
  included: boolean,
): { readonly iva: bigint; readonly net: bigint } {
  if (included) {
    const net = divideHalfEven(cents * 1000n, 1000n + thousandths);

    return { iva: cents - net, net };
  }

  return { iva: divideHalfEven(cents * thousandths, 1000n), net: cents };
}

/**
 * Los importes que pide ARCA a partir de los precios. El IVA se calcula una vez por alícuota, no por ítem, y las partes
 * suman siempre el total. Redondea a centavos con la mitad al par, como dice el manual.
 */
export function calcularImportes(venta: VentaConIva | VentaSinIva): Importes {
  if (venta.items.length === 0) {
    throw invalid('Falta al menos un ítem.');
  }

  // Los tipos ya lo piden. Desde JavaScript, suponerlo cambiaría el total sin que nadie lo note.
  if (venta.letra !== 'C' && typeof venta.preciosConIva !== 'boolean') {
    throw invalid('Falta decir si los precios tienen el IVA adentro: `preciosConIva` es true o false.');
  }

  const items = venta.items.map((item, index) => ({
    cents: readItem(item, index),
    destination: destinationOf(venta, item, index),
  }));
  const groups = new Map<Destination, bigint>();

  for (const { cents, destination } of items) {
    groups.set(destination, (groups.get(destination) ?? 0n) + cents);
  }

  const amounts = [...groups.values()];
  const discounts = distribute(discountOf(venta.descuento, sum(amounts), 'del total'), amounts);
  const discounted = new Map([...groups].map(([key, cents], index) => [key, cents - (discounts[index] ?? 0n)]));
  const rates = RATES.flatMap(([rate, thousandths]) => {
    const cents = discounted.get(rate) ?? 0n;

    return cents > 0n ? [{ rate, ...splitIva(cents, thousandths, venta.letra !== 'C' && venta.preciosConIva) }] : [];
  });
  const exempt = discounted.get('exento') ?? 0n;
  const untaxed = discounted.get('no gravado') ?? 0n;
  const net = sum(rates.map((rate) => rate.net)) + (discounted.get('sin IVA') ?? 0n);
  const iva = sum(rates.map((rate) => rate.iva));
  const total = net + iva + exempt + untaxed;

  if (total >= MAX_CENTS) {
    throw invalid('El total tiene más de 13 enteros: ARCA no lo admite.');
  }

  return {
    alicuotas: rates.map((rate) => ({ importe: fromCents(rate.iva), iva: rate.rate, neto: fromCents(rate.net) })),
    exento: fromCents(exempt),
    items: items.map(({ cents }) => fromCents(cents)),
    iva: fromCents(iva),
    neto: fromCents(net),
    noGravado: fromCents(untaxed),
    total: fromCents(total),
  };
}
