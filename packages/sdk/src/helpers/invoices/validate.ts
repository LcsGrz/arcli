import { ArcaError } from '../../arca/transport/errors.js';
import { calcularImportes, type Importes } from '../amounts/amounts.js';
import { multiply, readDecimal, toCents } from '../amounts/decimal.js';
import { RECEIVES_A } from '../registry/letter.js';
import { addDays, todayInArgentina } from '../validation/dates.js';
import { isDate } from '../validation/shape.js';

import { CODES, FCE_CODES, prepare, shapeChecks } from './mapping.js';
import type { CondicionIva, Venta } from './types.js';

export interface Problema {
  /** Dónde está, como se escribe en la venta: `servicio.hasta`. Vacío si no es de un dato solo. */
  readonly campo: string;
  /** El error con el que ARCA la rechazaría. Falta si ni siquiera se podría mandar. */
  readonly codigo?: number;
  readonly mensaje: string;
}

export interface OpcionesValidar {
  /** El CUIT que factura, para ver que el receptor sea otro. */
  readonly cuit?: number | string;
  /** El día en que se va a emitir, `AAAA-MM-DD`. Hoy en Argentina, si no va. */
  readonly hoy?: string;
}

interface Context {
  readonly cuit: string | undefined;
  readonly fecha: string;
  readonly hoy: string;
  /** Falta si los ítems están mal. */
  readonly importes: Importes | undefined;
}

type Rule = (venta: Venta, context: Context) => Problema | undefined;

/** Desde este total en pesos hay que identificar al consumidor final (RG 5700/2025). ARCA testing lo aplica en B y C. */
const IDENTIFY_FROM_CENTS = 1_000_000_000n;
const UNCATEGORIZED_CUIT = '23000000000';
const UNCATEGORIZED_TAX = 13;
/** Valen miles de pesos: con cotización 1 quedan siempre por debajo del 2 % de la oficial. Un yen o un guaraní, no. */
const STRONG_CURRENCIES: ReadonlySet<string> = new Set(['060', 'DOL']);

const attempt = <T>(read: () => T): T | undefined => {
  try {
    return read();
  } catch {
    return undefined;
  }
};
const onlyDigits = (value: number | string): string => String(value).replace(/\D/g, '');
const areDates = (...values: readonly (string | undefined)[]): boolean =>
  values.every((value) => value !== undefined && isDate(value));

/**
 * Entre qué fechas ARCA acepta un comprobante emitido `hoy` (errores 10016 y 10152): sirve para un selector. Los
 * productos llegan a 5 días para cada lado, y para adelante sin pasar de mes; con servicios son 10.
 */
export function fechasValidas(
  concepto: NonNullable<Venta['concepto']> = 'productos',
  hoy: string = todayInArgentina(Date.now()),
): { readonly desde: string; readonly hasta: string } {
  if (concepto !== 'productos') {
    return { desde: addDays(hoy, -10), hasta: addDays(hoy, 10) };
  }

  const latest = addDays(hoy, 5);
  const [year, month] = hoy.split('-').map(Number);
  const endOfMonth = new Date(Date.UTC(year ?? 0, month ?? 0, 0)).toISOString().slice(0, 10);

  return { desde: addDays(hoy, -5), hasta: latest < endOfMonth ? latest : endOfMonth };
}

/** @internal Una FCE, hasta 5 días para atrás y 1 para adelante, sin pasar de mes. También en servicios. */
export function fceDates(hoy: string): { readonly desde: string; readonly hasta: string } {
  const { desde, hasta } = fechasValidas('productos', hoy);
  const tomorrow = addDays(hoy, 1);

  return { desde, hasta: tomorrow < hasta ? tomorrow : hasta };
}

/** Los tipos de comprobante que puede corregir una nota de esa letra (error 10040): los de la misma. */
export const tiposAsociables = (letra: Venta['letra']): readonly number[] => Object.values(CODES[letra]);

