import { arcaDateToIsoDate, formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { AppError } from '../../lib/errors/app-error';
import { defined } from '../../lib/objects/defined';
import { createLocalRecorder } from '../vouchers/voucher-record-saving';

import { type Look, lookUp, saveIssued } from './pending-lookup';
import { createPendingRecorder, type PendingSending } from './pending-recorder';
import { isEqualSale, saleKeyOf, type SaleRequest } from './pending-request';
import type { RetriedVoucher, RetryItem, RetryOptions, RetryResult } from './pending-retry.types';
import {
  type Candidate,
  findMisdated,
  groupOf,
  type Ready,
  resolveDates,
  sendingOrder,
  toAccepted,
} from './pending-retry-dates';
import { failedBefore, isInDoubt, notEmitted, readSending, settled } from './pending-retry-results';
import { saleFrom } from './pending-retry-sales';
import type { StoredPending } from './pending-store';
import { MAX_RETRY_SENDS } from './pending-times';

/*
 * Reintentar los pendientes: volver a mandar con su mismo número los que no se sabe si salieron, y con uno nuevo los que
 * nunca se mandaron o perdieron el suyo. Antes de mandar uno que ya se mandó, consulta su número.
 *
 * Dos defensas evitan facturar dos veces, y ninguna reemplaza a la otra: el mismo número (ARCA autoriza una sola de todas
 * las solicitudes de esa venta) y tomar la fila (de dos ARCLI, la manda uno). Si no se puede tomar, no se manda.
 *
 * Uno que la persona ya cargó de nuevo tampoco se manda: si la nueva salió, puede ser la misma venta y decide ella; si
 * quedó en duda, primero hay que resolver esa. Cada una retiene a un solo pendiente, porque a lo sumo es uno de ellos.
 */

/** Si `other` puede ser la venta de `pending` cargada otra vez: igual, de una emisión posterior y no de su mismo lote. */
const isRepetitionOf = (pending: StoredPending, other: StoredPending, request: SaleRequest): boolean =>
  other.id !== pending.id &&
  other.origen === 'emision' &&
  other.creadoEl > pending.creadoEl &&
  (pending.lote === undefined || other.lote?.id !== pending.lote.id) &&
  other.solicitud !== undefined &&
  isEqualSale(other.solicitud, request);

const isUncertain = ({ estado }: StoredPending) => estado === 'sin-confirmar' || estado === 'enviando';

/** Con lo que se supo al armarlo, para decir a quién y por cuánto, se emita o no. */
const completed = (pending: StoredPending, { delAsociado }: Ready['prepared']): StoredPending => ({
  ...delAsociado,
  ...defined(pending),
});

const toItem = ({ fecha, pending, prepared }: Ready): RetryItem => ({
  ...(prepared.cotizacion !== undefined && { cotizacion: prepared.cotizacion }),
  fecha: arcaDateToIsoDate(fecha),
  pending: completed(pending, prepared),
  ...(prepared.vencimiento && { vencimiento: arcaDateToIsoDate(prepared.vencimiento) }),
});

/**
 * Reintenta esos pendientes y dice qué pasó con cada uno, en el orden en que se pidieron. Los manda por tipo y punto de
 * venta, primero los que ya tienen número y después por fecha. Lo que falla en uno vuelve en su resultado; si uno queda sin
 * confirmar, los que siguen de su tipo y punto de venta no se mandan. `isOtherSale`: la persona dijo que lo es, así que no
 * se mira si ya se repitió.
 */
export async function retryPendings(
  pendings: readonly StoredPending[],
  options: RetryOptions,
  { isOtherSale = false }: { readonly isOtherSale?: boolean } = {},
): Promise<readonly RetryResult[]> {
  const { chooseDate, clock, confirm, gateways, runtime, store } = options;
  const results = new Map<string, RetryResult>();
  const recorder = createLocalRecorder(options.records, options);
  const today = () => formatDateAsArcaDate(clock.now());
  let hasGivenUp = false;

  void options.abandoned?.then(() => (hasGivenUp = true));

  const isStopped = () => hasGivenUp || options.shouldStop?.() === true;
  /** Los que quedaron con su número en duda: los que siguen de su grupo no se mandan. */
  const doubtful: Array<Pick<Candidate, 'fecha' | 'pending'>> = [];
  const fechaOf = ({ fecha }: StoredPending) => (fecha === undefined ? today() : isoDateToArcaDate(fecha));
  const reread = ({ id }: StoredPending): Promise<StoredPending | undefined> => store.find(id).catch(() => undefined);

  function finish(result: RetryResult): void {
    const { pending } = result;

    results.set(pending.id, result);

    if (isInDoubt(result)) {
      doubtful.push({ fecha: fechaOf(pending), pending });
    }
  }

  const followsDoubtful = (candidate: Candidate): boolean =>
    doubtful.some(
      (other) => groupOf(other.pending) === groupOf(candidate.pending) && sendingOrder(other, candidate) <= 0,
    );

  const toCandidate = (pending: StoredPending): Candidate => ({
    fecha: fechaOf(pending),
    pending,
    sale: saleFrom(pending, options),
  });

  /** El resultado, o un paso siguiente; una falla es su resultado y no corta a los demás. */
  async function attempt<T>(pending: StoredPending, step: () => Promise<RetryResult | T>): Promise<T | undefined> {
    const outcome = await step().catch((error: unknown) => failedBefore(error, pending));

    if (typeof outcome === 'object' && outcome !== null && 'kind' in outcome) {
      finish(outcome as RetryResult);

      return undefined;
    }

    return outcome as T;
  }

  /** Está emitido. */
  async function closeIssued(
    pending: StoredPending,
    look: Extract<Look, { readonly kind: 'issued' }>,
    sending: PendingSending,
  ): Promise<RetryResult> {
    const { cae } = look;
    const saved = await saveIssued(look, sending, recorder);
    const now = (await reread(pending)) ?? pending;

    if (saved.pendingRecord?.closing === 'other-sale') {
      return settled(now) ?? notEmitted('sin-confirmar', now);
    }

    // Ya está emitido: si no se puede armar para mostrarlo, alcanza con su CAE.
    const voucher = await Promise.resolve()
      .then(() => saleFrom(pending, options).issued(look))
      .catch(() => undefined);

    return {
      cae,
      kind: 'ya-emitido',
      pending: now,
      ...(voucher && {
        voucher: {
          ...voucher,
          result: { ...voucher.result, ...saved },
        } as RetriedVoucher,
      }),
    };
  }

  /** Si se mandó alguna vez, consulta su número; vuelve el pendiente si después de eso hay que mandarlo. */
  async function consult(pending: StoredPending): Promise<RetryResult | { readonly toSend: StoredPending }> {
    const done = settled(pending);

    if (done) {
      return done;
    }

    if (isStopped()) {
      return notEmitted('cancelado', pending);
    }

    if (!pending.solicitud) {
      return { toSend: pending };
    }

    const sending = createPendingRecorder(store, options).track(pending);
    const look = await lookUp(pending, sending, {
      ...options,
      emisor: runtime.config.emisor,
      exportHistory: gateways.exportation,
      history: gateways.history,
    });

    switch (look.kind) {
      case 'issued':
        return closeIssued(pending, look, sending);
      case 'number-in-flight':
        return notEmitted('sin-confirmar', pending);
      case 'unknown':
        return isStopped()
          ? notEmitted('cancelado', pending)
          : notEmitted('arca-no-contesta', pending, { cause: look.cause });
      case 'seen': {
        const outcome = await store.record(pending, look.event);

        if (outcome.kind === 'not-found') {
          return notEmitted('base-no-disponible', pending);
        }

        const { pending: now } = outcome;

        // Con otro intento, lo tomó otro ARCLI después de leerlo.
        return settled(now) ?? (outcome.kind === 'done' ? { toSend: now } : notEmitted('otro-arcli-lo-emite', now));
      }
    }
  }

  const asked = new Set(pendings.map(({ id }) => id));
  /** Qué pendiente retuvo cada una que quedó en duda, por su id. */
  const waiting = new Map<string, string>();

  /**
   * Una de esta corrida que ya se emitió o que se consultó, no está en ARCA y se va a mandar: varios pendientes iguales
   * salen todos. Si mientras tanto la tomó o la cerró otro ARCLI, no.
   */
  const goesHere = ({ estado, id }: StoredPending) =>
    results.get(id)?.kind === 'emitido' || (estado === 'sin-confirmar' && asked.has(id) && !results.has(id));

  /**
   * Si una venta igual, cargada después que `pending`, ya se emitió, queda para que decida la persona, con el número y el
   * CAE de la otra; si no se sabe si se emitió, espera a que se resuelva. La que ya retuvo a otro no cuenta: su CAE está en
   * el hallazgo de ese, también después de resolverlo. Una falla de la cola tira: sin saberlo, no se manda.
   */
  async function leftIfRepeated(pending: StoredPending, request: SaleRequest): Promise<RetryResult | undefined> {
    if (isOtherSale) {
      return undefined;
    }

    const alike = await store.findAlike([saleKeyOf(request)]);
    const later = alike.filter((other) => isRepetitionOf(pending, other, request));

    // Ya se le mostró una y dijo que es otra venta.
    if (later.some(({ cae }) => cae !== undefined && cae === pending.hallazgo?.cae)) {
      return undefined;
    }

    const isTaken = ({ cae, receptor }: StoredPending) =>
      alike.some((other) => other.receptor === receptor && other.hallazgo?.cae === cae);
    // La más vieja que sirva: las posteriores pueden hacer falta para un pendiente más nuevo.
    const repetition = later.find((other) => other.estado === 'emitido' && !goesHere(other) && !isTaken(other));

    if (!repetition) {
      const waitsFor = later.find(
        (other) => isUncertain(other) && !goesHere(other) && (waiting.get(other.id) ?? pending.id) === pending.id,
      );

      if (waitsFor) {
        waiting.set(waitsFor.id, pending.id);
      }

      return waitsFor && notEmitted('otro-sin-confirmar', pending, { waitsFor });
    }

    const { cae, fecha, moneda, numero, receptor, totalCentavos } = repetition;
    const outcome = await store.record(pending, {
      hallazgo: { ...defined({ cae, fecha, moneda, receptor, totalCentavos }), numero: numero! },
      hecho: 'repetida',
    });

    return outcome.kind === 'not-found'
      ? notEmitted('base-no-disponible', pending)
      : (settled(outcome.pending) ?? notEmitted('otro-arcli-lo-emite', outcome.pending));
  }

  /** Los de un grupo que se pueden mandar, en orden y con su fecha. */
  async function withDates(group: readonly Candidate[]): Promise<readonly Candidate[]> {
    let last: string | undefined;

    try {
      last = await group[0]?.sale.lastDate();
    } catch (error) {
      group.forEach(({ pending }) => finish(failedBefore(error, pending)));

      return [];
    }

    const { misdated, sendable } = await resolveDates(group, { chooseDate, last, today: today() });

    misdated.forEach(({ accepted, pending }) => finish(notEmitted('fecha', pending, { accepted })));

    return sendable;
  }

  /** Lo manda y, si otro programa tomó su número, otra vez con uno nuevo. */
  async function send(first: Ready): Promise<RetryResult> {
    const { fecha } = first;
    let { pending, prepared } = first;

    for (let sends = 1; ; sends += 1) {
      let wasAlreadyIssued = false;
      const outcome = await prepared.send({ onAlreadyIssued: () => (wasAlreadyIssued = true), pending });
      const result = readSending(outcome, pending, await reread(pending), wasAlreadyIssued);

      if (!('lost' in result)) {
        return result;
      }

      pending = result.lost;

      if (sends >= MAX_RETRY_SENDS) {
        return notEmitted('numero-tomado', pending);
      }

      if (isStopped()) {
        return notEmitted('cancelado', pending);
      }

      try {
        const { sale } = toCandidate(pending);
        // El que tomó el número puede tener una fecha posterior.
        const range = findMisdated([{ fecha, pending, sale }], await sale.lastDate(), today()).get(pending.id);

        if (range) {
          return notEmitted('fecha', pending, { accepted: toAccepted(range) });
        }

        prepared = await sale.prepare(fecha);

        if (prepared.cotizacion !== first.prepared.cotizacion) {
          return notEmitted('cancelado', pending, {
            cause: new AppError('otro programa ocupó su número y ahora iría con otra cotización', {
              code: 'CANCELLED',
            }),
          });
        }
      } catch (error) {
        return failedBefore(error, pending);
      }
    }
  }

  const groups = new Map<string, Candidate[]>();

  for (const pending of pendings) {
    const consulted = await attempt(pending, () => consult(pending));
    const candidate = consulted && (await attempt(consulted.toSend, async () => toCandidate(consulted.toSend)));

    if (candidate) {
      groups.set(groupOf(pending), [...(groups.get(groupOf(pending)) ?? []), candidate]);
    }
  }

  /** Si uno anterior de su grupo quedó con el número en duda, es su resultado. */
  function isBlocked(candidate: Candidate): boolean {
    const isAfter = followsDoubtful(candidate);

    if (isAfter) {
      finish(notEmitted('otro-sin-confirmar', candidate.pending));
    }

    return isAfter;
  }

  const ready: Ready[] = [];

  for (const group of groups.values()) {
    for (const candidate of await withDates(group.filter((item) => !isBlocked(item)))) {
      // Preparar uno anterior también puede fallar y dejar su número en duda.
      if (!isBlocked(candidate)) {
        const prepared = await attempt(candidate.pending, async () => {
          const sale = await candidate.sale.prepare(candidate.fecha);

          return (await leftIfRepeated(candidate.pending, sale.request)) ?? { prepared: sale };
        });

        ready.push(...(prepared ? [{ ...candidate, ...prepared }] : []));
      }
    }
  }

  const isConfirmed = ready.length > 0 && (await confirm(ready.map(toItem)));

  for (const item of ready) {
    if (!isConfirmed || isStopped()) {
      finish(notEmitted('cancelado', item.pending));
    } else if (!isBlocked(item)) {
      // Otra vez: mientras se confirmaba, o al mandar los anteriores, pudo salir desde otra ventana.
      const sent = await attempt(item.pending, async () => ({
        result: (await leftIfRepeated(item.pending, item.prepared.request)) ?? (await send(item)),
      }));

      if (sent) {
        finish(sent.result);
      }
    }

    const result = results.get(item.pending.id)!;

    results.set(item.pending.id, { ...result, pending: completed(result.pending, item.prepared) });
  }

  return pendings.map(({ id }) => results.get(id)!);
}
