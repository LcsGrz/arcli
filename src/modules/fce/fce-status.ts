import { addDaysToArcaDate, arcaDateToIsoDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { parsePeriodRange } from '../period-vouchers/period-vouchers.range';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';
import type { VoucherDateRange } from '../vouchers/voucher-series';

import { FCE_REGISTRY_STATE_WORDS, FCE_REGISTRY_STATES, type FceRegistryState } from './fce-registry';

/*
 * `arcli fce estado`: qué pasó en el Registro de FCE con las que emitiste o las que te hicieron. Solo consulta.
 */

/**
 * Los días para atrás sin `--desde`. Regla propia de ARCLI: alcanza para todo lo que todavía se puede contestar (en
 * testing, ARCA da unos 23 días desde que el comprobante se pone a disposición).
 */
const DEFAULT_DAYS = 90;

/** De quién son: las que emitió el CUIT de la config o las que recibió. */
export type FceStatusRole = 'emisor' | 'receptor';

export interface FceStatusInput {
  /** El de la otra parte, sin guiones. */
  readonly cuit?: string;
  readonly desde?: string;
  readonly estado?: string;
  readonly hasta?: string;
  readonly recibidas?: boolean;
}

export interface FceStatusQuery {
  readonly cuit?: string;
  readonly estado?: FceRegistryState;
  readonly periodo: VoucherDateRange;
  readonly rol: FceStatusRole;
}

/** Un comprobante del Registro. Lo que comparte con uno guardado se llama igual: usan la misma tabla. */
export interface FceStatusVoucher extends Pick<
  StoredVoucherRecord,
  'fecha' | 'numero' | 'puntoVenta' | 'tipo' | 'totalCentavos'
> {
  /** Cómo se aceptó, en uno aceptado o ya informado al agente de depósito: `tacita` si nadie contestó a tiempo. */
  readonly aceptacion?: 'expresa' | 'tacita';
  readonly contraparte: { readonly cuit: string; readonly nombre?: string };
  readonly estado: FceRegistryState;
  /** Desde cuándo está en ese estado: un instante ISO. */
  readonly estadoDesde: string;
  readonly moneda: string;
  /** El último día para aceptarlo o rechazarlo, `YYYY-MM-DD`. No está hasta que ARCA lo pone a disposición. */
  readonly vencimiento?: string;
}

export interface FceStatusGateway {
  /** Todos los que cumplen los filtros, sin orden. */
  listVouchers(query: FceStatusQuery): Promise<FceStatusVoucher[]>;
}

export interface FceStatusListing {
  readonly query: FceStatusQuery;
  readonly vouchers: ReadonlyArray<FceStatusVoucher & { readonly contestarHasta?: string }>;
}

function parseState(raw: string): FceRegistryState {
  const word = raw.trim().toLowerCase();
  const state = FCE_REGISTRY_STATES.find((candidate) => FCE_REGISTRY_STATE_WORDS[candidate] === word);

  if (!state) {
    const words = FCE_REGISTRY_STATES.map((candidate) => FCE_REGISTRY_STATE_WORDS[candidate]).join(', ');

    throw new InputValidationError(describeInvalidInput('`--estado`', `usá ${words}`, raw));
  }

  return state;
}

/** Sin fechas, los últimos `DEFAULT_DAYS` días; solo `desde`, hasta hoy. */
export function resolveFceStatusQuery(
  { cuit, desde, estado, hasta, recibidas }: FceStatusInput,
  now: Date,
): FceStatusQuery {
  const today = formatDateAsArcaDate(now);
  const periodo =
    desde === undefined && hasta === undefined
      ? { desde: arcaDateToIsoDate(addDaysToArcaDate(today, -DEFAULT_DAYS)), hasta: arcaDateToIsoDate(today) }
      : parsePeriodRange({ desde, hasta }, now);

  return {
    cuit,
    estado: estado === undefined ? undefined : parseState(estado),
    periodo,
    rol: recibidas ? 'receptor' : 'emisor',
  };
}

/** Hasta cuándo se puede contestar; `undefined` si todavía no está disponible, ya se contestó o venció. */
function answerDeadline({ estado, vencimiento }: FceStatusVoucher, today: string): string | undefined {
  return estado === 'Recepcionado' && vencimiento !== undefined && vencimiento >= today ? vencimiento : undefined;
}

/**
 * Las emitidas, de la más nueva a la más vieja. Las recibidas, primero las que hay que contestar, por vencimiento, y
 * después el resto.
 */
export async function listFceStatus(
  gateway: FceStatusGateway,
  query: FceStatusQuery,
  now: Date,
): Promise<FceStatusListing> {
  const today = arcaDateToIsoDate(formatDateAsArcaDate(now));
  const vouchers = (await gateway.listVouchers(query))
    .map((voucher) => ({ ...voucher, contestarHasta: answerDeadline(voucher, today) }))
    .toSorted(
      (a, b) =>
        (query.rol === 'receptor' ? (a.contestarHasta ?? '9999').localeCompare(b.contestarHasta ?? '9999') : 0) ||
        b.fecha.localeCompare(a.fecha) ||
        a.tipo - b.tipo ||
        a.puntoVenta - b.puntoVenta ||
        b.numero - a.numero,
    );

  return { query, vouchers };
}
