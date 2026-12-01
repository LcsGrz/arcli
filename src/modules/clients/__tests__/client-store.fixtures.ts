import type { Clock } from '../../../lib/time/clock';

/*
 * Tests primero (CLIENTES-1 PR 1): las firmas que suponen los tests del puerto de clientes y sus reglas puras, antes de
 * que existan src/modules/clients/client-store.ts, src/modules/clients/client-rules.ts y
 * src/services/data/sqlite-client-store.ts. Al implementarlos, los tests pasan a importar los tipos reales y estas
 * copias se borran (o se reducen a los datos de ejemplo).
 *
 * Convención (la de `VoucherRecord`): cada dato es su columna de clientes.db en camelCase y lo vacío no va (no `''`);
 * lo que agrega el store al guardar va en inglés (`createdAt`, como `savedAt`).
 */

/** Un cliente para guardar. Necesita `nombre` o un documento; si tiene `cuitPais` o `idImpositivo`, tiene `pais`. */
export interface ClientData {
  /** Normalizado al guardar: minúsculas y sin tildes. No puede ser solo dígitos ni tener forma de UUID. */
  readonly alias?: string;
  /** El código de ARCA (`1` responsable inscripto, `6` monotributo). */
  readonly condicionIva?: number;
  /** La persona de contacto. */
  readonly contacto?: string;
  /** E: el CUIT del país, solo dígitos. */
  readonly cuitPais?: string;
  readonly domicilio?: string;
  /** En el orden en que se cargaron; uno repetido (sin distinguir mayúsculas) va una sola vez. */
  readonly emails?: readonly string[];
  /** Lo que no tiene columna, con espacio de nombres (`{ "arcli.padron": { … } }`). */
  readonly extras?: Readonly<Record<string, unknown>>;
  /** E: el ID impositivo del cliente del exterior. */
  readonly idImpositivo?: string;
  /** La razón social. Se guarda en NFC. */
  readonly nombre?: string;
  /** El nombre de fantasía, para reconocerlo y buscarlo. */
  readonly nombreFantasia?: string;
  readonly notas?: string;
  /** Solo dígitos. Único entre los vigentes. */
  readonly numeroDocumento?: string;
  /** ISO UTC. */
  readonly padronConsultadoEl?: string;
  /** E: el código de país de ARCA. */
  readonly pais?: number;
  readonly telefono?: string;
  /** El código de ARCA: 80 CUIT, 86 CUIL, 96 DNI. Va junto con `numeroDocumento`. */
  readonly tipoDocumento?: number;
  /** Los valores habituales, con las claves de `--cargar` por familia. */
  readonly valoresPorDefecto?: {
    readonly abc?: Readonly<Record<string, unknown>>;
    readonly e?: Readonly<Record<string, unknown>>;
  };
}

/** Lo guardado: el id (UUID) y cuándo se creó, se cambió y se usó por última vez (ISO UTC). */
interface StoredClient extends ClientData {
  readonly createdAt: string;
  readonly id: string;
  /** Sin usar todavía, no está. */
  readonly lastUsedAt?: string;
  readonly updatedAt: string;
}

/** Los cambios de `update`: lo que no está no cambia y `null` lo vacía. */
type ClientChanges = { readonly [K in keyof ClientData]?: ClientData[K] | null };

/**
 * El puerto supuesto. Los errores del núcleo: `CLIENT_NOT_FOUND` y `CLIENT_ALREADY_EXISTS` (con `details.campo`,
 * `documento` o `alias`) como `AppError`; uno inválido, `INPUT_VALIDATION_ERROR`; los de la base, `LocalDataError`.
 */
