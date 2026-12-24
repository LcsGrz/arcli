import { defined } from '../../lib/objects/defined';
import { documentTypeCode, ivaConditionCode } from '../catalog/arca-codes';

import { extrasWithCountry } from './client-country';
import { COMPARABLE_CLIENT_FIELDS } from './client-existing';
import { COMPARABLE_FIELD_LABELS, formatComparableValue } from './client-existing.presenter';
import { formatClientDocument } from './client-rules';
import type { ClientChanges, ClientData } from './client-store';
import type { serializeClient } from './clients.presenter';

/** El `Cliente` del `--json`. */
export type SerializedClient = ReturnType<typeof serializeClient>;

/** Un dato que cambia, como se lee. Sin `antes`, no estaba; sin `ahora`, se vacía. */
export interface ClientChangeText {
  readonly ahora?: string;
  readonly antes?: string;
  readonly dato: string;
}

/** Los datos de un cliente desde su `--json`, sin los valores habituales. Al revés de `serializeClient`. */
export function clientDataFromSerialized(client: SerializedClient): ClientData {
  const { condicionIva, documento, emails, exterior } = client;
  const country = exterior && { code: exterior.pais, name: exterior.paisNombre ?? undefined };

  return defined<ClientData>({
    alias: client.alias ?? undefined,
    condicionIva: condicionIva === null ? undefined : ivaConditionCode(condicionIva),
    contacto: client.contacto ?? undefined,
    cuitPais: exterior?.cuitPais ?? undefined,
    domicilio: client.domicilio ?? undefined,
    emails: emails.length === 0 ? undefined : emails,
    extras: country ? extrasWithCountry(undefined, country) : undefined,
    idImpositivo: exterior?.idImpositivo ?? undefined,
    nombre: client.nombre ?? undefined,
    nombreFantasia: client.nombreFantasia ?? undefined,
    notas: client.notas ?? undefined,
    numeroDocumento: documento?.numero,
    pais: country?.code,
    telefono: client.telefono ?? undefined,
    tipoDocumento: documento ? documentTypeCode(documento.tipo) : undefined,
  });
}

/** Lo que cambia de verdad, dato por dato: el documento y después los demás, en el orden en que se comparan. */
export function clientChangeTexts(saved: ClientData, changes: ClientChanges): ClientChangeText[] {
  const next = Object.fromEntries(
    Object.entries({ ...saved, ...changes }).filter(([, value]) => value !== null),
  ) as ClientData;
  const rows = [
    { ahora: formatClientDocument(next), antes: formatClientDocument(saved), dato: 'Documento' },
    ...COMPARABLE_CLIENT_FIELDS.map((campo) => {
      const read = (client: ClientData) => {
        const value = client[campo];

        return value === undefined ? undefined : formatComparableValue(campo, value, saved);
      };

      return { ahora: read(next), antes: read(saved), dato: COMPARABLE_FIELD_LABELS[campo] };
    }),
  ];

  return rows.filter(({ ahora, antes }) => ahora !== antes).map(defined);
}
