import { ArcaDeadlineError } from '../../lib/errors/deadline-error';

import type { ExportGateway } from './export.gateway';

/**
 * Una tabla que ARCA no contesto en su plazo, entregada de nuevo desde la memoria. Es un plazo vencido con el mismo
 * texto (se tolera y avisa igual), pero no es un error de conexion de ahora: no cuenta para la regla de los dos errores
 * de conexion (`createExportTableReader`), que con uno de hace minutos cortaria la vista previa sin volver a consultar.
 */
export class RememberedTableTimeout extends ArcaDeadlineError {
  public constructor(original: ArcaDeadlineError) {
    super('ARCA', 0);
    this.message = original.message;
    this.name = 'RememberedTableTimeout';
    this.cause = original;
  }
}

/** Los plazos vencidos de las tablas de un gateway con memoria (`cacheExportTables`). */
interface ExportTableTimeouts {
  /** Cuantas veces una tabla fallo por plazo vencido, de ahora o de la memoria: se compara antes y despues de leer. */
  readonly count: () => number;
  /** Olvida los plazos vencidos guardados: la proxima lectura de esas tablas vuelve a consultar ARCA. */
  readonly forget: () => void;
}

export interface CachedExportGateway extends ExportGateway {
  readonly tableTimeouts: ExportTableTimeouts;
}

/** Un plazo vencido de ARCA. El del login (WSAA) no se guarda: no es de la tabla. */
function timedOut(error: unknown): error is ArcaDeadlineError {
  return error instanceof ArcaDeadlineError && error.service === 'ARCA';
}

/**
 * El gateway con las tablas de WSFEX en memoria, para una corrida o un comprobante. Solo las tablas (con los puntos de
 * venta): la cotizacion, los numeros, los comprobantes y los permisos se consultan siempre, y `authorize` pasa tal cual.
 *
 * Una respuesta se recuerda y los pedidos simultaneos comparten la consulta. Un error rapido no se guarda: al volver a
 * la pregunta se reintenta. Un plazo vencido si, para no esperar otros 30 s en la vista previa del mismo comprobante:
 * los pedidos siguientes reciben un `RememberedTableTimeout` hasta que `tableTimeouts.forget` lo borra.
 */
export function cacheExportTables(gateway: ExportGateway): CachedExportGateway {
  let timeouts = 0;
  const forgetters: Array<() => void> = [];

  const once = <T>(query: () => Promise<T>): (() => Promise<T>) => {
    let pending: Promise<T> | undefined;
    let stored: ArcaDeadlineError | undefined;

    forgetters.push(() => {
      stored = undefined;
    });

    return () => {
      if (stored) {
        timeouts += 1;

        return Promise.reject(new RememberedTableTimeout(stored));
      }

      pending ??= query().catch((error: unknown) => {
        pending = undefined;

        if (timedOut(error)) {
          stored = error;
          timeouts += 1;
        }

        throw error;
      });

      return pending;
    };
  };

  return {
    authorize: (payload) => gateway.authorize(payload),
    checkPermit: (permit, destinationCountry) => gateway.checkPermit(permit, destinationCountry),
    getActivities: once(() => gateway.getActivities()),
    getCurrencies: once(() => gateway.getCurrencies()),
    getDestinationCountries: once(() => gateway.getDestinationCountries()),
    getDestinationCountryCuits: once(() => gateway.getDestinationCountryCuits()),
    getIncoterms: once(() => gateway.getIncoterms()),
    getLanguages: once(() => gateway.getLanguages()),
    getLastRequestId: () => gateway.getLastRequestId(),
    getLastVoucherNumber: (arcaType, pointOfSale, purpose) =>
      gateway.getLastVoucherNumber(arcaType, pointOfSale, purpose),
    getQuotations: (arcaDate) => gateway.getQuotations(arcaDate),
    getSalesPoints: once(() => gateway.getSalesPoints()),
    getUnits: once(() => gateway.getUnits()),
    getVoucher: (query) => gateway.getVoucher(query),
    tableTimeouts: {
      count: () => timeouts,
      forget: () => {
        for (const forget of forgetters) {
          forget();
        }
      },
    },
  };
}
