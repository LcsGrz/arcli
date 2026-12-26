import { debugLog } from '../../lib/debug/debug-log';
import { isUnreachableError } from '../../lib/errors/connection-error';
import { QueryCancelledError } from '../../lib/errors/query-cancelled';
import { defined } from '../../lib/objects/defined';
import { VERIFY_LIMIT_MS, VERIFY_RECHECK_MS } from '../../lib/time/times';
import type { SentFinding } from '../emission/emission.errors';
import { readRejectedCae } from '../emission/emission-response';
import type { ExportIssuedVoucher } from '../export/export.types';
import { type IssuedVoucher, VoucherQueryError } from '../vouchers/voucher-history';
import { isoDate, toCents } from '../vouchers/voucher-record.values';

import type { PendingSending } from './pending-recorder';
import type { PendingFindingInput } from './pending-store';
import type { VoucherMatch } from './voucher-match';

/*
 * Se mandó y ARCA no contestó claro: se consulta el número que se mandó, una vez, y otra a los segundos si está libre.
 * Solo lee: nunca manda de nuevo. Lo que no se puede asegurar queda como una emisión sin confirmar.
 */

/** Corre `run` con sus consultas a ARCA, y el login que pidan, atados a `signal`: abortada, cortan la conexión. */
export type RunCancellable = <T>(signal: AbortSignal, run: () => Promise<T>) => Promise<T>;

export interface ConfirmedVoucher<V> {
  readonly cae: string;
  /** Consumidor final sin identificar: pudo ser otro programa con una venta igual (ver `VoucherMatch`). */
  readonly unidentifiedReceiver: boolean;
  readonly voucher: V;
}

/** `confirmed`: el nuestro está en ARCA. Sin nada, no se sabe. */
export type SentCheck<C> =
  | { readonly confirmed: C }
  | {
      readonly confirmed?: undefined;
      readonly finding?: SentFinding;
      /** ARCA dice que el número está libre. */
      readonly isFree?: boolean;
    };

type Look<V> =
  | { readonly cae: string; readonly kind: 'unreadable' }
  | { readonly kind: 'free' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'voucher'; readonly voucher: V };

export interface VerifySentOptions<V> {
  /** Si se resuelve, se deja de consultar. */
  readonly abandoned?: Promise<unknown>;
  /** Sin esto, lo que se deja de esperar sigue hasta su propio plazo. */
  readonly cancellable?: RunCancellable;
  /** Consulta el número que se mandó; nada, solo si ARCA dice que no existe. */
  readonly find: () => Promise<V | null | undefined>;
  readonly match: (voucher: V) => VoucherMatch;
  readonly queued?: Pick<PendingSending, 'confirmed' | 'looked'>;
}

const STOPPED = Symbol('se dejó de esperar');

/**
 * Consulta en ARCA el número que se mandó y deja en la cola lo que vio. Todo junto, con el login y la cola, no pasa de
 * `VERIFY_LIMIT_MS`. Una falla de la cola no cambia lo que devuelve.
 */
