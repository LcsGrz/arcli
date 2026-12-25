import type { ArcaServices } from '../../arca/services/index.js';
import type { Answer, QueryOptions } from '../../arca/services/operation.js';
import type { FECAEAGetResponse } from '../../arca/services/wsfe/types.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { assertNoErrors, toMotivos } from '../invoices/issue.js';
import { addDays, fromArcaDate, todayInArgentina } from '../validation/dates.js';
import { isDate } from '../validation/shape.js';

/** Los plazos son los de la RG 5782/2025, artículos 4 y 6. */
export interface QuincenaCaea {
  readonly desde: string;
  readonly hasta: string;
  /** Hasta cuándo se informa lo emitido y los puntos de venta sin uso: ocho días corridos después de `hasta`. */
  readonly informarHasta: string;
  readonly orden: 1 | 2;
  /** Cinco días corridos antes de `desde`. Se puede pedir hasta el último día de la quincena. */
  readonly pedirDesde: string;
  /** `AAAA-MM`. */
  readonly periodo: string;
}

export interface Caea extends Pick<QuincenaCaea, 'desde' | 'hasta' | 'orden' | 'periodo'> {
  readonly caea: string;
  /** Lo que dijo ARCA, que manda sobre el cálculo de `quincenaCaea`. */
  readonly informarHasta: string;
}

export interface ConsultasCaea {
  /** El CAEA de la quincena de esa fecha (hoy, si no va), o `undefined` si no se pidió. */
  readonly consultar: (fecha?: string, opciones?: QueryOptions) => Promise<Caea | undefined>;
}

export interface CodigosCaea extends ConsultasCaea {
  /** El CAEA de la quincena de esa fecha (hoy, si no va). Si ya se había pedido, trae ese: hay uno solo por CUIT. */
  readonly pedir: (fecha?: string) => Promise<Caea>;
}

const REQUEST_DAYS_BEFORE = 5;
const REPORT_DAYS_AFTER = 8;
const NOT_FOUND = 602;
const ALREADY_GRANTED = 15_008;

/** A qué quincena pertenece una fecha (hoy en Argentina, si no va) y sus plazos. No consulta a ARCA. */
export function quincenaCaea(fecha: string = todayInArgentina(Date.now())): QuincenaCaea {
  if (!isDate(fecha)) {
    throw new ArcaError('ENTRADA_INVALIDA', 'La fecha va como AAAA-MM-DD.', { enviado: false });
  }

  const periodo = fecha.slice(0, 7);
  const orden = Number(fecha.slice(8)) <= 15 ? 1 : 2;
  const desde = `${periodo}-${orden === 1 ? '01' : '16'}`;
  // El día 1 del mes que viene, menos uno.
  const hasta = orden === 1 ? `${periodo}-15` : addDays(`${addDays(`${periodo}-28`, 4).slice(0, 7)}-01`, -1);

  return {
    desde,
    hasta,
    informarHasta: addDays(hasta, REPORT_DAYS_AFTER),
    orden,
    pedirDesde: addDays(desde, -REQUEST_DAYS_BEFORE),
    periodo,
  };
}

function readCaea(answer: Answer<FECAEAGetResponse> | undefined, { orden, periodo }: QuincenaCaea): Caea {
  assertNoErrors(toMotivos(answer?.Errors?.Err));

  const { CAEA: caea, FchTopeInf, FchVigDesde, FchVigHasta, Orden, Periodo } = answer?.ResultGet ?? {};
  const desde = fromArcaDate(FchVigDesde);
  const hasta = fromArcaDate(FchVigHasta);
  const informarHasta = fromArcaDate(FchTopeInf);

  if (!caea || !desde || !hasta || !informarHasta || Orden !== orden || String(Periodo) !== periodo.replace('-', '')) {
    throw new ArcaError('RESPUESTA_ILEGIBLE', 'ARCA contestó sin el CAEA de esa quincena.', { enviado: true });
  }

  return { caea, desde, hasta, informarHasta, orden, periodo };
}

const hasError = (answer: Answer<FECAEAGetResponse> | undefined, code: number): boolean =>
  (answer?.Errors?.Err ?? []).some(({ Code }) => Code === code);

export function createCaea(wsfe: Pick<ArcaServices['wsfe'], 'FECAEAConsultar' | 'FECAEASolicitar'>): CodigosCaea {
  const toRequest = ({ orden, periodo }: QuincenaCaea) => ({
    Orden: orden,
    Periodo: Number(periodo.replace('-', '')),
  });
  const consultar: ConsultasCaea['consultar'] = async (fecha, opciones = {}) => {
    const quincena = quincenaCaea(fecha);
    const { FECAEAConsultarResult: answer } = await wsfe.FECAEAConsultar(toRequest(quincena), opciones);

    return hasError(answer, NOT_FOUND) ? undefined : readCaea(answer, quincena);
  };

  return {
    consultar,
    pedir: async (fecha) => {
      const quincena = quincenaCaea(fecha);
      const known = await consultar(quincena.desde);

      if (known) return known;

      const { FECAEASolicitarResult: answer } = await wsfe.FECAEASolicitar(toRequest(quincena));
      // Otro programa lo pidió entre las dos llamadas.
      const granted = hasError(answer, ALREADY_GRANTED) ? await consultar(quincena.desde) : undefined;

      return granted ?? readCaea(answer, quincena);
    },
  };
}
