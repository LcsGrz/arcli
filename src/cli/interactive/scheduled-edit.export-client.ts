import { expected } from '../../lib/objects/expected';
import type { ExportCountry } from '../../modules/catalog/export-country';
import type { ExportFlowState } from '../../modules/interactive/export-input';
import { BACK, type Back } from '../../modules/interactive/wizard';
import type { StoredPending } from '../../modules/pending/pending-store';

import { destinationEdit, taxIdEdit } from './export-editable-data';
import { validateExportText } from './export-options';
import { askClientName } from './export-saved-client';
import { askTextStep } from './prompts';
import { assistantClients } from './saved-clients';
import { askExport, entryOf, stateOf, stepField } from './scheduled-edit.export-state';
import { defineField, type Editing, type Field, type Flags } from './scheduled-edit.field';

/* Los datos de la E en "Editar": cada pregunta es un paso de "Emitir factura E", corrido suelto. */

interface Destination {
  readonly country?: ExportCountry;
  readonly countryCuit?: number;
  readonly name: string;
  readonly taxId?: string;
}

const destinationFlags = ({ countryCuit, name, taxId }: Destination): Flags => [
  '--pais-destino',
  name,
  ...(countryCuit === undefined ? [] : ['--cuit-pais', String(countryCuit)]),
  ...(taxId ? ['--id-impositivo', taxId] : []),
];

interface ClientAnswer {
  readonly address?: string;
  readonly destination?: Destination;
  readonly name: string;
  readonly ref?: string;
}

/** El cliente de la E: uno guardado, o el escrito con su domicilio y, si es otro, su país como al emitir. */
export function exportClientField(editing: Editing): Field {
  const { shown, original, session } = editing;
  const clientOf = (pending: StoredPending): ClientAnswer => {
    const entry = entryOf(pending);
    const name = entry.receptorNombre ?? entry.cliente ?? '';
    const { cuitPais, idImpositivo, paisDestino, receptorDomicilio } = entry;

    return {
      address: receptorDomicilio,
      destination:
        paisDestino === undefined
          ? undefined
          : { countryCuit: cuitPais, name: String(paisDestino), taxId: idImpositivo },
      name,
    };
  };
  const before = clientOf(original);
  const current = clientOf(shown);
  const isOther = (name: string) => name.trim().toLowerCase() !== before.name.trim().toLowerCase();

  const ask = async (): Promise<Back | ClientAnswer> => {
    const chosen = await askClientName(
      assistantClients(session.runtime.config),
      { countries: [] },
      { clientName: current.name },
    );

    if (chosen === BACK) {
      return BACK;
    }

    if (chosen.savedClient) {
      return { name: chosen.clientName ?? current.name, ref: chosen.savedClient.ref };
    }

    const name = chosen.clientName ?? '';
    const sameAsNow = name.trim().toLowerCase() === current.name.trim().toLowerCase();
    // Con otro nombre, el domicilio del anterior no va: se pregunta junto.
    const address = await askTextStep('Domicilio del cliente:', {
      previousAnswer: sameAsNow ? current.address : undefined,
      validate: validateExportText('clientAddress', 'El domicilio'),
    });

    if (address === BACK) {
      return BACK;
    }

    if (!isOther(name)) {
      return { address: address.trim(), name };
    }

    // Otro cliente escrito: el país y el ID del anterior no son los suyos.
    const state = await askExport(editing, ['pais', 'cuit-pais', 'id-impositivo'], {
      clientName: name,
      destinationCountry: sameAsNow ? current.destination?.name : undefined,
      clientTaxId: sameAsNow ? current.destination?.taxId : undefined,
      options: { clientCountryCuit: sameAsNow ? current.destination?.countryCuit : undefined },
    });

    if (state === BACK) {
      return BACK;
    }

    return {
      address: address.trim(),
      destination: {
        countryCuit: state.options.clientCountryCuit,
        name: expected(state.destinationCountry, 'el país'),
        taxId: state.clientTaxId,
      },
      name,
    };
  };

  return defineField<ClientAnswer>({
    ask,
    current,
    flags: ({ address, destination, name, ref }) =>
      ref
        ? ['--cliente', ref]
        : [
            '--receptor-nombre',
            name,
            '--receptor-domicilio',
            address ?? '',
            ...(destination && isOther(name) ? destinationFlags(destination) : []),
          ],
    id: 'cliente',
    label: 'Cliente',
    original: before,
    value: current.name,
  });
}

/** El destino y el ID impositivo de la factura, sin cambiar de cliente. */
export function destinationFields(editing: Editing): Field[] {
  const { shown, original } = editing;
  const current = stateOf(shown);
  const destinationOf = (state: ExportFlowState): Destination => ({
    countryCuit: state.options.clientCountryCuit,
    name: state.destinationCountry ?? '',
    taxId: state.clientTaxId,
  });

  return [
    defineField<Destination>({
      ask: async () => {
        // El CUIT es del país: con otro destino no se arrastra el anterior.
        const state = await askExport(editing, ['pais', 'cuit-pais', 'id-impositivo'], {
          ...current,
          options: { ...current.options, clientCountryCuit: undefined },
        });

        return state === BACK
          ? BACK
          : {
              country: state.country,
              countryCuit: state.options.clientCountryCuit,
              name: expected(state.destinationCountry, 'el país'),
              taxId: state.clientTaxId,
            };
      },
      current: destinationOf(current),
      flags: destinationFlags,
      id: 'destino',
      label: destinationEdit<ExportFlowState>().label,
      original: destinationOf(stateOf(original)),
      // El guardado puede estar por código o por nombre.
      same: ({ country, countryCuit, name, taxId }, before) =>
        taxId === before.taxId &&
        (before.name === String(country?.code) || before.name.toLowerCase() === name.toLowerCase()) &&
        (countryCuit === undefined || countryCuit === before.countryCuit),
      value: current.destinationCountry ?? 'el del cliente',
    }),
    stepField(editing, {
      edit: taxIdEdit<ExportFlowState>(),
      flags: ({ clientTaxId }) => (clientTaxId ? ['--id-impositivo', clientTaxId] : []),
      names: ['id-impositivo'],
    }),
  ];
}