export interface ClientStore {
  /** Marca `borrado_el` y vacía los datos personales. Uno que no está: `CLIENT_NOT_FOUND`. */
  remove(id: string): Promise<void>;
  create(data: ClientData): Promise<StoredClient>;
  findByAlias(alias: string): Promise<StoredClient | undefined>;
  /** Solo dígitos. */
  findByDocument(numeroDocumento: string): Promise<StoredClient | undefined>;
  findById(id: string): Promise<StoredClient | undefined>;
  /**
   * Los vigentes que tienen el texto (sin tildes ni mayúsculas) en la razón social, el nombre de fantasía, el alias,
   * el documento o un email; sin texto, todos. Primero los usados, del último uso al más viejo.
   */
  list(filter?: string): Promise<readonly StoredClient[]>;
  /** Por id, alias o documento (con o sin guiones). Si no está: `CLIENT_NOT_FOUND`. */
  resolve(ref: string): Promise<StoredClient>;
  /** Anota el último uso con la hora del reloj. */
  touch(id: string): Promise<void>;
  /** Si `expectedUpdatedAt` no es el `updatedAt` guardado (otro ARCLI lo cambió), lanza y no cambia nada. */
  update(id: string, changes: ClientChanges, options: { readonly expectedUpdatedAt: string }): Promise<StoredClient>;
}

/** Las opciones supuestas de `openSqliteClientStore` (las de `ensureClientsDatabase` más las copias). */
export interface SqliteClientStoreOptions {
  readonly clock: Clock;
  readonly cuit: string;
  readonly dataDirectory: string;
  readonly version: string;
  /** La copia diaria de clientes.db; sin indicar, apagada (como el store de comprobantes). */
  readonly backups?: { readonly enabled: boolean };
}

/** Lo que exporta src/modules/clients/client-rules.ts. */
export interface ClientRules {
  /** Minúsculas, sin tildes y sin espacios a los costados; rechaza vacío, solo dígitos y forma de UUID. */
  normalizeClientAlias(
    raw: string,
  ): { readonly ok: false; readonly reason: string } | { readonly ok: true; readonly value: string };
  /** Qué es lo que escribió quien usa el CLI en `<cliente>`: un id, un documento (sin guiones) o un alias. */
  parseClientRef(
    ref: string,
  ):
    | { readonly kind: 'alias'; readonly value: string }
    | { readonly kind: 'document'; readonly value: string }
    | { readonly kind: 'id'; readonly value: string };
}

/**
 * Las reglas puras, si ya existen. Se cargan con una ruta variable para que este archivo compile y corra antes de que
 * existan (cada test falla en la aserción "todavía no existe"); al implementarlas, cambiar por un import estático.
 */
export async function loadClientRules(): Promise<ClientRules | undefined> {
  const path = new URL('../client-rules.ts', import.meta.url).href;

  return (await import(/* @vite-ignore */ path).catch(() => undefined)) as ClientRules | undefined;
}

/** CUITs, DNI y datos ficticios (los CUITs tienen dígito verificador válido). */
export const CLIENT_CUIT = '30711111111';
export const CLIENT_CUIT_DASHED = '30-71111111-1';
export const OTHER_CLIENT_CUIT = '27222222228';
export const CLIENT_DNI = '12345678';

/** Una empresa de A/B/C con CUIT; cada test cambia lo que le importa. */
export function companyClient(overrides: Partial<ClientData> = {}): ClientData {
  return {
    alias: 'loro',
    condicionIva: 1,
    domicilio: 'Calle Falsa 123, CABA',
    emails: ['compras@example.com'],
    nombre: 'Distribuidora Ñandú SRL',
    nombreFantasia: 'Pájaro Azul',
    numeroDocumento: CLIENT_CUIT,
    tipoDocumento: 80,
    ...overrides,
  };
}

/** Una persona con DNI, sin alias. */
export function personClient(overrides: Partial<ClientData> = {}): ClientData {
  return {
    condicionIva: 5,
    emails: ['juan@example.org'],
    nombre: 'Juan Pérez',
    numeroDocumento: CLIENT_DNI,
    tipoDocumento: 96,
    ...overrides,
  };
}

/** Un cliente del exterior, sin documento argentino. */
export function foreignClient(overrides: Partial<ClientData> = {}): ClientData {
  return {
    alias: 'acme-us',
    cuitPais: '55000002126',
    domicilio: '1 Main St, Springfield',
    idImpositivo: 'US-000-TEST',
    nombre: 'Acme Inc.',
    pais: 212,
    ...overrides,
  };
}
