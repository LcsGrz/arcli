import { setTimeout as pause } from 'node:timers/promises';

import type { QueryOptions } from '../../arca/services/operation.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { isDate } from '../validation/shape.js';

import type { ComprobanteEmitido } from './invoices.js';
import type { IdentidadComprobante } from './types.js';

export interface OpcionesRecorrido extends QueryOptions {
  /** Desde qué número se va para atrás. Para retomar, el anterior al último que se recibió. Si falta, el último. */
  readonly desdeNumero?: number;
  /** Se detiene al pasar esta fecha, `AAAA-MM-DD`: ARCA no deja emitir con una anterior a la del último. */
  readonly fechaDesde?: string;
  /** Los posteriores no se entregan, pero hay que pedirlos igual para llegar. `AAAA-MM-DD`. */
  readonly fechaHasta?: string;
  /** Cuántos entregar como mucho. */
  readonly maximo?: number;
  /** Entre un pedido y el siguiente, para no saturar a ARCA. 200 si no va. */
  readonly pausaMs?: number;
}

interface Source<Voucher extends ComprobanteEmitido> {
  readonly consult: (comprobante: IdentidadComprobante, opciones: QueryOptions) => Promise<Voucher | undefined>;
  readonly last: (serie: Omit<IdentidadComprobante, 'numero'>, opciones: QueryOptions) => Promise<number>;
}

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });

async function consultOrName<Voucher extends ComprobanteEmitido>(
  { consult }: Source<Voucher>,
  comprobante: IdentidadComprobante,
  options: QueryOptions,
): Promise<Voucher> {
  let found: Voucher | undefined;

  try {
    found = await consult(comprobante, options);
  } catch (error) {
    if (!(error instanceof ArcaError)) throw error;

    throw new ArcaError(error.codigo, `Comprobante ${comprobante.numero}: ${error.message}`, {
      causa: error,
      enviado: error.enviado,
      estadoHttp: error.estadoHttp,
      ...(error.falla ? { falla: error.falla } : {}),
    });
  }

  // La numeración no tiene huecos: saltearlo escondería un comprobante.
  if (!found) {
    throw new ArcaError('ERROR_ARCA', `Comprobante ${comprobante.numero}: ARCA dice que no lo tiene.`, {
      enviado: true,
    });
  }

  return found;
}

/** De uno en uno, del último para atrás. */
export async function* walk<Voucher extends ComprobanteEmitido>(
  source: Source<Voucher>,
  serie: Omit<IdentidadComprobante, 'numero'>,
  { desdeNumero, fechaDesde, fechaHasta, maximo = Infinity, pausaMs = 200, ...options }: OpcionesRecorrido,
): AsyncGenerator<Voucher, void, void> {
  if ([fechaDesde, fechaHasta].some((date) => date !== undefined && !isDate(date))) {
    throw invalid('`fechaDesde` y `fechaHasta` tienen que ser AAAA-MM-DD, de un día que exista.');
  }

  if (![desdeNumero ?? 0, maximo].every((value) => value === Infinity || (Number.isInteger(value) && value >= 0))) {
    throw invalid('`desdeNumero` y `maximo` tienen que ser enteros, de 0 para arriba.');
  }

  let given = 0;

  for (let numero = desdeNumero ?? (await source.last(serie, options)); numero > 0 && given < maximo; numero -= 1) {
    const comprobante = await consultOrName(source, { ...serie, numero }, options);
    const { fecha } = comprobante;

    if ((fechaDesde ?? fechaHasta) !== undefined && fecha === undefined) {
      throw new ArcaError('RESPUESTA_ILEGIBLE', `Comprobante ${numero}: ARCA no mandó su fecha.`, { enviado: true });
    }

    if (fechaDesde !== undefined && fecha !== undefined && fecha < fechaDesde) return;

    if (fechaHasta === undefined || fecha === undefined || fecha <= fechaHasta) {
      given += 1;
      yield comprobante;
    }

    if (numero > 1 && given < maximo) await pause(pausaMs);
  }
}
