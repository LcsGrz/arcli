import {
  createSalesPointsCache,
  type SalesPointFilter,
  type SalesPointOption,
  salesPointOptions,
  type SalesPointsCache,
  type SalesPointService,
  type SalesPointsResult,
} from '../../modules/interactive/sales-points';
import { pointOfSaleToSave } from '../../modules/interactive/steps/config-offer';
import { validateIssuingPointOfSale, validatePointOfSale } from '../../modules/interactive/validators';
import { BACK, type Back, type WizardStep } from '../../modules/interactive/wizard';
import type { ParametersGateway, SalesPoint } from '../../modules/parameters/parameters';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { ArcaParametersGateway } from '../../services/arca/arca-parameters.gateway';
import { formatSalesPointRows, formatSalesPointsFailed, noticePanel, writeTerminalOutput } from '../../ui';
import { loadArcaRuntime } from '../arca-runtime';
import type { GlobalCliOptions } from '../types';

import { waitForArca } from './arca-wait';
import type { FilterListRow } from './filter-list';
import { askTextStep, chooseOrTypeStep } from './prompts';
import { offerConfig } from './save-to-config';
import type { InteractiveSession } from './session';

/*
 * El punto de venta desde la lista de ARCA (TUI-38): donde el asistente lo pide, se elige de los de WSFE (A, B, C, FCE y
 * recibos) o de WSFEX (la E), o se escribe otro con "Usar lo escrito". Sin lista (vacia o si ARCA falla), se escribe
 * como antes. Las reglas (que puntos, en que orden, la cache) son de `modules/interactive/sales-points`; los textos de
 * cada fila, de `formatSalesPointRows` (src/ui), que comparte el storybook.
 */

const LOADING_TEXT = 'Consultando los puntos de venta en ARCA...';

/**
 * La cache de lo que dura el asistente (`runInteractiveMode`), con el perfil de `options`. Cada consulta arma el runtime
 * adentro: si falta el certificado es un error mas, que no queda guardado (se reintenta la proxima vez).
 */
export function createAssistantSalesPoints(options: GlobalCliOptions): SalesPointsCache {
  return createSalesPointsCache({
    wsfe: () => new ArcaParametersGateway(new ArcaClientFactory().create(loadArcaRuntime(options))).getSalesPoints(),
    wsfex: () => new ArcaClientFactory().createExportGateway(loadArcaRuntime(options)).getSalesPoints(),
  });
}

/**
 * Los puntos de venta de WSFE de la cache de la sesion como gateway, para clasificar el asociado de una nota
 * (`classifyAssociatedPointOfSale`) sin volver a consultar lo que ya trajo la lista. Un error se propaga, como el del
 * gateway.
 */
export function sessionSalesPointsGateway(session: InteractiveSession): Pick<ParametersGateway, 'getSalesPoints'> {
  return {
    getSalesPoints: async (): Promise<SalesPoint[]> => {
      const result = await session.salesPoints.get('wsfe');

      if (!result.ok) {
        throw result.error;
      }

      return [...result.points];
    },
  };
}

export interface SessionWithPointOfSale {
  readonly pointOfSale: number;
  /** La misma sesion, con el punto de venta elegido en `runtime`: emitir y consultar usan ese. */
  readonly session: InteractiveSession;
}

/** El punto de venta de la sesion: el de la config o, ya elegido en el flujo, ese. Sin uno (o 0), `undefined`. */
export function configuredPointOfSale(session: InteractiveSession): number | undefined {
  return session.runtime.pointOfSale || session.runtime.config.puntoVentaPorDefecto || undefined;
}

/**
 * La sesion con el punto de venta elegido en el flujo porque la config no tiene uno: emitir y consultar usan ese, y la
 * entrada y el comando equivalente lo llevan explicito (`typedPointOfSale`). Sin elegido, la misma sesion.
 */
export function withChosenPointOfSale(
  session: InteractiveSession,
  pointOfSale: number | undefined,
): InteractiveSession {
  return pointOfSale === undefined
    ? session
    : { ...session, runtime: { ...session.runtime, pointOfSale }, typedPointOfSale: pointOfSale };
}

/** De donde sale la lista de una pregunta y cual es el punto de venta de la config, que va primero con su nota. */
export interface PointOfSaleList {
  readonly configured?: number;
  readonly load: () => Promise<SalesPointsResult>;
}

