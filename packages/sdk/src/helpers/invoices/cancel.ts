import type { Answer, QueryOptions } from '../../arca/services/operation.js';
import type { FECompConsResponse } from '../../arca/services/wsfe/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import type { AlicuotaIva, Importe } from '../amounts/amounts.js';
import { distribute, divideHalfEven, fromCents, readDecimal, toCents } from '../amounts/decimal.js';
import { fromArcaDate, todayInArgentina } from '../validation/dates.js';

import { CODES, CONCEPTS, DOCUMENTS, FCE_CODES, IVA_CONDITIONS, IVA_RATES, UNIDENTIFIED } from './mapping.js';
import type { Clase, CondicionIva, IdentidadComprobante, Receptor, Venta } from './types.js';

export interface OpcionesAnulacion extends QueryOptions {
  /**
   * Solo para una FCE, y obligatorio: `true` si el comprador ya rechazó ese comprobante en el Registro de FCE, `false` si
   * la nota nueva ajusta el saldo de la factura. Se ve con `arca.fce.cuenta`.
   */
  readonly anulaFce?: boolean;
  /** La del receptor, si ARCA no la tiene: en los comprobantes viejos no se informaba. */
  readonly condicionIva?: CondicionIva;
  /** Para anular una parte: cuánto, con IVA y tributos, en la moneda del comprobante. Si falta, todo. */
  readonly importe?: Importe;
}

type Original = Answer<FECompConsResponse>;

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });
const incomplete = (mensaje: string): ArcaError => new ArcaError('RESPUESTA_ILEGIBLE', mensaje, { enviado: true });
/** Lo que manda ARCA son importes con dos decimales. */
const centsOf = (amount = 0): bigint => BigInt(Math.round(amount * 100));

/** El nombre de un código de ARCA. */
function nameOf<Name extends string>(
  table: Readonly<Record<Name, number>>,
  code: number | undefined,
): Name | undefined {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- las claves de la tabla son sus nombres
  return (Object.keys(table) as Name[]).find((name) => table[name] === code);
}

function readType(tipo: number): {
  readonly clase: Clase;
  readonly isFce: boolean;
  readonly letra: Venta['letra'];
} {
  for (const letra of ['A', 'B', 'C', 'M'] as const) {
    const clase = nameOf(CODES[letra], tipo);

    if (clase) return { clase, isFce: false, letra };

    const claseFce = letra === 'M' ? undefined : nameOf(FCE_CODES[letra], tipo);

    if (claseFce) return { clase: claseFce, isFce: true, letra };
  }

  throw invalid('Se anulan comprobantes A, B, C, M y FCE: no los de exportación.');
}

function readReceiver(original: Original, condicionIva: CondicionIva | undefined): Receptor | undefined {
  const { CondicionIVAReceptorId, DocNro, DocTipo } = original;

  if (DocTipo === UNIDENTIFIED) return undefined;

  const tipo = nameOf(DOCUMENTS, DocTipo);
  const condition = nameOf(IVA_CONDITIONS, CondicionIVAReceptorId) ?? condicionIva;

  if (!tipo || DocNro === undefined) {
    throw incomplete(`El receptor tiene un documento que el SDK no conoce: tipo ${DocTipo ?? 'sin informar'}.`);
  }

  if (!condition) {
    throw invalid('ARCA no tiene la condición frente al IVA del receptor: va en `condicionIva`.');
  }

  return { condicionIva: condition, documento: { numero: String(DocNro), tipo } };
}

/** Un ítem por alícuota con el IVA adentro: así, entera o en parte, la nota da justo el total. */
function readAmounts(original: Original, isC: boolean, importe: Importe | undefined) {
  const { ImpNeto, ImpOpEx, ImpTotal, ImpTotConc, Iva, Tributos } = original;
  const taxed = (Iva?.AlicIva ?? []).map(({ BaseImp, Id, Importe }) => {
    const rate = nameOf(IVA_RATES, Id);

    if (rate === undefined)
      throw incomplete(`El original tiene una alícuota de IVA que el SDK no conoce: ${Id ?? '?'}.`);

    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- las claves de IVA_RATES son las alícuotas
    return { cents: centsOf(BaseImp) + centsOf(Importe), iva: Number(rate) as AlicuotaIva };
  });
  const groups = isC
    ? [{ cents: centsOf(ImpNeto), iva: undefined }]
    : [
        ...taxed,
        { cents: centsOf(ImpOpEx), iva: 'exento' as const },
        { cents: centsOf(ImpTotConc), iva: 'no gravado' as const },
      ];
  const taxes = Tributos?.Tributo ?? [];
  const weights = [...groups.map(({ cents }) => cents), ...taxes.map(({ Importe }) => centsOf(Importe))];
  const total = weights.reduce((sum, cents) => sum + cents, 0n);

  if (ImpTotal === undefined || total === 0n || total !== centsOf(ImpTotal)) {
    throw incomplete('Las partes que mandó ARCA no suman el total del original.');
  }

  const part = importe === undefined ? total : toCents(readDecimal(importe, 'El importe a anular', 2));

  if (part === 0n || part > total) {
    throw invalid(`El importe a anular tiene que ser mayor que 0 y hasta ${fromCents(total)}, el total del original.`);
  }

  const parts = distribute(part, weights);

  return {
    items: groups.flatMap(({ iva }, index) => {
      const cents = parts[index] ?? 0n;

      return cents > 0n ? [{ ...(iva === undefined ? {} : { iva }), precio: fromCents(cents) }] : [];
    }),
    tributos: taxes.flatMap(({ Alic, BaseImp, Desc = '', Id }, index) => {
      if (Alic === undefined || BaseImp === undefined || Id === undefined) {
        throw incomplete('ARCA no mandó completo un tributo del original.');
      }

      const cents = parts[groups.length + index] ?? 0n;

      return cents > 0n
        ? [
            {
              alicuota: Alic,
              base: fromCents(divideHalfEven(centsOf(BaseImp) * part, total)),
              descripcion: Desc,
              id: Id,
              importe: fromCents(cents),
            },
          ]
        : [];
    }),
  };
}

