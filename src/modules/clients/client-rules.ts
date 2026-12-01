import { containsSearchWords, normalizeSearchText } from '../../lib/text/search';

import type { StoredClient } from './client-store';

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
    return { kind: 'document', value: trimmed.replace(/\D/g, '') };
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
