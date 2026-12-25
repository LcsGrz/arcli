import type { QueryOptions } from '../../arca/services/operation.js';
import { ArcaError } from '../../arca/transport/errors.js';
import type { Importe } from '../amounts/amounts.js';
import { readDecimal, toCents } from '../amounts/decimal.js';
import { isDate } from '../validation/shape.js';

import type { ComprobanteEmitido } from './invoices.js';
import type { IdentidadComprobante } from './types.js';
import type { OpcionesRecorrido } from './walk.js';

/** Un comprobante como lo tiene tu sistema. Lo que falta no se compara. */
export interface ComprobantePropio {
  /** El CAE o el CAEA. */
  readonly autorizacion?: string;
  /** `AAAA-MM-DD`. */
  readonly fecha?: string;
  readonly numero: number;
  readonly total: Importe;
}

export interface OpcionesComparacion extends QueryOptions {
  /** Desde qué número se compara. Si falta, el menor de tu lista. */
  readonly desdeNumero?: number;
  /** Entre un pedido y el siguiente, para no saturar a ARCA. 200 si no va. */
  readonly pausaMs?: number;
}

export interface Comparacion {
  /** Los números que están igual en los dos lados. */
  readonly coinciden: readonly number[];
  readonly difieren: readonly {
    readonly arca: ComprobanteEmitido;
    readonly campos: readonly ('autorizacion' | 'fecha' | 'total')[];
    readonly propio: ComprobantePropio;
  }[];
  /** Están en tu lista y ARCA no los tiene. */
  readonly faltanEnArca: readonly ComprobantePropio[];
  /** Los tiene ARCA y no están en tu lista. */
  readonly faltanEnTuLista: readonly ComprobanteEmitido[];
  /**
   * Los que en ARCA tienen la misma fecha, el mismo total y el mismo receptor. Puede ser una venta emitida dos veces, o
   * dos ventas iguales: ARCA no lo distingue.
   */
  readonly parecidos: readonly (readonly ComprobanteEmitido[])[];
  /** Los números que están más de una vez en tu lista. */
  readonly repetidosEnTuLista: readonly number[];
  /** Los que no se pudieron consultar: no están en ninguna de las otras listas. Falta si se revisó todo. */
  readonly sinRevisar?: { readonly desde: number; readonly error: ArcaError; readonly hasta: number };
}

interface Source {
  readonly last: (serie: Omit<IdentidadComprobante, 'numero'>, opciones: QueryOptions) => Promise<number>;
  readonly walk: (
    serie: Omit<IdentidadComprobante, 'numero'>,
    opciones: OpcionesRecorrido,
  ) => AsyncIterable<ComprobanteEmitido>;
}

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });
const isNumber = (value: number): boolean => Number.isInteger(value) && value > 0;
const byNumber = (left: { readonly numero: number }, right: { readonly numero: number }): number =>
  left.numero - right.numero;

function readOwn(own: readonly ComprobantePropio[], desdeNumero: number | undefined): number {
  own.forEach(({ fecha, numero, total }, index) => {
    if (!isNumber(numero))
      throw invalid(`Comprobante ${index + 1} de tu lista: \`numero\` tiene que ser entero, desde 1.`);
    if (fecha !== undefined && !isDate(fecha))
      throw invalid(`Comprobante ${numero}: \`fecha\` tiene que ser AAAA-MM-DD.`);

    readDecimal(total, `Comprobante ${numero}: el total`, 2);
  });

  const lowest = own.reduce((least, { numero }) => Math.min(least, numero), Infinity);
  const from = desdeNumero ?? lowest;

  if (from === Infinity) throw invalid('Con la lista vacía, decí desde qué número en `desdeNumero`.');
  if (!isNumber(from)) throw invalid('`desdeNumero` tiene que ser entero, desde 1.');
  if (from > lowest) throw invalid(`Tu lista tiene el ${lowest}, anterior a \`desdeNumero\`.`);

  return from;
}

/** Un dato que ARCA no mandó no se da por igual. */
function differences(own: ComprobantePropio, arca: ComprobanteEmitido): ('autorizacion' | 'fecha' | 'total')[] {
  const sameTotal =
    arca.total !== undefined && toCents(readDecimal(own.total, 'El total', 2)) === BigInt(Math.round(arca.total * 100));

  return [
    ...(own.autorizacion === undefined || own.autorizacion === arca.autorizacion ? [] : (['autorizacion'] as const)),
    ...(own.fecha === undefined || own.fecha === arca.fecha ? [] : (['fecha'] as const)),
    ...(sameTotal ? [] : (['total'] as const)),
  ];
}

function groupLookalikes(vouchers: readonly ComprobanteEmitido[]): readonly (readonly ComprobanteEmitido[])[] {
  const complete = vouchers.filter(({ fecha, total }) => fecha !== undefined && total !== undefined);
  const groups = Map.groupBy(complete, ({ documentoReceptor, fecha, moneda, total }) =>
    [fecha, moneda, total, documentoReceptor?.tipo, documentoReceptor?.numero].join('|'),
  );

  return [...groups.values()].filter(({ length }) => length > 1);
}

/** Lo que tenés de un punto de venta y tipo, contra lo que tiene ARCA. Un pedido por comprobante, del último para atrás. */
export async function compare(
  source: Source,
  serie: Omit<IdentidadComprobante, 'numero'>,
  own: readonly ComprobantePropio[],
  { desdeNumero, pausaMs, ...options }: OpcionesComparacion,
): Promise<Comparacion> {
  const from = readOwn(own, desdeNumero);
  const last = await source.last(serie, options);
  const found: ComprobanteEmitido[] = [];
  let sinRevisar: Comparacion['sinRevisar'];

  if (last >= from) {
    try {
      const walking = source.walk(serie, {
        ...options,
        desdeNumero: last,
        maximo: last - from + 1,
        ...(pausaMs === undefined ? {} : { pausaMs }),
      });

      for await (const voucher of walking) found.push(voucher);
    } catch (error) {
      if (!(error instanceof ArcaError)) throw error;

      sinRevisar = { desde: from, error, hasta: last - found.length };
    }
  }

  found.sort(byNumber);

  const isReviewed = ({ numero }: ComprobantePropio): boolean => !sinRevisar || numero > sinRevisar.hasta;
  const inArca = new Map(found.map((voucher) => [voucher.numero, voucher]));
  const reviewed = own.filter(isReviewed).toSorted(byNumber);
  const pairs = reviewed.flatMap((propio) => {
    const arca = inArca.get(propio.numero);

    return arca ? [{ arca, campos: differences(propio, arca), propio }] : [];
  });
  const numbers = Map.groupBy(own, ({ numero }) => numero);

  return {
    coinciden: [...new Set(pairs.filter(({ campos }) => campos.length === 0).map(({ propio }) => propio.numero))],
    difieren: pairs.filter(({ campos }) => campos.length > 0),
    faltanEnArca: reviewed.filter(({ numero }) => !inArca.has(numero)),
    faltanEnTuLista: found.filter(({ numero }) => !numbers.has(numero)),
    parecidos: groupLookalikes(found),
    repetidosEnTuLista: [...numbers]
      .filter(([, vouchers]) => vouchers.length > 1)
      .map(([numero]) => numero)
      .toSorted((left, right) => left - right),
    ...(sinRevisar ? { sinRevisar } : {}),
  };
}
