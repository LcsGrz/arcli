import { onceUntilFailure } from '../../lib/concurrency/once';
import type { SalesPoint } from '../parameters/parameters';

/**
 * Los puntos de venta que el asistente ofrece en una lista (TUI-38): los de WSFE (A, B, C, FCE y recibos) y los de
 * WSFEX (la E). Puro, salvo la cache, que solo guarda lo que le pasan.
 */

/** De que servicio de ARCA sale una lista. */
export type SalesPointService = 'wsfe' | 'wsfex';

/** La lista de un servicio, o por que no se pudo traer. Una lista vacia (602 en WSFE) no es un error. */
export type SalesPointsResult =
  { readonly ok: false; readonly error: unknown } | { readonly ok: true; readonly points: readonly SalesPoint[] };

export interface SalesPointsCache {
  /** La lista del servicio: la primera vez se consulta, despues es la misma. Nunca rechaza. */
  get(service: SalesPointService): Promise<SalesPointsResult>;
}

/**
 * Lo que dura una sesion del asistente (hasta salir de `runInteractiveMode`): cada servicio se consulta una sola vez,
 * la primera que hace falta, y los pedidos simultaneos comparten la consulta. Un error no se guarda: el pedido
 * siguiente vuelve a consultar. Cada `load` puede fallar antes de llegar a ARCA (sin certificado): es un error mas.
 */
export function createSalesPointsCache(
  loaders: Readonly<Record<SalesPointService, () => Promise<readonly SalesPoint[]>>>,
): SalesPointsCache {
  const cached: Record<SalesPointService, () => Promise<readonly SalesPoint[]>> = {
    // `async`: un `load` que tira sin promesa tambien llega como rechazo.
    wsfe: onceUntilFailure(async () => loaders.wsfe()),
    wsfex: onceUntilFailure(async () => loaders.wsfex()),
  };

  return {
    get: (service) =>
      cached[service]().then(
        (points): SalesPointsResult => ({ ok: true, points }),
        (error: unknown): SalesPointsResult => ({ error, ok: false }),
      ),
  };
}

/**
 * Si se puede emitir con el: ni bloqueado ni dado de baja.
 *
 * @internal Exportado para los tests.
 */
export function isEnabledSalesPoint(point: SalesPoint): boolean {
  return !point.blocked && !point.closedOn;
}

/** Por que un punto de venta no esta habilitado: bloqueado, o dado de baja desde `since` (yyyymmdd). */
type SalesPointStatus = { readonly kind: 'blocked' } | { readonly kind: 'closed'; readonly since: string };

/** Una fila de la lista: los datos, sin formato; la pantalla arma el texto. */
export interface SalesPointOption {
  readonly number: number;
  /** El tipo de emision que informa ARCA (`CAE - RECE`); WSFEX no lo trae. */
  readonly emissionType?: string;
  /** Sin definir si esta habilitado. */
  readonly status?: SalesPointStatus;
  /** Para que sirve, solo en la lista de la configuracion, en orden: WSFE y WSFEX. */
  readonly services: readonly SalesPointService[];
  /** El de la config: va primero, con su nota. */
  readonly configured: boolean;
}

/** Al emitir y en la config, solo los habilitados (con uno bloqueado ARCA rechaza); al buscar una factura, todos. */
export type SalesPointFilter = 'all' | 'enabled';

export interface SalesPointOptionsInput {
  /** El punto de venta de la config, si hay. */
  readonly configured?: number;
  readonly include: SalesPointFilter;
}

function statusOf(point: SalesPoint): SalesPointStatus | undefined {
  if (point.blocked) {
    return { kind: 'blocked' };
  }

  return point.closedOn ? { kind: 'closed', since: point.closedOn } : undefined;
}

/** El de la config primero; el resto queda en el orden en que vino. */
function configuredFirst(options: readonly SalesPointOption[]): SalesPointOption[] {
  return [...options.filter((option) => option.configured), ...options.filter((option) => !option.configured)];
}

/** La lista de un servicio, en el orden de ARCA, sin numeros repetidos. */
export function salesPointOptions(
  points: readonly SalesPoint[],
  { configured, include }: SalesPointOptionsInput,
): SalesPointOption[] {
  const seen = new Set<number>();
  const options = points.flatMap((point): SalesPointOption[] => {
    if (seen.has(point.number) || (include === 'enabled' && !isEnabledSalesPoint(point))) {
      return [];
    }

    seen.add(point.number);

    return [
      {
        configured: point.number === configured,
        ...(point.emissionType === undefined ? {} : { emissionType: point.emissionType }),
        number: point.number,
        services: [],
        ...(statusOf(point) === undefined ? {} : { status: statusOf(point) }),
      },
    ];
  });

  return configuredFirst(options);
}

/**
 * La lista de "Configuracion -> Punto de venta": los habilitados de WSFE y de WSFEX juntos, porque hay una sola clave
 * `puntoVenta` para los dos. Cada fila dice para que sirve; un numero que esta en los dos es una fila con las dos
 * marcas y el tipo de emision de WSFE (WSFEX no lo trae). Ordenada por numero, con el de la config primero.
 */
export function configSalesPointOptions(
  points: Readonly<Record<SalesPointService, readonly SalesPoint[]>>,
  configured?: number,
): SalesPointOption[] {
  const byNumber = new Map<number, { emissionType?: string; services: SalesPointService[] }>();

  for (const service of ['wsfe', 'wsfex'] as const) {
    for (const point of points[service].filter(isEnabledSalesPoint)) {
      const row = byNumber.get(point.number);

      if (!row) {
        byNumber.set(point.number, { emissionType: point.emissionType, services: [service] });
      } else if (!row.services.includes(service)) {
        row.services.push(service);
        row.emissionType ??= point.emissionType;
      }
    }
  }

  const options = [...byNumber.entries()]
    .toSorted(([first], [second]) => first - second)
    .map(([number, row]): SalesPointOption => ({
      configured: number === configured,
      ...(row.emissionType === undefined ? {} : { emissionType: row.emissionType }),
      number,
      services: row.services,
    }));

  return configuredFirst(options);
}