/** La lista de un servicio en la sesion. El de la config es el de la sesion, salvo uno elegido en este flujo. */
export function pointOfSaleList(session: InteractiveSession, service: SalesPointService): PointOfSaleList {
  return {
    configured: session.typedPointOfSale === undefined ? configuredPointOfSale(session) : undefined,
    load: () => session.salesPoints.get(service),
  };
}

/** Las filas de la lista (`formatSalesPointRows`). Escribir el numero entero es esa fila (`keywords`). */
export function salesPointRows(
  options: readonly SalesPointOption[],
  columns: number | undefined = process.stdout.columns || undefined,
): Array<FilterListRow<number>> {
  const labels = formatSalesPointRows(options, columns);

  return options.map((option, index) => ({
    keywords: String(option.number),
    label: labels[index] ?? String(option.number),
    short: String(option.number),
    value: option.number,
  }));
}

/**
 * Avisa que la lista no se pudo traer: un aviso amarillo antes de la pregunta, con que hacer. `onlyWsfe`: en
 * Configuracion, fallo la de A, B y C y la de la E se muestra igual.
 */
export function writeSalesPointsFailed(onlyWsfe = false): void {
  writeTerminalOutput(formatSalesPointsFailed(onlyWsfe));
}

export interface PointOfSaleQuestion {
  /** El que arranca marcado (o escrito, si no esta en la lista) cuando no hay `previous`. */
  readonly defaultValue?: number;
  /** Al emitir, solo los habilitados; al buscar una factura, todos (pudo salir de uno que hoy esta de baja). */
  readonly include: SalesPointFilter;
  readonly message: string;
  /** Lo elegido antes, al volver a la pregunta. */
  readonly previous?: number;
  /** Lo escrito ("Usar lo escrito", o el texto si no hay lista). */
  readonly validate: (text: string) => string | true;
}

/**
 * El punto de venta de la lista de ARCA, o escrito. Sin puntos en la lista, la pregunta de texto de siempre; si ARCA
 * fallo, antes el aviso que lo dice. Nunca corta el flujo: Esc devuelve `BACK`.
 */
export async function askPointOfSale(list: PointOfSaleList, question: PointOfSaleQuestion): Promise<Back | number> {
  const { defaultValue, include, message, previous, validate } = question;
  const result = await waitForArca(LOADING_TEXT, () => list.load(), { pending: true });

  if (!result.ok) {
    writeSalesPointsFailed();
  }

  const options = result.ok ? salesPointOptions(result.points, { configured: list.configured, include }) : [];

  if (options.length === 0) {
    const answer = await askTextStep(message, {
      defaultValue: defaultValue === undefined ? undefined : String(defaultValue),
      previousAnswer: previous === undefined ? undefined : String(previous),
      validate,
    });

    return answer === BACK ? BACK : Number(answer.trim());
  }

  return chooseOrTypeStep<number>(message, salesPointRows(options), {
    parse: (text) => Number(text),
    // Un numero que no es exactamente una fila (el 1, con el 10 en la lista) es ese numero, no la primera que coincide.
    preferTyped: true,
    previous: previous ?? defaultValue,
    validate,
  });
}

/**
 * El punto de venta del flujo: el de la config, sin preguntar; si no hay, lo pide de la lista de ARCA del servicio
 * (`wsfe` para A, B, C, FCE y recibos; `wsfex` para la E). Al emitir, solo los habilitados; en Mis comprobantes, todos
 * (`include`). Va despues de elegir el comprobante. Esc devuelve `undefined`.
 */
export async function requirePointOfSale(
  session: InteractiveSession,
  service: SalesPointService,
  previous?: number,
  include: SalesPointFilter = 'enabled',
): Promise<SessionWithPointOfSale | undefined> {
  const configured = configuredPointOfSale(session);

  if (configured) {
    return { pointOfSale: configured, session };
  }

  const pointOfSale = await askPointOfSale(pointOfSaleList(session, service), {
    include,
    message: 'Punto de venta',
    previous,
    // Uno que hoy no emite se puede buscar: el tope es solo del que emite.
    validate: include === 'enabled' ? validateIssuingPointOfSale[service] : validatePointOfSale,
  });

  return pointOfSale === BACK ? undefined : { pointOfSale, session: withChosenPointOfSale(session, pointOfSale) };
}

/** El punto de venta elegido para la E en un flujo: al volver a elegirla, la lista arranca en ese. */
export interface ChosenExportPointOfSale {
  value?: number;
}