/** Los números son los errores de WSFEv1 v4.7; están probados contra ARCA testing. */
const RULES: readonly Rule[] = [
  ({ concepto, fce }, { fecha, hoy }) => {
    const { desde, hasta } = fce ? fceDates(hoy) : fechasValidas(concepto, hoy);

    if (!isDate(fecha) || (fecha >= desde && fecha <= hasta)) return undefined;

    // Si no pasa los 5 días, lo que la deja afuera es el mes.
    const isOtherMonth = fecha > hasta && fecha <= addDays(hoy, fce ? 1 : 5);

    return {
      campo: 'fecha',
      codigo: isOtherMonth ? 10_152 : 10_016,
      mensaje: `La fecha tiene que estar entre el ${desde} y el ${hasta}.`,
    };
  },
  ({ concepto = 'productos', servicio }) =>
    concepto !== 'productos' && servicio && areDates(servicio.desde, servicio.hasta) && servicio.desde > servicio.hasta
      ? { campo: 'servicio.desde', codigo: 10_032, mensaje: 'El servicio no puede empezar después de terminar.' }
      : undefined,
  ({ concepto = 'productos', fce, servicio }, { fecha }) =>
    concepto !== 'productos' &&
    servicio &&
    // Una nota FCE no manda el vencimiento.
    !(fce && 'anula' in fce) &&
    areDates(servicio.vencimientoPago, fecha) &&
    servicio.vencimientoPago < fecha
      ? {
          campo: 'servicio.vencimientoPago',
          codigo: 10_036,
          mensaje: 'El pago no puede vencer antes de la fecha del comprobante.',
        }
      : undefined,
  ({ letra, receptor }) => {
    const condicion: CondicionIva | undefined = receptor ? receptor.condicionIva : 'consumidor final';

    // Si falta, ya se informa como un dato que falta.
    if (condicion === undefined) return undefined;

    const isValid = letra === 'C' || RECEIVES_A.has(condicion) === (letra !== 'B');

    // Una A sin receptor ya se informa como un dato que falta.
    return isValid || (!receptor && letra !== 'B')
      ? undefined
      : { campo: 'receptor.condicionIva', codigo: 10_243, mensaje: `Una ${letra} no va a: ${condicion}.` };
  },
  ({ receptor }, { cuit }) =>
    receptor && cuit !== undefined && onlyDigits(receptor.documento.numero) === cuit
      ? { campo: 'receptor.documento', codigo: 10_069, mensaje: 'El receptor no puede ser quien emite.' }
      : undefined,
  ({ moneda, receptor, tributos }, { importes }) => {
    if (receptor || !importes) return undefined;

    const taxCents = (tributos ?? []).reduce((sum, { importe }) => sum + toCents(readDecimal(importe, '', 2)), 0n);
    const total = { scale: 2, units: BigInt(Math.round(importes.total * 100)) + taxCents };
    const pesos = toCents(multiply(total, readDecimal(moneda?.cotizacion ?? 1, '', 15)));

    return pesos >= IDENTIFY_FROM_CENTS
      ? {
          campo: 'receptor',
          codigo: 10_015,
          mensaje: 'Desde $ 10.000.000 hay que identificar al consumidor final.',
        }
      : undefined;
  },
  ({ clase, letra, receptor, tributos }, { importes }) =>
    letra === 'B' &&
    clase !== 'recibo' &&
    receptor &&
    onlyDigits(receptor.documento.numero) === UNCATEGORIZED_CUIT &&
    importes &&
    importes.neto + importes.iva > 0 &&
    !tributos?.some(({ id }) => id === UNCATEGORIZED_TAX)
      ? {
          campo: 'tributos',
          codigo: 10_067,
          mensaje: 'A un no categorizado se le percibe IVA: falta el tributo 13.',
        }
      : undefined,
  ({ concepto = 'productos', fce, servicio }, { fecha, hoy }) => {
    if (!fce || 'anula' in fce) return undefined;

    const isProduct = concepto === 'productos';
    const due = isProduct ? fce.vencimientoPago : servicio?.vencimientoPago;

    return due !== undefined && areDates(due, fecha) && (due < fecha || due < hoy)
      ? {
          campo: isProduct ? 'fce.vencimientoPago' : 'servicio.vencimientoPago',
          codigo: 10_164,
          mensaje: 'El pago de una FCE no puede vencer antes de hoy ni de la fecha de la factura.',
        }
      : undefined;
  },
  ({ asociado, fce, letra }) =>
    fce &&
    asociado &&
    !('periodo' in asociado) &&
    letra !== 'M' &&
    !Object.values(FCE_CODES[letra]).includes(asociado.tipo)
      ? {
          campo: 'asociado.tipo',
          codigo: 10_156,
          mensaje: `Una nota FCE ${letra} corrige una FCE ${letra}.`,
        }
      : undefined,
  ({ asociado, fce, letra }) =>
    fce &&
    'anula' in fce &&
    !fce.anula &&
    asociado &&
    !('periodo' in asociado) &&
    letra !== 'M' &&
    [FCE_CODES[letra]['nota de credito'], FCE_CODES[letra]['nota de debito']].includes(asociado.tipo)
      ? {
          campo: 'asociado.tipo',
          codigo: 10_157,
          mensaje: 'Una nota FCE que no anula corrige la factura, no otra nota.',
        }
      : undefined,
  ({ asociado, fce }, { fecha }) =>
    fce && asociado && !('periodo' in asociado) && areDates(asociado.fecha, fecha) && (asociado.fecha ?? '') > fecha
      ? {
          campo: 'asociado.fecha',
          codigo: 10_159,
          mensaje: 'La nota FCE no puede ser anterior al comprobante que corrige.',
        }
      : undefined,
  ({ asociado, fce, letra }) => {
    if (fce || !asociado || 'periodo' in asociado) return undefined;

    const { tipo } = asociado;
    const other = (['A', 'B', 'C', 'M'] as const).find((candidate) => tiposAsociables(candidate).includes(tipo));
    // Entre A y M no está probado: decide ARCA. También con un tipo que el SDK no conoce.
    const isClear = other !== undefined && ![other, letra].every((each) => each === 'A' || each === 'M');

    return isClear && other !== letra
      ? {
          campo: 'asociado.tipo',
          codigo: 10_040,
          mensaje: `Una nota ${letra} corrige un comprobante ${letra}, no ${other}.`,
        }
      : undefined;
  },
  ({ asociado }) =>
    asociado && 'periodo' in asociado && areDates(asociado.periodo.desde) && asociado.periodo.desde < '2006-01-01'
      ? {
          campo: 'asociado.periodo.desde',
          codigo: 10_206,
          mensaje: 'El período asociado no puede empezar antes del 2006.',
        }
      : undefined,
  ({ asociado }) =>
    asociado &&
    'periodo' in asociado &&
    areDates(asociado.periodo.desde, asociado.periodo.hasta) &&
    asociado.periodo.desde > asociado.periodo.hasta
      ? {
          campo: 'asociado.periodo.desde',
          codigo: 10_207,
          mensaje: 'El período asociado no puede empezar después de terminar.',
        }
      : undefined,
  ({ asociado }, { fecha }) =>
    asociado && 'periodo' in asociado && areDates(asociado.periodo.hasta, fecha) && asociado.periodo.hasta > fecha
      ? {
          campo: 'asociado.periodo.hasta',
          codigo: 10_208,
          mensaje: 'El período asociado no puede terminar después de la fecha de la nota.',
        }
      : undefined,
  ({ moneda }) =>
    moneda?.codigo === 'PES' && moneda.cotizacion !== 1
      ? { campo: 'moneda.cotizacion', codigo: 10_039, mensaje: 'En pesos la cotización es 1.' }
      : undefined,
  ({ moneda }) =>
    moneda && STRONG_CURRENCIES.has(moneda.codigo) && moneda.cotizacion === 1
      ? {
          campo: 'moneda.cotizacion',
          codigo: 10_119,
          mensaje: 'La cotización no puede ser 1: son los pesos que vale una unidad.',
        }
      : undefined,
];

