import { formatCuit } from '../../lib/identity/format-cuit';
import { containsSearchWords, normalizeSearchText } from '../../lib/text/search';
import { documentTypeLabel, isTaxIdDocumentType } from '../billing/arca-codes';
import { formatNumericLabel } from '../billing/billing.labels';

import type { ClientData, StoredClient } from './client-store';
import { isForeignClient } from './saved-client';

/**
 * Las reglas puras de los clientes guardados (CLIENTES-1, diseño P1): `<cliente>` es un id, un documento o un alias, y
 * el alias no se puede confundir con los otros dos. Reglas propias de ARCLI, no de ARCA.
 */

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** Dígitos con guiones, puntos o espacios (`30-71111111-1`, `12.345.678`): se lee como un documento. */
const DOCUMENT_LIKE = /^[\d\s.-]*\d[\d\s.-]*$/;

export type ClientAliasResult =
  { readonly ok: false; readonly reason: string } | { readonly ok: true; readonly value: string };

/**
 * El alias como se guarda y se busca: sin espacios a los costados ni repetidos, en minúsculas y sin tildes (el índice
 * único de la base distingue mayúsculas: "ACME" y "acme" serían dos clientes). Rechaza vacío, uno que se leería como
 * un documento (solo dígitos, también con guiones o puntos) y uno con forma de UUID (se leería como un id). `reason` es
 * un complemento, para que cada superficie ponga su verbo.
 */
export function normalizeClientAlias(raw: string): ClientAliasResult {
  const value = normalizeSearchText(raw).trim().replace(/\s+/g, ' ');

  if (value === '') {
    return { ok: false, reason: 'no puede estar vacío' };
  }

  if (DOCUMENT_LIKE.test(value)) {
    return { ok: false, reason: 'no puede ser solo números: se confundiría con un documento' };
  }

  if (UUID.test(value)) {
    return { ok: false, reason: 'no puede tener la forma de un id' };
  }

  return { ok: true, value };
}

/**
 * El alias que el asistente propone al agregar un cliente (CLIENTES-1 PR 4): la razón social en minúsculas, sin tildes,
 * sin puntos y con guiones entre palabras (`ACME S.A.` → `acme-sa`). Sin nombre, o si lo propuesto no sirve como alias
 * (solo números), nada.
 */
