import { onceUntilFailure } from '../../lib/concurrency/once';
import { type SalesPoint, salesPointToEntry } from '../parameters/parameters';

/**
 * Los puntos de venta que el asistente ofrece en una lista (TUI-38): los de WSFE (A, B, C, FCE y recibos) y los de
 * WSFEX (la E). Puro, salvo la cache, que solo guarda lo que le pasan.
 */

/** De que servicio de ARCA sale una lista. */
export type SalesPointService = 'wsfe' | 'wsfex';

/**
 * Como se lee cada servicio en la lista de la configuracion, donde van juntos.
 *
 * @internal Exportado para los tests.
 */
export const SALES_POINT_SERVICE_LABELS: Readonly<Record<SalesPointService, string>> = {
  wsfe: 'A, B y C',
  wsfex: 'Exportación (E)',
};

/** La nota de la fila del punto de venta que ya esta en la config. */
export const CONFIGURED_SALES_POINT_NOTE = '(el de tu configuración)';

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

/** Una fila de la lista: los datos, sin formato; la pantalla arma el texto. */
export interface SalesPointOption {
  readonly number: number;
  /** El tipo de emision que informa ARCA (`CAE - RECE`); en WSFEX, el fijo del adaptador. */
  readonly emissionType: string;
  /** `bloqueado` o `de baja desde yyyymmdd`; sin definir si esta habilitado. */
  readonly status?: string;
  /** Para que sirve (`SALES_POINT_SERVICE_LABELS`), solo en la lista de la configuracion, en orden: WSFE y WSFEX. */
  readonly services: readonly string[];
  /** El de la config: va primero, con `CONFIGURED_SALES_POINT_NOTE`. */
  readonly configured: boolean;
}

/** Al emitir y en la config, solo los habilitados (con uno bloqueado ARCA rechaza); al buscar una factura, todos. */
export type SalesPointFilter = 'all' | 'enabled';

export interface SalesPointOptionsInput {
  /** El punto de venta de la config, si hay. */
  readonly configured?: number;
  readonly include: SalesPointFilter;
}

function statusOf(point: SalesPoint): string | undefined {
  return isEnabledSalesPoint(point) ? undefined : salesPointToEntry(point).detail;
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
        emissionType: point.emissionType,
        number: point.number,
        services: [],
        status: statusOf(point),
      },
    ];
  });

  return configuredFirst(options);
}

/**
 * La lista de "Configuracion -> Punto de venta": los habilitados de WSFE y de WSFEX juntos, porque hay una sola clave
 * `puntoVenta` para los dos. Cada fila dice para que sirve; un numero que esta en los dos es una fila con las dos
 * marcas y el tipo de emision de WSFE. Ordenada por numero, con el de la config primero.
 */
export function configSalesPointOptions(
  points: Readonly<Record<SalesPointService, readonly SalesPoint[]>>,
  configured?: number,
): SalesPointOption[] {
  const byNumber = new Map<number, { emissionType: string; services: SalesPointService[] }>();

  for (const service of ['wsfe', 'wsfex'] as const) {
    for (const point of points[service].filter(isEnabledSalesPoint)) {
      const row = byNumber.get(point.number);

      if (!row) {
        byNumber.set(point.number, { emissionType: point.emissionType, services: [service] });
      } else if (!row.services.includes(service)) {
        row.services.push(service);
      }
    }
  }

  const options = [...byNumber.entries()]
    .toSorted(([first], [second]) => first - second)
    .map(([number, row]): SalesPointOption => ({
      configured: number === configured,
      emissionType: row.emissionType,
      number,
      services: row.services.map((service) => SALES_POINT_SERVICE_LABELS[service]),
    }));

  return configuredFirst(options);
}