/** El problema de una revisión que falla con un error. Desde JavaScript puede faltar un dato, y eso es un `TypeError`. */
function toProblem(campo: string, check: () => unknown): Problema | undefined {
  try {
    check();

    return undefined;
  } catch (error) {
    if (error instanceof ArcaError) return { campo, mensaje: error.message };
    if (error instanceof TypeError) return { campo, mensaje: 'Falta un dato, o es de otro tipo.' };

    throw error;
  }
}

/**
 * Revisa una venta sin hablar con ARCA y devuelve todo lo que está mal; vacío si no encontró nada. Mira la forma de los
 * datos y las reglas fijas. Lo que depende de ARCA no: el punto de venta, la numeración, la cotización del día o si el
 * CUIT existe.
 */
export function validar(venta: Venta, opciones: OpcionesValidar = {}): readonly Problema[] {
  const { hoy = todayInArgentina(Date.now()) } = opciones;

  if (!isDate(hoy)) {
    throw new ArcaError('ENTRADA_INVALIDA', '`hoy` tiene que ser AAAA-MM-DD, de un día que exista.', {
      enviado: false,
    });
  }

  const context: Context = {
    cuit: opciones.cuit === undefined ? undefined : onlyDigits(opciones.cuit),
    fecha: venta.fecha ?? hoy,
    hoy,
    importes: attempt(() => calcularImportes(venta)),
  };
  const shape = shapeChecks(venta).flatMap(([campo, check]) => toProblem(campo, check) ?? []);
  // Una regla sobre un dato roto no dice nada nuevo: el dato ya está informado.
  const rejected = RULES.flatMap((rule) => attempt(() => rule(venta, context)) ?? []);
  const unwritable =
    shape.length === 0 ? toProblem('', () => prepare(venta, context.cuit ?? '', Date.now())) : undefined;

  return [...shape, ...rejected, ...(unwritable ? [unwritable] : [])];
}
