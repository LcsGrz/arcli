import { formatArgentinePercentage } from '../../lib/numbers/argentine-amount';
import { formatClientDocument } from '../clients/client-rules';
import { orNull } from '../period-vouchers/period-vouchers.export';
import { fromCents } from '../vouchers/voucher-record.values';
import type { VoucherDateRange } from '../vouchers/voucher-series';

import { days, pesos } from './billed-summary.labels';
import type { BestClient, SummaryComparison, SummaryGap } from './billed-summary.types';

/* Los textos y el `--json` de la comparación con un año antes y del mejor cliente. */

/** Lo que falta para poder comparar. */
export const comparisonGaps = (comparison: SummaryComparison): readonly SummaryGap[] =>
  'motivo' in comparison ? comparison.faltantes : [];

/** Por qué no se compara o, si se compara, lo que hay que saber antes de usarlo. */
export function comparisonNotice(comparison: SummaryComparison): string {
  const range = days(comparison.periodo);

  if (!('motivo' in comparison)) {
    const newClients =
      comparison.clientesNuevos === undefined
        ? 'No se sabe cuántos clientes son nuevos: hay comprobantes E importados, que no dicen el país del cliente.'
        : 'Un cliente es nuevo si no tiene ninguno guardado de antes del período.';

    return `Lo de un año antes (${range}) sale de lo guardado en esta computadora: si facturaste en la web de ARCA u otro sistema y no lo importaste, falta. La diferencia no descuenta la inflación. ${newClients}`;
  }

  const reason = {
    'anterior-incompleto': `no está comprobado que estén guardados todos los comprobantes ${range}.`,
    'anterior-sin-comprobantes': `no hay comprobantes guardados ${range}.`,
    incompleto: 'el resumen no está completo.',
  }[comparison.motivo];

  return `No se compara con un año antes: ${reason}`;
}

/** `$ 100.000 más (50%)`. */
export function differenceLabel(cents: number, percentage: number | undefined): string {
  if (cents === 0) {
    return 'Ninguna';
  }

  const share = percentage === undefined ? '' : ` (${formatArgentinePercentage(Math.abs(percentage))})`;

  return `${pesos(Math.abs(cents))} ${cents > 0 ? 'más' : 'menos'}${share}`;
}

/** Quién es: el nombre y el documento, o lo que haya. Uno del exterior no lleva un documento de la tabla de ARCA. */
export function bestClientLabel({ documento, nombre, tipoDocumento }: BestClient): string {
  const document =
    tipoDocumento === undefined || documento === undefined
      ? undefined
      : formatClientDocument({ numeroDocumento: String(documento), tipoDocumento });

  return nombre && document ? `${nombre} (${document})` : (nombre ?? document ?? '');
}

interface SerializedComparison {
  readonly aviso: string;
  readonly clientesNuevos: number | null;
  readonly diferencia: number | null;
  readonly motivo: string | null;
  readonly periodo: VoucherDateRange;
  readonly porcentaje: number | null;
  readonly total: number | null;
}

/** El `--json`, sin los faltantes: van con la forma de los del resumen. */
export function serializeComparison(comparison: SummaryComparison): SerializedComparison {
  const compared = 'motivo' in comparison ? undefined : comparison;

  return {
    aviso: comparisonNotice(comparison),
    clientesNuevos: orNull(compared?.clientesNuevos),
    diferencia: compared ? fromCents(compared.diferenciaCentavos) : null,
    motivo: 'motivo' in comparison ? comparison.motivo : null,
    periodo: { desde: comparison.periodo.desde, hasta: comparison.periodo.hasta },
    porcentaje: orNull(compared?.porcentaje),
    total: compared ? fromCents(compared.totalCentavos) : null,
  };
}

interface SerializedBestClient {
  readonly nombre: string | null;
  readonly numeroDocumento: number | string | null;
  readonly porcentaje: number | null;
  readonly tipoDocumento: number | null;
  readonly total: number;
}

export const serializeBestClient = (client: BestClient | undefined): SerializedBestClient | null =>
  client
    ? {
        nombre: orNull(client.nombre),
        numeroDocumento: orNull(client.documento),
        porcentaje: orNull(client.porcentaje),
        tipoDocumento: orNull(client.tipoDocumento),
        total: fromCents(client.totalCentavos),
      }
    : null;
