import { extrasWithCountry } from '../clients/client-country';
import type { ClientData, StoredClient } from '../clients/client-store';
import {
  assertSaveClientAliasFree,
  assertSaveClientApplies,
  resolveSaveClientRequest,
  type SaveClientRequest,
} from '../clients/client-to-save';

import type { ExportJsonInput } from './export.json-input';
import type { ExportExecutionResult } from './export.types';

/**
 * Guardar el receptor de la E como cliente (CLIENTES-1 PR 5), como en A, B y C (`billing.save-client.ts`): el pedido,
 * lo que se valida antes de ARCA y los datos que se guardan. Reglas propias de ARCLI.
 */

/**
 * El pedido (`--guardar-cliente` gana a la clave `guardarCliente`), validado antes de ARCA: no con un cliente guardado
 * (`--cliente` que lo es; uno que es un nombre, deprecado, es el receptor escrito), no en una nota sobre un asociado y
 * no con el alias de otro cliente (`existing`, si se buscaron). Sin pedido, nada.
 */
export function resolveExportSaveClient(
  layers: { readonly file: ExportJsonInput; readonly flags: ExportJsonInput },
  context: {
    readonly existing?: readonly StoredClient[];
    readonly hasAssociatedVoucher: boolean;
    readonly savedClient: boolean;
  },
): SaveClientRequest | undefined {
  const request = resolveSaveClientRequest({ file: layers.file.guardarCliente, flag: layers.flags.guardarCliente });

  if (!request) {
    return undefined;
  }

  assertSaveClientApplies(request, context);
  // La E no tiene documento argentino: el alias se mira contra todos.
  assertSaveClientAliasFree(request, context.existing, undefined);

  return request.alias === undefined ? {} : { alias: request.alias };
}

/**
 * Los datos del cliente que se guarda, los que fueron a ARCA: nombre, domicilio, país (con su nombre de la tabla de
 * ARCA en `extras`, como `clientes agregar`), CUIT del país e ID impositivo. `written` pisa el nombre y el domicilio
 * (el asistente, con lo escrito para el PDF) y pone el alias.
 */
export function clientDataFromExportResult(
  result: Pick<ExportExecutionResult, 'display' | 'payload'>,
  written: { readonly alias?: string; readonly address?: string; readonly name?: string } = {},
): ClientData {
  const { payload } = result;
  const nombre = text(written.name) ?? text(payload.Cliente);
  const domicilio = text(written.address) ?? text(payload.Domicilio_cliente);
  const idImpositivo = text(payload.Id_impositivo);
  const extras = extrasWithCountry(undefined, { code: payload.Dst_cmp, name: text(result.display.countryName) });

  return {
    ...(written.alias === undefined ? {} : { alias: written.alias }),
    ...(payload.Cuit_pais_cliente === undefined ? {} : { cuitPais: String(payload.Cuit_pais_cliente) }),
    ...(domicilio === undefined ? {} : { domicilio }),
    ...(extras === undefined ? {} : { extras }),
    ...(idImpositivo === undefined ? {} : { idImpositivo }),
    ...(nombre === undefined ? {} : { nombre }),
    pais: payload.Dst_cmp,
  };
}

function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim();

  return trimmed ? trimmed : undefined;
}
