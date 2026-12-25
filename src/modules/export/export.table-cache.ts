import { onceUntilFailure } from '../../lib/concurrency/once';
import { ArcaDeadlineError } from '../../lib/errors/deadline-error';

import type { ExportGateway } from './export.gateway';

/** El nombre de cada tabla, como lo dicen los avisos (`unreadExportTableWarnings`). */
type ExportTableName =
  | 'actividades'
  | 'CUIT de países'
  | 'idiomas'
  | 'incoterms'
  | 'monedas'
  | 'países'
  | 'puntos de venta'
  | 'unidades de medida';

/** Los plazos vencidos de las tablas de un gateway con memoria (`cacheExportTables`). */
interface ExportTableTimeouts {
  /**
   * Cada vez que una tabla fallo por plazo vencido, de ahora o de la memoria, en orden: se compara el largo antes y
   * despues de leer, y lo nuevo dice que tablas fueron.
   */
  readonly log: () => readonly ExportTableName[];
  /** Olvida todos los plazos vencidos guardados: la proxima lectura de esas tablas vuelve a consultar ARCA. */
  readonly forget: () => void;
}

export interface CachedExportGateway extends ExportGateway {
  /**
   * El mismo gateway para las preguntas del asistente: cada tabla, antes de leer, olvida su plazo vencido guardado.
   * Quien eligio responder esa pregunta espera la consulta; la memoria del plazo es para que la vista previa no espere
   * dos veces. Lo que no es una tabla pasa igual.
   */
  readonly asking: ExportGateway;
  /**
   * La tabla cuya ultima consulta fallo con este mismo error (el objeto, no el mensaje): la de ahora o el plazo vencido
   * guardado. Sirve para saber si lo que corto una vista previa fue una tabla y cual.
   */
  readonly failedTable: (error: unknown) => ExportTableName | undefined;
  readonly tableTimeouts: ExportTableTimeouts;
}

/** Un plazo vencido de ARCA. El del login (WSAA) no se guarda: no es de la tabla. */
function timedOut(error: unknown): error is ArcaDeadlineError {
  return error instanceof ArcaDeadlineError && error.service === 'ARCA';
}

/** Una tabla en memoria: la lectura de siempre, la de una pregunta y como olvidar su plazo vencido. */
interface CachedTable<T> {
  readonly ask: () => Promise<T>;
  /** Si la ultima consulta fallo con este error. */
  readonly failedWith: (error: unknown) => boolean;
  readonly forget: () => void;
  readonly name: ExportTableName;
  readonly read: () => Promise<T>;
}

/**
 * El gateway con las tablas de WSFEX en memoria, para una corrida o un comprobante. Solo las tablas (con los puntos de
 * venta): la cotizacion, los numeros, los comprobantes y los permisos se consultan siempre, y `authorize` pasa tal cual.
 *
 * Una respuesta se recuerda y los pedidos simultaneos comparten la consulta (`onceUntilFailure`). Un error rapido no se
 * guarda: al volver a la pregunta se reintenta. Un plazo vencido si, para no esperar otros 30 s en la vista previa del
 * mismo comprobante: los pedidos siguientes reciben el mismo error hasta que se olvida (`tableTimeouts.forget`, o la
 * pregunta de esa tabla, `asking`).
 */
export function cacheExportTables(gateway: ExportGateway): CachedExportGateway {
  const timeouts: ExportTableName[] = [];
  const tables: Array<CachedTable<unknown>> = [];

  const cached = <T>(name: ExportTableName, query: () => Promise<T>): CachedTable<T> => {
    let stored: ArcaDeadlineError | undefined;
    let lastError: unknown;
    const once = onceUntilFailure(async () => {
      try {
        lastError = undefined;

        return await query();
      } catch (error) {
        lastError = error;

        if (timedOut(error)) {
          stored = error;
          timeouts.push(name);
        }

        throw error;
      }
    });
    const read = (): Promise<T> => {
      if (stored) {
        timeouts.push(name);

        return Promise.reject(stored);
      }

      return once();
    };
    const forget = () => {
      stored = undefined;
    };
    const table = {
      ask: () => {
        forget();

        return read();
      },
      // Mientras está guardado no se consulta: `stored` es también `lastError`.
      failedWith: (error: unknown) => error !== undefined && error === lastError,
      forget,
      name,
      read,
    };

    tables.push(table);

    return table;
  };

  const activities = cached('actividades', () => gateway.getActivities());
  const currencies = cached('monedas', () => gateway.getCurrencies());
  const countries = cached('países', () => gateway.getDestinationCountries());
  const countryCuits = cached('CUIT de países', () => gateway.getDestinationCountryCuits());
  const incoterms = cached('incoterms', () => gateway.getIncoterms());
  const languages = cached('idiomas', () => gateway.getLanguages());
  const salesPoints = cached('puntos de venta', () => gateway.getSalesPoints());
  const units = cached('unidades de medida', () => gateway.getUnits());

  const passed: ExportGateway = {
    authorize: (payload) => gateway.authorize(payload),
    checkPermit: (permit, destinationCountry) => gateway.checkPermit(permit, destinationCountry),
    getActivities: activities.read,
    getCurrencies: currencies.read,
    getDestinationCountries: countries.read,
    getDestinationCountryCuits: countryCuits.read,
    getIncoterms: incoterms.read,
    getLanguages: languages.read,
    getLastRequestId: () => gateway.getLastRequestId(),
    getLastVoucherNumber: (arcaType, pointOfSale, purpose) =>
      gateway.getLastVoucherNumber(arcaType, pointOfSale, purpose),
    getQuotations: (arcaDate) => gateway.getQuotations(arcaDate),
    getSalesPoints: salesPoints.read,
    getUnits: units.read,
    getVoucher: (query) => gateway.getVoucher(query),
  };

  return {
    ...passed,
    asking: {
      ...passed,
      getActivities: activities.ask,
      getCurrencies: currencies.ask,
      getDestinationCountries: countries.ask,
      getDestinationCountryCuits: countryCuits.ask,
      getIncoterms: incoterms.ask,
      getLanguages: languages.ask,
      getSalesPoints: salesPoints.ask,
      getUnits: units.ask,
    },
    failedTable: (error) => tables.find((table) => table.failedWith(error))?.name,
    tableTimeouts: {
      log: () => [...timeouts],
      forget: () => {
        for (const table of tables) {
          table.forget();
        }
      },
    },
  };
}
