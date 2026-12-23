import type { Command } from 'commander';

import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { errorText } from '../../lib/files/file-error';
import { filterCurrentEntries, resolveParameterTable, salesPointToEntry } from '../../modules/parameters/parameters';
import {
  formatParameterEntriesAsText,
  formatParameterTablesAsText,
  formatQuotationAsText,
  formatStatusAsText,
  serializeParameterEntries,
  serializeParameterTables,
  serializeQuotation,
  serializeStatus,
} from '../../modules/parameters/parameters.presenter';
import { buildStatusReport } from '../../modules/parameters/status';
import { ArcaParametersGateway } from '../../services/arca/arca-parameters.gateway';
import { fetchWsfexServerStatus } from '../../services/arca/wsfex-status';
import { type ArcaQuery, createArcaQuery, withQuerySpinner, writeQueryOutput } from '../arca-query';
import { writeCommandOutput } from '../command-output';
import { resolveOutputJson } from '../output-json';

function createContext(command: Command): ArcaQuery<ArcaParametersGateway> {
  return createArcaQuery(command, (arca) => new ArcaParametersGateway(arca));
}

export async function showParameters(
  rawTable: string | undefined,
  currency: string | undefined,
  self: Command,
): Promise<void> {
  if (!rawTable) {
    // No consulta ARCA: no hace falta config ni credenciales para ver las tablas (si la config no se puede
    // leer, sale en texto salvo con --json).
    writeCommandOutput(resolveOutputJson(self), {
      json: () => serializeParameterTables(),
      text: () => formatParameterTablesAsText(),
    });

    return;
  }

  if (rawTable.trim().toLowerCase() === 'cotizacion') {
    if (!currency) {
      throw new InputValidationError('Indicá la moneda, por ejemplo: `arcli parametros cotizacion USD`.');
    }

    const { gateway, runtime } = createContext(self);
    const quotation = await withQuerySpinner(runtime, () => gateway.getQuotation(currency));

    writeQueryOutput(runtime, {
      json: () => serializeQuotation(quotation, runtime.environment),
      text: () => formatQuotationAsText(quotation, runtime.environment),
    });

    return;
  }

  const table = resolveParameterTable(rawTable);
  const { gateway, runtime } = createContext(self);
  const entries = await withQuerySpinner(runtime, async () =>
    table === 'puntos-venta'
      ? (await gateway.getSalesPoints()).map(salesPointToEntry)
      : filterCurrentEntries(await gateway.listTable(table), formatDateAsArcaDate(new Date())),
  );

  writeQueryOutput(runtime, {
    json: () => serializeParameterEntries(table, entries, runtime.environment),
    text: () => formatParameterEntriesAsText(table, entries, runtime.environment),
  });
}

export async function showStatus(self: Command): Promise<void> {
  const { gateway, runtime } = createContext(self);
  const report = await withQuerySpinner(runtime, async () => {
    try {
      return await buildStatusReport({
        environment: runtime.environment,
        gateway,
        getExportServerStatus: (signal) => fetchWsfexServerStatus(runtime.environment, signal),
        now: Date.now,
        pointOfSale: runtime.pointOfSale,
      });
    } catch (error) {
      throw new AppError(`ARCA no respondió: ${errorText(error)}`, {
        code: 'ARCA_UNAVAILABLE',
      });
    }
  });

  writeQueryOutput(runtime, { json: () => serializeStatus(report), text: () => formatStatusAsText(report) });
}
