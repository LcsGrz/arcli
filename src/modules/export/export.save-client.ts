import { extrasWithCountry, findSameForeignClient, type ForeignReceiver } from '../clients/client-country';
import type { ClientData, StoredClient } from '../clients/client-store';
import {
  assertSaveClientAliasFree,
  assertSaveClientApplies,
  resolveSaveClientRequest,
  type SaveClientRequest,
} from '../clients/client-to-save';

import type { ExportFlagInput, ExportJsonInput } from './export.json-input';
import type { ExportExecutionResult } from './export.types';

/**
 * Guardar el receptor de la E como cliente (CLIENTES-1 PR 5), como en A, B y C (`billing.save-client.ts`): el pedido,
 * lo que se valida antes de ARCA y los datos que se guardan. Reglas propias de ARCLI.
 */

/**
 * El pedido (`--guardar-cliente` gana a la clave `guardarCliente`, salvo `guardarCliente: false`), validado antes de
 * ARCA: no con `--cliente` (o la clave `cliente`: un guardado ya lo es, y con un nombre, deprecado, se usa
 * `--receptor-nombre`), no en una nota sobre un asociado y no con el alias de otro cliente (`existing`, si se buscaron).
 * El mismo receptor ya guardado (`findSameForeignClient`: mismo país e ID impositivo, o nombre) no es "otro": es P1.
 * Sin pedido, nada.
 */
export function resolveExportSaveClient(
  layers: { readonly file: ExportJsonInput; readonly flags: ExportFlagInput },
  context: {
    readonly existing?: readonly StoredClient[];
    readonly hasAssociatedVoucher: boolean;
    /** El receptor como quedó, para reconocerlo entre los guardados. */
    readonly receiver: ForeignReceiver;
  },
): SaveClientRequest | undefined {
  const request = resolveSaveClientRequest({ file: layers.file.guardarCliente, flag: layers.flags.guardarCliente });

  if (!request) {
    return undefined;
  }

  const savedClient = Boolean(layers.flags.cliente?.trim() || layers.file.cliente?.trim());

  assertSaveClientApplies(request, { hasAssociatedVoucher: context.hasAssociatedVoucher, savedClient });
  assertSaveClientAliasFree(
    request,
    context.existing,
    context.existing && findSameForeignClient(context.existing, context.receiver),
  );

  return request.alias === undefined ? {} : { alias: request.alias };
}

/**
 * Cómo se reconoce el receptor de la E entre los guardados antes de resolver el país: un código escrito es el país; uno
 * escrito por nombre se compara con el nombre del país que ARCA dio a cada guardado (`findSameForeignClient`), y sin
 * eso no es el mismo cliente.
 */
export function exportReceiverIdentity(receiver: {
  readonly clientAddress?: string;
  readonly clientCountryCuit?: number;
  readonly clientName?: string;
  readonly clientTaxId?: string;
  readonly destinationCountry?: string;
}): ForeignReceiver {
  const country = receiver.destinationCountry?.trim();
  const byCode = country !== undefined && /^\d+$/.test(country);

  return {
    ...(receiver.clientAddress === undefined ? {} : { domicilio: receiver.clientAddress }),
    ...(receiver.clientCountryCuit === undefined ? {} : { cuitPais: String(receiver.clientCountryCuit) }),
    ...(receiver.clientTaxId === undefined ? {} : { idImpositivo: receiver.clientTaxId }),
    ...(receiver.clientName === undefined ? {} : { nombre: receiver.clientName }),
    ...(byCode ? { pais: Number(country) } : {}),
    ...(!byCode && country ? { paisNombre: country } : {}),
  };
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
