import {
  CONFIGURED_SALES_POINT_NOTE,
  createSalesPointsCache,
  type SalesPointFilter,
  type SalesPointOption,
  salesPointOptions,
  type SalesPointsCache,
  type SalesPointService,
  type SalesPointsResult,
} from '../../modules/interactive/sales-points';
import { pointOfSaleToSave } from '../../modules/interactive/steps/config-offer';
import { validatePointOfSale } from '../../modules/interactive/validators';
import { BACK, type Back, type WizardStep } from '../../modules/interactive/wizard';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { ArcaParametersGateway } from '../../services/arca/arca-parameters.gateway';
import { colorize, formatSalesPointRows, writeTerminalOutput } from '../../ui';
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
 * como antes. Las reglas (que puntos, en que orden, la cache) son de `modules/interactive/sales-points`.
 */

/** La linea antes de la pregunta cuando la lista no se pudo traer: sin certificado, sin red o con ARCA caido. */
const SALES_POINTS_FAILED = 'No se pudo traer la lista de ARCA: escribí el número.';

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

/** La cache del asistente o, en una sesion armada sin ella (los tests de un flujo), una con la sesion. */
function salesPointsOf(session: InteractiveSession): SalesPointsCache {
  return (
    session.salesPoints ??
    createSalesPointsCache({
      wsfe: () => new ArcaParametersGateway(session.arca).getSalesPoints(),
      wsfex: () => new ArcaClientFactory().createExportGateway(session.runtime).getSalesPoints(),
    })
  );
}

/** De donde sale la lista de una pregunta y cual es el punto de venta de la config, que va primero con su nota. */
export interface PointOfSaleList {
  readonly configured?: number;
  readonly load: () => Promise<SalesPointsResult>;
}

/** La lista de un servicio en la sesion. El de la config es el de la sesion, salvo uno elegido en este flujo. */
export function pointOfSaleList(session: InteractiveSession, service: SalesPointService): PointOfSaleList {
  return {
    configured:
      session.typedPointOfSale === undefined
        ? session.runtime.pointOfSale || session.runtime.config.puntoVentaPorDefecto || undefined
        : undefined,
    load: () => salesPointsOf(session).get(service),
  };
}

/**
 * Las filas de la lista (`formatSalesPointRows`): el estado solo si no esta habilitado; en la de la configuracion, para
 * que sirve; el de la config, con su nota. Escribir el numero entero es esa fila (`keywords`).
 */
export function salesPointRows(
  options: readonly SalesPointOption[],
  columns: number | undefined = process.stdout.columns || undefined,
): Array<FilterListRow<number>> {
  const labels = formatSalesPointRows(
    options.map((option) => ({
      details: [...(option.status ? [option.status] : []), ...option.services],
      emissionType: option.emissionType,
      note: option.configured ? CONFIGURED_SALES_POINT_NOTE : undefined,
      number: option.number,
    })),
    columns,
  );

  return options.map((option, index) => ({
    keywords: String(option.number),
    label: labels[index] ?? String(option.number),
    short: String(option.number),
    value: option.number,
  }));
}

/** Avisa que la lista no se pudo traer: una linea gris antes de la pregunta, que se responde escribiendo. */
export function writeSalesPointsFailed(): void {
  writeTerminalOutput(colorize(SALES_POINTS_FAILED, 'muted'));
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
 * fallo, antes la linea que lo dice. Nunca corta el flujo: Esc devuelve `BACK`.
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
 * Sin punto de venta en la config, el del flujo, de la lista del servicio con solo los habilitados (TUI-38). Va
 * despues de elegir el comprobante: hasta ahi no se sabe si la lista es la de WSFE o la de WSFEX.
 */
export function askFlowPointOfSale(
  session: InteractiveSession,
  service: SalesPointService,
  previous?: number,
): Promise<Back | number> {
  return askPointOfSale(pointOfSaleList(session, service), {
    include: 'enabled',
    message: 'Punto de venta:',
    previous,
    validate: validatePointOfSale,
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
      const pointOfSale = await askFlowPointOfSale(session, 'wsfe', previous?.pointOfSale);

      return pointOfSale === BACK ? BACK : ({ pointOfSale } as Partial<S>);
    },
    skip: (state) => configured !== undefined || Boolean(state.exported),
  };
}

/**
 * Despues de emitir: el punto de venta elegido en el flujo porque la config no tenia, si ARCA autorizo el comprobante,
 * se ofrece guardar en `puntoVenta` (TUI-38). Con el de la config no hay nada que ofrecer.
 */
export async function offerSavingPointOfSale(session: InteractiveSession, authorized: boolean): Promise<void> {
  await offerConfig(
    pointOfSaleToSave(session.typedPointOfSale, session.runtime.config.puntoVentaPorDefecto, authorized),
  );
}
