import { formatCuit } from '../../lib/identity/format-cuit';
import { portableShellArgument } from '../../lib/shell/shell-argument';
import { containsSearchWords, normalizeSearchText } from '../../lib/text/search';
import { documentTypeLabel, isTaxIdDocumentType } from '../billing/arca-codes';
import { formatNumericLabel } from '../billing/billing.labels';

import type { ClientData, StoredClient } from './client-store';

/**
 * Las reglas puras de los clientes guardados (CLIENTES-1, diseño P1): `<cliente>` es un id, un documento o un alias, y
 * el alias no se puede confundir con los otros dos. Reglas propias de ARCLI, no de ARCA.
 */

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** Dígitos con guiones, puntos o espacios (`30-71111111-1`, `12.345.678`): se lee como un documento. */
const DOCUMENT_LIKE = /^[\d\s.-]*\d[\d\s.-]*$/;

/**
 * El alias para escribir en un comando sugerido entre backticks (`` `arcli clientes editar acme` ``), listo para copiar:
 * entre comillas si tiene espacios (`'panaderia centro'`, la regla del comando equivalente), y sin él si tiene un
 * backtick, que cortaría el comando, o una comilla simple, que cada shell escapa distinto. Un alias así se puede seguir
 * usando; solo no va adentro de un comando.
 */
export function commandSafeAlias(alias: string | undefined): string | undefined {
  return alias === undefined || alias.includes('`') ? undefined : portableShellArgument(alias);
}

/** El cliente en un comando sugerido: el alias (ver `commandSafeAlias`) o, si no sirve, el documento o el id. */
export function clientCommandRef(client: Pick<StoredClient, 'alias' | 'id' | 'numeroDocumento'>): string {
  return commandSafeAlias(client.alias) ?? client.numeroDocumento ?? client.id;
}

export type ClientAliasResult =
  { readonly ok: false; readonly reason: string } | { readonly ok: true; readonly value: string };

/**
 * El alias como se guarda y se busca: sin espacios a los costados ni repetidos, en minúsculas y sin tildes (el índice
 * único de la base distingue mayúsculas: "ACME" y "acme" serían dos clientes). Rechaza vacío, uno que se leería como
 * un documento (solo dígitos, también con guiones o puntos) y uno con forma de UUID (se leería como un id). `reason` es
 * un complemento, para que cada superficie ponga su verbo. El nombre de una cuenta bancaria sigue las mismas reglas
 * (`bank-accounts.ts`): ahí lo que se confundiría con números es un CBU (`numbersLookLike`).
 */
export function normalizeClientAlias(raw: string, numbersLookLike = 'un documento'): ClientAliasResult {
  const value = normalizeSearchText(raw).trim().replace(/\s+/g, ' ');

  if (value === '') {
    return { ok: false, reason: 'no puede estar vacío' };
  }

  if (DOCUMENT_LIKE.test(value)) {
    return { ok: false, reason: `no puede ser solo números: se confundiría con ${numbersLookLike}` };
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

/** Un dato de texto del cliente para guardar: sin blancos a los costados y, vacio, como si no estuviera. */
export function clientText(value: string | undefined): string | undefined {
  return value?.trim() || undefined;
}