export function proposeClientAlias(name: string | undefined): string | undefined {
  const words = normalizeSearchText(name ?? '')
    .replace(/[.'´`]/g, '')
    .split(/[^\da-z]+/)
    .filter(Boolean);
  const proposed = normalizeClientAlias(words.join('-'));

  return proposed.ok ? proposed.value : undefined;
}

/**
 * Un email como se guarda: sin espacios a los costados. `undefined` si no tiene forma de email (algo, una `@` y un
 * dominio con punto, sin espacios): regla propia, para frenar un error de tipeo; no se comprueba que exista.
 */
export function normalizeClientEmail(raw: string): string | undefined {
  const value = raw.trim();

  return /^[^\s@]+@[^\s@]+\.[^\s@.]+$/.test(value) ? value : undefined;
}

export type ClientRef =
  | { readonly kind: 'alias'; readonly value: string }
  | { readonly kind: 'document'; readonly value: string }
  | { readonly kind: 'id'; readonly value: string };

/**
 * Qué escribió quien usa el CLI en `<cliente>`: un UUID es un id (en minúsculas), dígitos con o sin guiones o puntos
 * son un documento (solo los dígitos) y lo demás es un alias, normalizado como al guardarlo.
 */
export function parseClientRef(ref: string): ClientRef {
  const trimmed = ref.trim();

  if (UUID.test(trimmed)) {
    return { kind: 'id', value: trimmed.toLowerCase() };
  }

  if (DOCUMENT_LIKE.test(trimmed)) {
    // Sin los ceros de adelante, como se guarda (`clientDataFromInput`, `DocNro` de ARCA).
    return { kind: 'document', value: trimmed.replace(/\D/g, '').replace(/^0+(?=\d)/, '') };
  }

  const alias = normalizeClientAlias(trimmed);

  // Lo único que el alias rechaza acá es vacío (lo demás ya se leyó como id o documento): no encuentra a ninguno.
  return { kind: 'alias', value: alias.ok ? alias.value : '' };
}

/**
 * Si el cliente tiene cada palabra de `term` (sin tildes ni mayúsculas) en la razón social, el nombre de fantasía, el
 * alias, el documento o un email: la misma búsqueda que las listas del asistente. Sin texto, todos. Un texto que se lee
 * como documento (`30-71111111-1`, `12.345.678`) busca también sus dígitos en el documento.
 */
export function clientMatchesSearch(client: StoredClient, term: string): boolean {
  const fields = [client.nombre, client.nombreFantasia, client.alias, client.numeroDocumento, ...(client.emails ?? [])];

  if (containsSearchWords(fields.filter((field) => field !== undefined).join('\n'), term)) {
    return true;
  }

  const ref = parseClientRef(term);

  return ref.kind === 'document' && client.numeroDocumento?.includes(ref.value) === true;
}

type ClientDocument = Pick<StoredClient, 'numeroDocumento' | 'tipoDocumento'>;

/**
 * `30-71111111-1` (CUIT y CUIL), `12.345.678` (DNI).
 */
export function formatClientDocumentNumber(client: ClientDocument): string | undefined {
  if (client.numeroDocumento === undefined) {
    return undefined;
  }

  return isTaxIdDocumentType(client.tipoDocumento)
    ? formatCuit(client.numeroDocumento)
    : formatNumericLabel(Number(client.numeroDocumento));
}

/**
 * `CUIT 30-71111111-1`, `DNI 12.345.678`; sin documento, nada.
 */
export function formatClientDocument(client: ClientDocument): string | undefined {
  const number = formatClientDocumentNumber(client);

  return number === undefined ? undefined : `${documentTypeLabel(client.tipoDocumento) ?? 'Documento'} ${number}`;
}

/**
 * Con qué se nombra a un cliente: la razón social, el nombre de fantasía, el alias o el documento.
 */
export function clientDisplayName(
  client: Pick<ClientData, 'alias' | 'nombre' | 'nombreFantasia' | 'numeroDocumento' | 'tipoDocumento'>,
): string {
  return client.nombre ?? client.nombreFantasia ?? client.alias ?? formatClientDocument(client) ?? 'Cliente sin nombre';
}

/** Lo que identifica a un receptor del exterior. `pais` sin definir: no se sabe todavía (escrito por nombre). */
export type ForeignReceiver = Pick<ClientData, 'cuitPais' | 'idImpositivo' | 'nombre' | 'pais'>;

/** Un ID impositivo como se compara: sin espacios ni guiones y en mayúsculas. */
const taxIdKey = (value: string) => value.replace(/[\s-]/g, '').toUpperCase();

/** Un nombre como se compara: sin tildes ni mayúsculas y sin espacios de más. */
const nameKey = (value: string) => normalizeSearchText(value).trim().replace(/\s+/g, ' ');

/**
 * El cliente del exterior ya guardado que es este receptor (CLIENTES-1 PR 5, decidido el 5/12): uno local se reconoce
 * por su documento; uno del exterior (`isForeignClient`), por el mismo país y el mismo ID impositivo y, si el receptor
 * no tiene ID impositivo, por el mismo país y el mismo nombre (más el CUIT del país, si lo tiene). Regla propia de
 * ARCLI. Sin país conocido, no se mira el país.
 */
export function findSameForeignClient<C extends ClientData>(
  clients: readonly C[],
  receiver: ForeignReceiver,
): C | undefined {
  const sameCountry = clients.filter(
    (client) => isForeignClient(client) && (receiver.pais === undefined || client.pais === receiver.pais),
  );
  const taxId = receiver.idImpositivo?.trim();

  if (taxId) {
    return sameCountry.find(
      (client) => client.idImpositivo !== undefined && taxIdKey(client.idImpositivo) === taxIdKey(taxId),
    );
  }

  const name = receiver.nombre === undefined ? '' : nameKey(receiver.nombre);

  if (name === '') {
    return undefined;
  }

  return sameCountry.find(
    (client) =>
      client.nombre !== undefined &&
      nameKey(client.nombre) === name &&
      (receiver.cuitPais === undefined || client.cuitPais === receiver.cuitPais),
  );
}
