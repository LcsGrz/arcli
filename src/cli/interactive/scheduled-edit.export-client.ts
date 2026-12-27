import { isDeepStrictEqual } from 'node:util';

import { expected } from '../../lib/objects/expected';
import type { ExportCountry } from '../../modules/catalog/export-country';
import { isSameExportClient, isSameExportCountry } from '../../modules/export/export.same';
import { savedExportClientChoice } from '../../modules/interactive/export-input';
import { BACK, type Back } from '../../modules/interactive/wizard';
import type { StoredPending } from '../../modules/pending/pending-store';

import { validateExportText } from './export-options';
import { askClientName } from './export-saved-client';
import { askTextStep } from './prompts';
import { assistantClients } from './saved-clients';
import { askExport, entryOf } from './scheduled-edit.export-state';
import { defineField, type Editing, type Field, type Flags } from './scheduled-edit.field';

/* El cliente de la E en "Editar": todo lo del receptor en una fila, así dos filas no escriben los mismos flags. */

interface ClientAnswer {
  readonly address?: string;
  /** El país como está guardado (su código) o, si es otro, su nombre. */
  readonly country?: string;
  readonly countryCuit?: number;
  /** El nombre del país respondido, para escribirlo en el comando. */
  readonly countryName?: string;
  readonly linkedId?: string;
  readonly name: string;
  /** Con qué se nombra al guardado elegido de la lista. */
  readonly ref?: string;
  readonly taxId?: string;
}

function clientOf(pending: StoredPending): ClientAnswer {
  const { cliente, cuitPais, idImpositivo, paisDestino, receptorDomicilio, receptorNombre } = entryOf(pending);

  return {
    address: receptorDomicilio,
    country: paisDestino === undefined ? undefined : String(paisDestino),
    countryCuit: cuitPais,
    linkedId: pending.contexto?.clienteId,
    name: receptorNombre ?? cliente ?? '',
    taxId: idImpositivo,
  };
}

const isCountry = (country: ExportCountry, stored: string | undefined): boolean =>
  stored !== undefined &&
  (isSameExportCountry(String(country.code), stored) || isSameExportCountry(country.name, stored));

/**
 * Lo escrito a mano: el domicilio, el país, su CUIT (si ARCA no publica uno) y el ID impositivo, con lo actual ya
 * escrito. El CUIT y el ID son de un país: con otro no se proponen.
 */
async function askByHand(
  editing: Editing,
  name: string,
  current: ClientAnswer,
  original: ClientAnswer,
): Promise<Back | ClientAnswer> {
  // Con otro nombre, lo del cliente anterior no es suyo.
  const known = isSameExportClient(name, current.name) ? current : undefined;
  const address = await askTextStep('Domicilio del cliente:', {
    previousAnswer: known?.address,
    validate: validateExportText('clientAddress', 'El domicilio'),
  });

  if (address === BACK) {
    return BACK;
  }

  const picked = await askExport(editing, ['pais'], {
    clientName: name,
    destinationCountry: known?.country,
    options: {},
  });

  if (picked === BACK) {
    return BACK;
  }

  const country = expected(picked.country, 'el país');
  const kept = known && isCountry(country, known.country) ? known : undefined;
  const state = await askExport(editing, ['cuit-pais', 'id-impositivo'], {
    ...picked,
    clientTaxId: kept?.taxId,
    options: { clientCountryCuit: kept?.countryCuit },
  });

  if (state === BACK) {
    return BACK;
  }

  return {
    address: address.trim(),
    country: isCountry(country, original.country) ? original.country : country.name,
    countryCuit: state.options.clientCountryCuit,
    countryName: country.name,
    name,
    taxId: state.clientTaxId,
  };
}

/** El cliente de la E: uno guardado, o el escrito con todo lo suyo. */
export function exportClientField(editing: Editing): Field {
  const { shown, session } = editing;
  const original = clientOf(editing.original);
  const current = clientOf(shown);

  const flags = ({ address, country, countryCuit, countryName, name, ref, taxId }: ClientAnswer): Flags => {
    if (ref) {
      return ['--cliente', ref];
    }

    // Con otro cliente u otro país, lo del anterior no queda: va todo lo suyo.
    const other = !isSameExportClient(name, original.name) || country !== original.country;
    const lost =
      !other &&
      ((original.taxId !== undefined && !taxId) || (original.countryCuit !== undefined && countryCuit === undefined));

    return lost
      ? []
      : [
          '--receptor-nombre',
          name,
          '--receptor-domicilio',
          address ?? '',
          ...(other && country !== undefined ? ['--pais-destino', countryName ?? country] : []),
          ...(countryCuit !== undefined && (other || countryCuit !== original.countryCuit)
            ? ['--cuit-pais', String(countryCuit)]
            : []),
          ...(taxId && (other || taxId !== original.taxId) ? ['--id-impositivo', taxId] : []),
        ];
  };

  const ask = async (): Promise<Back | ClientAnswer> => {
    const clients = assistantClients(session.runtime.config);
    const linked = current.linkedId ? (await clients.list()).find(({ id }) => id === current.linkedId) : undefined;
    const chosen = await askClientName(
      clients,
      { countries: [] },
      { clientName: current.name, savedClient: linked && savedExportClientChoice(linked) },
    );

    if (chosen === BACK) {
      return BACK;
    }

    if (chosen.savedClient) {
      const { link, ref } = chosen.savedClient;

      return { linkedId: link.id, name: chosen.clientName ?? current.name, ref };
    }

    return askByHand(editing, chosen.clientName ?? '', current, original);
  };

  return defineField<ClientAnswer>({
    ask,
    current,
    flags,
    id: 'cliente',
    label: 'Cliente',
    original,
    // El guardado al que ya está vinculado no es un cambio.
    same: (answer, before) =>
      answer.ref ? answer.linkedId === before.linkedId : isDeepStrictEqual(flags(answer), flags(before)),
    value: current.name,
  });
}
