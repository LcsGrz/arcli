import { type CachedExportGateway, cacheExportTables } from '../modules/export/export.table-cache';
import { ArcaClientFactory } from '../services/arca/arca-client.factory';

import type { CliArcaRuntime } from './arca-runtime';

/**
 * El WSFEX de un comprobante E, con sus tablas en memoria. Se crea uno por corrida del comando y uno por comprobante del
 * asistente: el siguiente vuelve a consultar las tablas, tambien las que no contestaron a tiempo.
 */
export function createExportVoucherGateway(runtime: CliArcaRuntime): CachedExportGateway {
  return cacheExportTables(new ArcaClientFactory().createExportGateway(runtime));
}
