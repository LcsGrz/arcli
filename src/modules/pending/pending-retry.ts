import { arcaDateToIsoDate, formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { AppError } from '../../lib/errors/app-error';
import { defined } from '../../lib/objects/defined';
import { createLocalRecorder } from '../vouchers/voucher-record-saving';

import { type IssuedSave, type Look, lookUp, saveIssued } from './pending-lookup';
import { createPendingRecorder, type PendingSending } from './pending-recorder';
import { countOthersLike, isTakenByOther, isUncertain, mayBeSame, sameSalesOf } from './pending-repetition';
import { saleKeyOf, type SaleRequest } from './pending-request';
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
import { isRepeated } from './pending-transitions';

/*
 * Reintentar los pendientes: volver a mandar con su mismo número los que no se sabe si salieron, y con uno nuevo los que
 * nunca se mandaron o perdieron el suyo. Antes de mandar uno que ya se mandó, consulta su número.
 *
 * Dos defensas evitan facturar dos veces, y ninguna reemplaza a la otra: el mismo número (ARCA autoriza una sola de todas
 * las solicitudes de esa venta) y tomar la fila (de dos ARCLI, la manda uno). Si no se puede tomar, no se manda.
 *
 * Uno que puede ser la misma venta que otra, cargada antes o después, tampoco se manda: si la otra salió, decide la
 * persona; si está en duda, primero hay que resolver esa. Cada una retiene a un solo pendiente, porque a lo sumo es uno de
 * ellos, salvo que uno también pueda ser el otro cargado de nuevo.
 */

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
  // Lo que se deja de esperar al verificar es ARCA: lo ya confirmado se termina de guardar.
  const saving = options.verifyOnly ? { clock } : options;
  const recorder = createLocalRecorder(options.records, options.verifyOnly ? {} : options);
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

  /**
   * Está emitido: se guarda y se cierra. Al solo verificar no se cierra: lo hace quien lo dice, así uno que no se llegó a
   * decir se vuelve a verificar.
   */
  async function closeIssued(
    pending: StoredPending,
    look: Extract<Look, { readonly kind: 'issued' }>,
    sending: PendingSending,
  ): Promise<RetryResult> {
    const { cae, numero, toRecord } = look;
    const close = () => sending.answered(() => ({ cae, numero }));
    const saved: IssuedSave = options.verifyOnly
      ? defined({ localRecord: await recorder.save(toRecord) })
      : await saveIssued(look, sending, recorder);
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
      ...(options.verifyOnly && { close }),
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

    const sending = createPendingRecorder(store, saving).track(pending);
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

  /** Los pendientes que esperan a cada una que está en duda o que va a salir, por su id. */
  const waiting = new Map<string, readonly StoredPending[]>();

  /** Los que se van a mandar en esta corrida, por su id: sin la solicitud guardada, hace falta la que se armó. */
  const going = new Map<string, Ready>();
  const goesHere = ({ id }: StoredPending) => going.has(id) && !results.has(id);

  /**
   * Si otra que puede ser la misma venta (`mayBeSame`) ya se emitió, queda para que decida la persona, con el número y el
   * CAE de la otra; si no se sabe si se emitió o va a salir en esta corrida, la espera. La que ya retuvo a otro no cuenta:
   * su CAE está en el hallazgo de ese, también después de resolverlo. Una falla de la cola tira: sin saberlo, no se manda.
   */
  async function leftIfRepeated(pending: StoredPending, request: SaleRequest): Promise<RetryResult | undefined> {
    if (isOtherSale) {
      return undefined;
    }

    const alike = await store.findAlike([saleKeyOf(request)]);
    const same = sameSalesOf(
      pending,
      request,
      alike,
      ({ id, solicitud }) => going.get(id)?.prepared.request ?? solicitud,
    );

    // Ya se le mostró una y dijo que es otra venta.
    if (same.some(({ cae }) => cae !== undefined && cae === pending.hallazgo?.cae)) {
      return undefined;
    }

    // La más vieja que sirva: las posteriores pueden hacer falta para un pendiente más nuevo.
    const repetition = same.find((other) => other.estado === 'emitido' && !isTakenByOther(other, pending, alike));

    if (!repetition) {
      const waitsFor = same.find(
        (other) =>
          (goesHere(other) || isUncertain(other, pending)) &&
          (waiting.get(other.id) ?? []).every((held) => held.id === pending.id || mayBeSame(pending, held)),
      );

      if (waitsFor) {
        waiting.set(waitsFor.id, [...(waiting.get(waitsFor.id) ?? []), pending]);
      }

      return waitsFor && notEmitted('otro-sin-confirmar', pending, { waitsFor });
    }

    const { cae, creadoEl, fecha, moneda, numero, receptor, totalCentavos } = repetition;
    const outcome = await store.record(pending, {
      hallazgo: {
        ...defined({ cae, fecha, moneda, receptor, totalCentavos }),
        ...(creadoEl <= pending.creadoEl && { anterior: true }),
        numero: numero!,
      },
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

        // Sin su número ya no alcanza con que ARCA autorice uno solo.
        const left = await leftIfRepeated(pending, prepared.request);

        if (left) {
          return left;
        }
      } catch (error) {
        return failedBefore(error, pending);
      }
    }
  }

  const groups = new Map<string, Candidate[]>();

  for (const pending of pendings) {
    const consulted = await attempt(pending, () => consult(pending));

    if (consulted && options.verifyOnly) {
      finish(notEmitted('cancelado', consulted.toSend));
      continue;
    }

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
  /** Los que esperan a otra. */
  const held: Array<{ readonly pending: StoredPending; readonly request: SaleRequest }> = [];

  /** Si se cortó, los que faltan preparar se informan como cortados y no se consulta nada más. */
  function isCut(group: readonly Candidate[]): boolean {
    const isOver = isStopped();

    if (isOver) {
      group.forEach(({ pending }) => finish(notEmitted('cancelado', pending)));
    }

    return isOver;
  }

  for (const group of groups.values()) {
    const unblocked = group.filter((item) => !isBlocked(item));

    if (isCut(unblocked)) {
      continue;
    }

    for (const candidate of await withDates(unblocked)) {
      // Preparar uno anterior también puede fallar y dejar su número en duda.
      if (!isBlocked(candidate) && !isCut([candidate])) {
        const { pending } = candidate;
        const checked = await attempt(pending, async () => {
          const prepared = await candidate.sale.prepare(candidate.fecha);

          return { left: await leftIfRepeated(pending, prepared.request), prepared };
        });

        if (checked?.left) {
          finish(checked.left);
          held.push({ pending, request: checked.prepared.request });
        } else if (checked) {
          const item = { ...candidate, prepared: checked.prepared };

          ready.push(item);
          going.set(pending.id, item);
        }
      }
    }
  }

  /** Uno retenido por una venta igual: cuántos más podían ser esa. Sin poder leer la cola, no se dice. */
  async function othersLike(pending: StoredPending): Promise<{ readonly others?: number }> {
    const { hallazgo, moneda, puntoVenta, tipo, totalCentavos } = pending;

    if (hallazgo?.cae === undefined || moneda === undefined || totalCentavos === undefined) {
      return {};
    }

    const alike = await store.findAlike([{ moneda, puntoVenta, tipo, totalCentavos }]).catch(() => []);
    const others = countOthersLike(pending, alike);

    return others > 0 ? { others } : {};
  }

  const items = await Promise.all(
    ready.map(async (item) => ({ ...toItem(item), ...(isOtherSale && (await othersLike(item.pending))) })),
  );
  const isConfirmed = ready.length > 0 && (await confirm(items));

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

    // Los que esperaban a esa: si salió, queda dicho con su CAE.
    for (const { pending, request } of held) {
      const before = results.get(pending.id);

      if (before?.kind === 'sin-emitir' && before.waitsFor?.id === item.pending.id) {
        await attempt(pending, () => leftIfRepeated(pending, request));
      }
    }
  }

  return Promise.all(
    pendings.map(async ({ id }) => {
      const result = results.get(id)!;

      return result.kind === 'sin-emitir' && result.reason === 'dudoso' && isRepeated(result.pending)
        ? { ...result, ...(await othersLike(result.pending)) }
        : result;
    }),
  );
}