export async function verifySent<V extends ExportIssuedVoucher | IssuedVoucher>({
  abandoned,
  cancellable = (_signal, run) => run(),
  find,
  match,
  queued,
}: VerifySentOptions<V>): Promise<SentCheck<ConfirmedVoucher<V>>> {
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = (): void => controller.abort(new QueryCancelledError());
  const stop = new Promise<typeof STOPPED>((resolve) => {
    signal.addEventListener('abort', () => resolve(STOPPED), { once: true });
  });
  const limit = setTimeout(cancel, VERIFY_LIMIT_MS);
  let recheck: NodeJS.Timeout | undefined;

  void abandoned?.then(cancel);

  async function look(): Promise<Look<V>> {
    // El error se atiende acá: si se dejó de esperar, llega después y no lo mira nadie.
    const query = cancellable(signal, find).then(
      (voucher): Look<V> => (voucher ? { kind: 'voucher', voucher } : { kind: 'free' }),
      (error: unknown): Look<V> =>
        error instanceof VoucherQueryError && error.existing
          ? { cae: error.existing.cae, kind: 'unreadable' }
          : { kind: 'unknown' },
    );
    const seen = await Promise.race([query, stop]);

    return seen === STOPPED ? { kind: 'unknown' } : seen;
  }

  async function lookTwice(): Promise<Look<V>> {
    const first = await look();

    if (first.kind !== 'free') {
      return first;
    }

    // ARCA puede tardar en mostrar lo que acaba de autorizar.
    debugLog('espera', { motivo: 'numero-libre', ms: VERIFY_RECHECK_MS });

    const wait = new Promise<void>((resolve) => {
      recheck = setTimeout(resolve, VERIFY_RECHECK_MS);
    });

    return (await Promise.race([wait, stop])) === STOPPED ? { kind: 'unknown' } : look();
  }

  try {
    const seen = await lookTwice();

    if (seen.kind === 'unknown') {
      return {};
    }

    if (seen.kind === 'free') {
      await queued?.looked({ hecho: 'numero-libre' }, stop);

      return { isFree: true };
    }

    if (seen.kind === 'unreadable') {
      await queued?.looked({ hallazgo: { cae: seen.cae }, hecho: 'dudoso' }, stop);

      return { finding: 'dudoso' };
    }

    const { voucher } = seen;
    const { differences, outcome, unidentifiedReceiver } = match(voucher);
    const cae = readRejectedCae(voucher.cae);
    const hallazgo = findingOf(voucher, cae, differences);

    if (outcome === 'otro') {
      await queued?.looked({ hallazgo, hecho: 'numero-de-otro' }, stop);

      return { finding: 'otro' };
    }

    // Sin el CAE no hay con qué darlo por emitido, aunque coincida todo.
    if (outcome === 'dudoso' || cae === null) {
      await queued?.looked({ hallazgo, hecho: 'dudoso' }, stop);

      return { finding: 'dudoso' };
    }

    const blocker = await queued?.confirmed({ cae, hallazgo, numero: voucher.number }, stop);

    if (blocker === 'cae-of-other-pending') {
      return { finding: 'dudoso' };
    }

    return blocker === 'number-in-flight' ? {} : { confirmed: { cae, unidentifiedReceiver, voucher } };
  } finally {
    clearTimeout(limit);
    clearTimeout(recheck);
  }
}

/** Lo que se guarda de lo que hay en el número. Un total que ARCA no informó no es 0. */
function findingOf(
  voucher: ExportIssuedVoucher | IssuedVoucher,
  cae: string | null,
  diferencias: readonly string[],
): PendingFindingInput {
  const isExport = 'clientName' in voucher;
  const hasTotal = isExport ? voucher.total > 0 : !voucher.uninformed?.includes('total');

  return defined({
    cae: cae ?? undefined,
    diferencias,
    fecha: isoDate(voucher.date),
    moneda: isExport ? voucher.currencyCode : voucher.currency,
    receptor: isExport ? voucher.clientName : voucher.documentNumber ? String(voucher.documentNumber) : undefined,
    totalCentavos: hasTotal ? toCents(voucher.total) : undefined,
  });
}

/** Lo que hay que avisar de uno confirmado con `unidentifiedReceiver`. */
export const UNIDENTIFIED_RECEIVER_NOTICE =
  'Como el receptor no está identificado, no se distingue de una venta igual de otro programa con ese mismo número: si facturás con otro, revisalo.';

/** El aviso de uno que ya estaba emitido cuando se lo quiso reintentar. */
export const alreadyIssuedNotice = (unidentifiedReceiver: boolean): string =>
  [
    'Ya estaba emitido de un envío anterior: consultamos su número en ARCA y no se emitió otro.',
    ...(unidentifiedReceiver ? [UNIDENTIFIED_RECEIVER_NOTICE] : []),
  ].join(' ');

/** El aviso de uno confirmado por consulta. `cause`, por qué no hubo respuesta clara al mandarlo. */
export function confirmedByQueryNotice(cause: unknown, unidentifiedReceiver: boolean): string {
  const start = isUnreachableError(cause)
    ? 'Se cortó la conexión con ARCA después de enviarlo'
    : 'ARCA no dio una respuesta clara al enviarlo';

  return [
    `${start}: consultamos su número y está emitido. No lo vuelvas a emitir.`,
    ...(unidentifiedReceiver ? [UNIDENTIFIED_RECEIVER_NOTICE] : []),
  ].join(' ');
}