function readService(original: Original): Pick<Venta, 'concepto' | 'servicio'> {
  const concepto = nameOf(CONCEPTS, original.Concepto);

  if (concepto === 'productos') return {};

  const desde = fromArcaDate(original.FchServDesde);
  const hasta = fromArcaDate(original.FchServHasta);

  if (!concepto || !desde || !hasta) {
    throw incomplete('ARCA no mandó el concepto o el período del servicio del original.');
  }

  const today = todayInArgentina(Date.now());
  const due = fromArcaDate(original.FchVtoPago) ?? today;

  // El pago no puede vencer antes de la fecha de la nota (10036), y el del original suele haber pasado.
  return { concepto, servicio: { desde, hasta, vencimientoPago: due > today ? due : today } };
}

type Consult = (comprobante: IdentidadComprobante, opciones: QueryOptions) => Promise<Original | undefined>;

/**
 * Lo que corrige la nota nueva. Es el mismo comprobante que se anula, salvo una nota FCE que nadie rechazó: ahí ARCA pide
 * la factura (10156, 10157).
 */
async function readAssociated(
  consult: Consult,
  comprobante: IdentidadComprobante,
  original: Original,
  factura: number | undefined,
  options: QueryOptions,
) {
  const of = ({ numero, puntoVenta, tipo }: IdentidadComprobante, date: string | undefined) => {
    const fecha = fromArcaDate(date);

    return { ...(fecha === undefined ? {} : { fecha }), numero, puntoVenta, tipo };
  };

  if (factura === undefined) return of(comprobante, original.CbteFch);

  const { Nro: numero, PtoVta: puntoVenta } = original.CbtesAsoc?.CbteAsoc?.find(({ Tipo }) => Tipo === factura) ?? {};

  if (numero === undefined || puntoVenta === undefined) {
    throw invalid('Esa nota FCE no corrige una factura: solo se puede anular si el comprador la rechazó.');
  }

  const invoice = { numero, puntoVenta, tipo: factura };

  return of(invoice, (await consult(invoice, options))?.CbteFch);
}

/** El original, con los nombres del SDK y dado vuelta. */
export async function prepareCancellation(
  consult: Consult,
  comprobante: IdentidadComprobante,
  { anulaFce, condicionIva, importe, ...options }: OpcionesAnulacion,
): Promise<Venta> {
  const { puntoVenta, tipo } = comprobante;
  const { clase, isFce, letra } = readType(tipo);

  if (isFce !== (anulaFce !== undefined)) {
    throw invalid(
      isFce ? 'Para una FCE falta `anulaFce`: si el comprador ya la rechazó.' : '`anulaFce` va solo para una FCE.',
    );
  }

  const original = await consult(comprobante, options);

  if (!original) throw invalid('ARCA no tiene ese comprobante: no hay nada que anular.');

  if (original.CbteHasta !== undefined && original.CbteHasta !== original.CbteDesde) {
    throw invalid('Ese número es parte de un resumen de varios comprobantes: no se puede anular solo.');
  }

  const { items, tributos } = readAmounts(original, letra === 'C', importe);
  const receptor = readReceiver(original, condicionIva);
  const { MonCotiz: cotizacion, MonId: codigo } = original;

  if (!codigo || (codigo !== 'PES' && cotizacion === undefined)) {
    throw incomplete('ARCA no mandó la moneda o la cotización del original.');
  }

  const isOpenNote = isFce && clase !== 'factura' && !anulaFce && letra !== 'M';
  const asociado = await readAssociated(
    consult,
    comprobante,
    original,
    isOpenNote ? FCE_CODES[letra].factura : undefined,
    options,
  );

  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- la letra, los ítems y el receptor salen del mismo original
  return {
    asociado,
    clase: clase === 'nota de credito' ? 'nota de debito' : 'nota de credito',
    ...(anulaFce === undefined ? {} : { fce: { anula: anulaFce } }),
    ...readService(original),
    items,
    letra,
    // Sin `seCobraEnElla`: ARCA pediría la cotización de hoy (10038), y la nota lleva la del original.
    ...(codigo === 'PES' ? {} : { moneda: { codigo, cotizacion } }),
    ...(letra === 'C' ? {} : { preciosConIva: true }),
    puntoVenta,
    ...(receptor ? { receptor } : {}),
    ...(tributos.length > 0 ? { tributos } : {}),
  } as Venta;
}
