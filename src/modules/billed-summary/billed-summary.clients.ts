import { isExportVoucherType } from '../catalog/voucher-types';
import { hasSameReceiver, isIdentified } from '../period-vouchers/period-vouchers.client';
import { documentOf } from '../period-vouchers/period-vouchers.export';
import { withClientName } from '../vouchers/voucher-client-name';
import { newestVoucherFirst } from '../vouchers/voucher-receivers';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';

import { type MeasuredRecord, percentageOf, sumCents } from './billed-summary.amounts';
import type { BestClient, BilledSummaryInput } from './billed-summary.types';

/*
 * A quién se le facturó en el período. Un cliente es su documento (tipo y número) y, en la E, que no lleva uno, su país
 * con el ID impositivo o el nombre (`findSameForeignClient`).
 */

const isExport = ({ tipo }: StoredVoucherRecord): boolean => isExportVoucherType(tipo);

/** Una E importada no dice de qué país es el cliente: puede ser el de cualquier otra E. */
const lacksCountry = (record: StoredVoucherRecord): boolean => isExport(record) && record.receptorPais === undefined;

/** Un consumidor final sin identificar no es un cliente. */
const isFromClient = (record: StoredVoucherRecord): boolean => isExport(record) || isIdentified(record);

/**
 * Los de cada cliente, del más nuevo al más viejo. Uno entra solo si coincide con todos los del grupo, como en
 * `mergeSameForeign`: una "Globex" sin ID impositivo no junta a dos con ID distinto.
 */
function groupByClient(vouchers: readonly MeasuredRecord[]): Array<[MeasuredRecord, ...MeasuredRecord[]]> {
  const clients: Array<[MeasuredRecord, ...MeasuredRecord[]]> = [];
  const known = vouchers
    .filter(({ record }) => isFromClient(record))
    .toSorted((left, right) => newestVoucherFirst(left.record, right.record));

  for (const voucher of known) {
    const client = clients.find((members) => members.every(({ record }) => hasSameReceiver(record, voucher.record)));

    if (client) {
      client.push(voucher);
    } else {
      clients.push([voucher]);
    }
  }

  return clients;
}

/**
 * Al que más se le facturó, con las notas de crédito restando. No hay si el total o lo suyo no es más que 0, ni si de
 * alguna E no se sabe de quién es. Sin el nombre en lo guardado, el de la agenda; si no se puede leer, sin nombre.
 */
export async function findBestClient(
  vouchers: readonly MeasuredRecord[],
  findClient: BilledSummaryInput['findClient'],
): Promise<BestClient | undefined> {
  if (vouchers.some(({ record }) => lacksCountry(record))) {
    return undefined;
  }

  const total = sumCents(vouchers);
  const [best] = groupByClient(vouchers)
    .map((client) => ({ client, totalCentavos: sumCents(client) }))
    .toSorted((left, right) => right.totalCentavos - left.totalCentavos);

  if (!best || total <= 0 || best.totalCentavos <= 0) {
    return undefined;
  }

  const [{ record: newest }] = best.client;
  const receptorNombre = best.client.find(({ record }) => record.receptorNombre?.trim())?.record.receptorNombre;
  const named = await withClientName({ ...newest, receptorNombre }, (document) =>
    findClient(document).catch(() => undefined),
  );

  return {
    documento: documentOf(newest),
    nombre: named.receptorNombre,
    // Con otro cliente en contra puede ser más que el total: no es una parte.
    porcentaje: best.totalCentavos > total ? undefined : percentageOf(best.totalCentavos, total),
    tipoDocumento: newest.receptorTipoDocumento,
    totalCentavos: best.totalCentavos,
  };
}

/**
 * Cuántos clientes no tienen ninguno en `before`, lo guardado de antes. Sin contar si no se sabe: una E sin el país en
 * el período, o una de antes que puede ser de alguno del exterior.
 */
export function countNewClients(
  vouchers: readonly MeasuredRecord[],
  before: readonly StoredVoucherRecord[],
): number | undefined {
  const exports = vouchers.filter(({ record }) => isExport(record));

  if (exports.some(({ record }) => lacksCountry(record)) || (exports.length > 0 && before.some(lacksCountry))) {
    return undefined;
  }

  return groupByClient(vouchers).filter(
    (client) => !before.some((older) => client.every(({ record }) => hasSameReceiver(older, record))),
  ).length;
}
