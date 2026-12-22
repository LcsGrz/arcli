import { arcaDateToIsoDate, isoDateToArcaDate, maxArcaDate, minArcaDate } from '../../lib/dates/arca-date';

import type { AcceptedDates, RetryOptions } from './pending-retry.types';
import type { ArcaDateRange, PreparedSale, RetriedSale } from './pending-retry-sales';
import type { StoredPending } from './pending-store';

/*
 * En qué orden y con qué fecha se mandan los pendientes de un tipo y punto de venta, que ARCA numera en orden de fecha.
 */

/** Uno que se puede mandar, con su fecha en formato ARCA. */
export interface Candidate {
  readonly fecha: string;
  readonly pending: StoredPending;
  readonly sale: RetriedSale;
}

export type Ready = Candidate & { readonly prepared: PreparedSale };
/** Lo que numera ARCA por separado. */
export const groupOf = ({ puntoVenta, servicio, tipo }: StoredPending) => `${servicio} ${tipo} ${puntoVenta}`;

/** En qué orden se mandan los de un grupo: los que tienen número primero, porque uno nuevo se lo podría tomar. */
export function sendingOrder(a: Pick<Candidate, 'fecha' | 'pending'>, b: Pick<Candidate, 'fecha' | 'pending'>): number {
  const number = ({ numero = Infinity }: StoredPending) => numero;
  const [first, second] = [number(a.pending), number(b.pending)];

  return first === second ? a.fecha.localeCompare(b.fecha) : first - second;
}

const accepts = ({ from, to }: ArcaDateRange, fecha: string) => fecha >= from && fecha <= to;

/** Lo que acepta ARCA, para mostrarlo; nada, si ninguna sirve. */
export const toAccepted = ({ from, to }: ArcaDateRange): AcceptedDates | undefined =>
  from <= to ? { from: arcaDateToIsoDate(from), to: arcaDateToIsoDate(to) } : undefined;

/**
 * Los que no se pueden mandar con su fecha, con las que sirven: ARCA numera en orden de fecha (10016 en A, B y C, WSFEv1
 * v4.7; 1535 en la E, WSFEX v3.1.0), así que cuentan el último autorizado y los que se mandan antes en esta corrida.
 */
export function findMisdated(
  candidates: readonly Candidate[],
  last: string | undefined,
  today: string,
): ReadonlyMap<string, ArcaDateRange> {
  const misdated = new Map<string, ArcaDateRange>();
  let floor = last;

  for (const { fecha, pending, sale } of candidates.toSorted(sendingOrder)) {
    const window = sale.dateWindow(today);
    const range = { ...window, from: maxArcaDate(window.from, floor ?? window.from) };

    if (accepts(range, fecha)) {
      floor = fecha;
    } else {
      misdated.set(pending.id, range);
    }
  }

  return misdated;
}

/**
 * Las fechas de los de un grupo, con la que se eligió para los que la tienen vencida: los que se pueden mandar, en orden, y
 * los que no, con las que acepta ARCA. `last` es la del último autorizado.
 */
export async function resolveDates(
  group: readonly Candidate[],
  options: {
    readonly chooseDate: RetryOptions['chooseDate'];
    readonly last: string | undefined;
    readonly today: string;
  },
): Promise<{
  readonly misdated: ReadonlyArray<{ readonly accepted?: AcceptedDates; readonly pending: StoredPending }>;
  readonly sendable: readonly Candidate[];
}> {
  const { chooseDate, last, today } = options;
  const asked = findMisdated(group, last, today);
  let dated = group;

  if (asked.size > 0) {
    const ranges = [...asked.values()];
    const common = {
      from: maxArcaDate(...ranges.map(({ from }) => from)),
      to: minArcaDate(...ranges.map(({ to }) => to)),
    };
    const accepted = toAccepted(common);
    const chosen =
      accepted &&
      (await chooseDate?.({
        accepted,
        pendings: group.filter(({ pending }) => asked.has(pending.id)).map(({ pending }) => pending),
      }));
    const fecha = chosen === undefined ? undefined : isoDateToArcaDate(chosen);

    if (fecha !== undefined && accepts(common, fecha)) {
      dated = group.map((candidate) => (asked.has(candidate.pending.id) ? { ...candidate, fecha } : candidate));
    }
  }

  // De nuevo con la elegida: uno que servía puede haber quedado antes que la de otro que se manda primero.
  const misdated = findMisdated(dated, last, today);

  return {
    misdated: dated.flatMap(({ pending }) => {
      const range = misdated.get(pending.id);

      return range ? [{ accepted: toAccepted(range), pending }] : [];
    }),
    sendable: dated.filter(({ pending }) => !misdated.has(pending.id)).toSorted(sendingOrder),
  };
}