/**
 * La E (factura, nota o "Repetir") con su punto de venta: el de la config o, si no hay, el de la lista de WSFEX
 * (TUI-38), arrancando en el elegido antes (`chosen`). Si `run` vuelve desde su primera pregunta (BACK), vuelve a la
 * lista de puntos de venta; Esc ahi devuelve BACK, al selector de comprobantes. Con el de la config, BACK sale directo.
 */
export async function withExportPointOfSale(
  session: InteractiveSession,
  run: (ready: SessionWithPointOfSale) => Promise<Back | void>,
  chosen: ChosenExportPointOfSale = {},
): Promise<Back | void> {
  return askingPointOfSale(session, 'wsfex', run, chosen);
}

/**
 * Corre `run` con el punto de venta de la config o con el de la lista del servicio, arrancando en `chosen`. Solo cuando
 * se preguntó (la sesión no traía uno), volver desde la primera pregunta de `run` (BACK) vuelve a la lista; Esc ahí
 * devuelve BACK.
 */
async function askingPointOfSale(
  session: InteractiveSession,
  service: SalesPointService,
  run: (ready: SessionWithPointOfSale) => Promise<Back | void>,
  chosen: ChosenExportPointOfSale,
): Promise<Back | void> {
  // De la sesión de entrada: la que devuelve `requirePointOfSale` lo trae aunque no se haya preguntado.
  const asks = configuredPointOfSale(session) === undefined;

  for (;;) {
    const ready = await requirePointOfSale(session, service, chosen.value);

    if (!ready) {
      return BACK;
    }

    if (asks) {
      chosen.value = ready.pointOfSale;
    }

    const result = await run(ready);

    if (result !== BACK || !asks) {
      return result;
    }
  }
}

/**
 * Emitir desde un comprobante que se está consultando (Mis comprobantes), con el punto de venta de esa consulta. El de
 * la config vale como siempre. Sin uno, el consultado se usa si ARCA lo tiene habilitado para emitir (la consulta
 * ofrece también los bloqueados y los de baja); si no, se pide como siempre (`askingPointOfSale`).
 */
export async function withQueriedPointOfSale(
  session: InteractiveSession,
  service: SalesPointService,
  queried: number,
  run: (ready: InteractiveSession) => Promise<Back | void>,
): Promise<Back | void> {
  if (configuredPointOfSale(session)) {
    return run(session);
  }

  const result = await waitForArca(LOADING_TEXT, () => session.salesPoints.get(service), { pending: true });
  const enabled = result.ok ? salesPointOptions(result.points, { include: 'enabled' }) : [];

  if (enabled.some(({ number }) => number === queried)) {
    return run(withChosenPointOfSale(session, queried));
  }

  if (enabled.length > 0) {
    writeTerminalOutput(
      noticePanel(`El punto de venta ${queried} no está habilitado en ARCA para emitir: elegí otro.`, 'warning'),
    );
  }

  // Sin lista no se sabe si sirve: la pregunta arranca con el consultado.
  return askingPointOfSale(session, service, (ready) => run(ready.session), {
    value: enabled.length === 0 ? queried : undefined,
  });
}

/**
 * El paso del punto de venta de A, B, C, FCE y recibos, despues del comprobante, si `configured` (el de la config) no
 * esta. Con la E, su propio asistente ya lo pidio de la lista de WSFEX.
 */
export function pointOfSaleStep<S extends { readonly exported?: boolean; readonly pointOfSale?: number }>(
  session: InteractiveSession,
  configured: number | undefined,
): WizardStep<S> {
  return {
    name: 'punto-venta',
    run: async (_state, { previous }) => {
      const ready = await requirePointOfSale(session, 'wsfe', previous?.pointOfSale);

      return ready ? ({ pointOfSale: ready.pointOfSale } as Partial<S>) : BACK;
    },
    skip: (state) => configured !== undefined || Boolean(state.exported),
  };
}

/**
 * Despues de emitir A, B, C, FCE, un recibo o una nota: el punto de venta elegido en el flujo porque la config no
 * tenia, si ARCA autorizo el comprobante, se ofrece guardar en `puntoVenta` (TUI-38). Con el de la config no hay nada
 * que ofrecer. Despues de una E no se ofrece: `puntoVenta` es uno solo, y uno de WSFEX haria que A, B y C salgan por
 * ese sin preguntar.
 */
export async function offerSavingPointOfSale(session: InteractiveSession, authorized: boolean): Promise<void> {
  await offerConfig(
    pointOfSaleToSave(session.typedPointOfSale, session.runtime.config.puntoVentaPorDefecto, authorized),
  );
}
